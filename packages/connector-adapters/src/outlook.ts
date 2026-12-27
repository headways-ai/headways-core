import * as oauth from './oauth.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

/**
 * Outlook calls the egress gateway forwards (user token injected there). Same
 * Graph pagination shape as Teams (research D9): a list response carries a
 * complete `@odata.nextLink` URL to continue, not a bare token, so continuing
 * a page is its own variant rather than a field on the original op.
 */
export type OutlookCall =
  | { op: 'calendars_list' }
  | { op: 'calendar_events_list'; calendarId?: string; startDateTime?: string; endDateTime?: string; top?: number }
  | { op: 'event_get'; eventId: string }
  | { op: 'email_list'; q?: string; top?: number }
  | { op: 'email_draft'; to: string; subject: string; body: string; cc?: string; bcc?: string }
  | { op: 'continue'; nextLink: string };

// Ids are interpolated into the request path — reject path/query-structure
// characters so a malformed value can't traverse to another endpoint. Graph
// calendar/event/message ids are opaque tokens (GUIDs for some, base64-ish
// for others — hence `=` and `+`), but never carry path or query structure.
const OUTLOOK_ID = /^[A-Za-z0-9_.:@=+-]+$/;
function assertOutlookId(id: string): string {
  if (!OUTLOOK_ID.test(id) || /^\.+$/.test(id)) throw new Error(`invalid outlook id: ${JSON.stringify(id)}`);
  return id;
}

// Graph's list endpoints take `$top`/`$filter` with a literal `$` prefix —
// URLSearchParams would encode it to `%24top`, which Graph rejects. Append
// literally and join multiple query params with `&`.
function withQuery(base: string, params: Array<string | undefined>): string {
  const qs = params.filter(Boolean).join('&');
  return qs ? `${base}?${qs}` : base;
}

// Free-text values are spliced into a `$filter`/OData string literal. The value
// is single-quote-doubled for the literal, then percent-encoded so `&`/`#` in
// it can't be parsed as new query-string delimiters (injection). The literal
// `$filter=` key is kept un-encoded (Graph rejects `%24filter`).
function odataFilter(filter: string): string {
  const escaped = filter.replace(/'/g, "''");
  return `$filter=${encodeURIComponent(escaped)}`;
}

/**
 * Build an Outlook request for the egress gateway: calendar reads, email reads,
 * and email draft creation. Drafts are never sent (no `Mail.Send` scope) — the
 * user reviews and sends manually. The gateway injects the token. Pure (no
 * fetch, no credential).
 */
// Graph returns every field by default (long @odata.etag/changeKey metadata,
// opaque id tokens, etc.), which alone pushed an email_list past the harness's
// output cap. `$select` trims each row at the source to what list/read tools
// actually need — the rest stays available via `$select` if a tool later wants
// more. A `$select` request's @odata.nextLink carries the projection forward,
// so `continue` pagination keeps returning the same trimmed shape.
const MESSAGE_FIELDS =
  '$select=id,subject,from,toRecipients,receivedDateTime,isRead,bodyPreview,hasAttachments';
const EVENT_FIELDS = '$select=id,subject,start,end,location,attendees,bodyPreview';

export function buildOutlookRequest(call: OutlookCall): ProviderRequest {
  switch (call.op) {
    case 'calendars_list':
      return { method: 'GET', url: `${GRAPH_BASE}/me/calendars`, headers: {} };
    case 'calendar_events_list': {
      const base = call.calendarId
        ? `${GRAPH_BASE}/me/calendars/${assertOutlookId(call.calendarId)}/events`
        : `${GRAPH_BASE}/me/events`;
      const filter =
        call.startDateTime && call.endDateTime
          ? odataFilter(
              `start/dateTime ge '${call.startDateTime}' and end/dateTime le '${call.endDateTime}'`,
            )
          : undefined;
      return {
        method: 'GET',
        url: withQuery(base, [EVENT_FIELDS, filter, call.top != null ? `$top=${call.top}` : undefined]),
        headers: {},
      };
    }
    case 'event_get':
      return {
        method: 'GET',
        url: withQuery(`${GRAPH_BASE}/me/events/${assertOutlookId(call.eventId)}`, [EVENT_FIELDS]),
        headers: {},
      };
    case 'email_list': {
      const filter = call.q ? odataFilter(`contains(tolower(subject),tolower('${call.q}'))`) : undefined;
      return {
        method: 'GET',
        url: withQuery(`${GRAPH_BASE}/me/messages`, [
          MESSAGE_FIELDS,
          filter,
          call.top != null ? `$top=${call.top}` : '$top=50',
          `$orderby=receivedDateTime desc`,
        ]),
        headers: {},
      };
    }
    case 'email_draft':
      return {
        method: 'POST',
        url: `${GRAPH_BASE}/me/messages`,
        headers: { 'content-type': 'application/json' },
        body: draftBody(call),
      };
    case 'continue':
      return { method: 'GET', url: call.nextLink, headers: {} };
  }
}

/** Build a Graph `message` create body (a draft — never sent). */
function draftBody(call: { to: string; subject: string; body: string; cc?: string; bcc?: string }): string {
  const toRecipients = call.to.split(',').map((a) => a.trim()).filter(Boolean).map((a) => ({ emailAddress: { address: a } }));
  const ccRecipients = call.cc?.split(',').map((a) => a.trim()).filter(Boolean).map((a) => ({ emailAddress: { address: a } })) ?? [];
  const bccRecipients = call.bcc?.split(',').map((a) => a.trim()).filter(Boolean).map((a) => ({ emailAddress: { address: a } })) ?? [];
  return JSON.stringify({
    subject: call.subject,
    body: { contentType: 'text', content: call.body },
    toRecipients,
    ...(ccRecipients.length ? { ccRecipients } : {}),
    ...(bccRecipients.length ? { bccRecipients } : {}),
  });
}

type GraphEvent = {
  id: string;
  subject?: string;
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
  location?: { displayName?: string };
  attendees?: Array<{ emailAddress?: { address?: string; name?: string }; type?: string }>;
  bodyPreview?: string;
};

type ParsedEvents = {
  events: {
    id: string;
    subject: string;
    start: string | null;
    end: string | null;
    attendees: string[];
  }[];
  nextLink: string | null;
};

// A Graph error is valid JSON with an `error` envelope — surface it instead of
// returning an empty list, so a failed call (expired token, missing scope,
// throttling) reads as a failure rather than "no results". Non-JSON still
// returns empty (the malformed-body case carries no signal worth propagating).
type GraphEnvelope = { value?: unknown; '@odata.nextLink'?: string; error?: { message?: string; code?: string } };
function assertNoGraphError(b: GraphEnvelope): void {
  if (b.error) throw new Error(`outlook Graph error: ${b.error.message ?? b.error.code ?? 'unknown'}`);
}

/** Parse a Graph `event` list response. */
export function parseCalendarEvents(responseBody: string): ParsedEvents {
  // JSON.parse is the only part that can throw on malformed input — the Graph
  // error guard must sit OUTSIDE the catch so a real error propagates rather
  // than being swallowed back into an empty result.
  let b: GraphEnvelope;
  try {
    b = JSON.parse(responseBody) as GraphEnvelope;
  } catch {
    return { events: [], nextLink: null };
  }
  assertNoGraphError(b);
  const events = ((b.value ?? []) as GraphEvent[]).map((e) => ({
    id: e.id,
    subject: e.subject ?? '',
    start: e.start?.dateTime ?? null,
    end: e.end?.dateTime ?? null,
    attendees: (e.attendees ?? [])
      .map((a) => a.emailAddress?.address ?? '')
      .filter(Boolean),
  }));
  const nextLink = b['@odata.nextLink'] && b['@odata.nextLink'].length > 0 ? b['@odata.nextLink'] : null;
  return { events, nextLink };
}

type GraphCalendar = { id: string; name?: string; owner?: { address?: string } };

type ParsedCalendars = { calendars: { id: string; name: string; owner: string | null }[] };

/** Parse a Graph `calendar` list response. */
export function parseCalendars(responseBody: string): ParsedCalendars {
  let b: GraphEnvelope;
  try {
    b = JSON.parse(responseBody) as GraphEnvelope;
  } catch {
    return { calendars: [] };
  }
  assertNoGraphError(b);
  const calendars = ((b.value ?? []) as GraphCalendar[]).map((c) => ({
    id: c.id,
    name: c.name ?? '',
    owner: c.owner?.address ?? null,
  }));
  return { calendars };
}

type GraphMessage = {
  id: string;
  subject?: string;
  bodyPreview?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  receivedDateTime?: string;
};

type ParsedMessages = {
  messages: { id: string; subject: string; from: string | null; snippet: string; received: string | null }[];
  nextLink: string | null;
};

/** Parse a Graph `message` list response. */
export function parseMessages(responseBody: string): ParsedMessages {
  let b: GraphEnvelope;
  try {
    b = JSON.parse(responseBody) as GraphEnvelope;
  } catch {
    return { messages: [], nextLink: null };
  }
  assertNoGraphError(b);
  const messages = ((b.value ?? []) as GraphMessage[]).map((m) => ({
    id: m.id,
    subject: m.subject ?? '',
    from: m.from?.emailAddress?.address ?? null,
    snippet: m.bodyPreview ?? '',
    received: m.receivedDateTime ?? null,
  }));
  const nextLink = b['@odata.nextLink'] && b['@odata.nextLink'].length > 0 ? b['@odata.nextLink'] : null;
  return { messages, nextLink };
}

const adapter: ConnectorAdapter = {
  key: 'outlook',
  oauth,
  async ingestEvent() {
    throw new Error('outlook.ingestEvent not implemented');
  },
  async send() {
    throw new Error('outlook.send is not implemented; use buildOutlookRequest() for sends');
  },
};

export default adapter;
