import { randomUUID } from 'node:crypto';

import * as oauth from './oauth.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

const CAL_BASE = 'https://www.googleapis.com/calendar/v3';

export type GoogleCalendarCall =
  | { op: 'calendar_list' }
  | {
      op: 'events_list';
      calendarId?: string;
      /** RFC3339 bounds, e.g. tomorrow's start/end. */
      timeMin?: string;
      timeMax?: string;
      maxResults?: number;
      q?: string;
      pageToken?: string;
    }
  | {
      op: 'events_create';
      calendarId?: string;
      summary: string;
      /** RFC3339, e.g. 2025-01-30T10:00:00-07:00. */
      startDateTime: string;
      endDateTime: string;
      timeZone?: string;
      attendees?: string[];
      location?: string;
      description?: string;
      /** Generate a Google Meet conference for this event. */
      addMeet?: boolean;
      /** all|externalOnly|none — who gets emailed. Default none (avoid spam). */
      sendUpdates?: 'all' | 'externalOnly' | 'none';
    }
  | {
      op: 'events_update';
      calendarId?: string;
      eventId: string;
      summary?: string;
      startDateTime?: string;
      endDateTime?: string;
      timeZone?: string;
      attendees?: string[];
      location?: string;
      description?: string;
      addMeet?: boolean;
      sendUpdates?: 'all' | 'externalOnly' | 'none';
    };

// id is interpolated into the path — reject separators (then URL-encode) to prevent traversal.
const CAL_ID = /^[A-Za-z0-9@._#-]+$/;
function assertCalendarId(id: string): string {
  if (!CAL_ID.test(id)) throw new Error(`invalid calendar id: ${JSON.stringify(id)}`);
  return id;
}

const EVENT_ID = /^[A-Za-z0-9_-]+$/;
function assertEventId(id: string): string {
  if (!EVENT_ID.test(id)) throw new Error(`invalid event id: ${JSON.stringify(id)}`);
  return id;
}

function buildEventBody(
  fields: Pick<
    Extract<GoogleCalendarCall, { op: 'events_create' | 'events_update' }>,
    'summary' | 'startDateTime' | 'endDateTime' | 'timeZone' | 'attendees' | 'location' | 'description' | 'addMeet'
  >,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (fields.summary !== undefined) body.summary = fields.summary;
  if (fields.location !== undefined) body.location = fields.location;
  if (fields.description !== undefined) body.description = fields.description;
  if (fields.startDateTime !== undefined) {
    body.start = { dateTime: fields.startDateTime, ...(fields.timeZone ? { timeZone: fields.timeZone } : {}) };
  }
  if (fields.endDateTime !== undefined) {
    body.end = { dateTime: fields.endDateTime, ...(fields.timeZone ? { timeZone: fields.timeZone } : {}) };
  }
  if (fields.attendees !== undefined) {
    body.attendees = fields.attendees.map((email) => ({ email }));
  }
  if (fields.addMeet) {
    body.conferenceData = { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
  }
  return body;
}

export function buildGoogleCalendarRequest(call: GoogleCalendarCall): ProviderRequest {
  switch (call.op) {
    case 'calendar_list':
      return { method: 'GET', url: `${CAL_BASE}/users/me/calendarList`, headers: {} };
    case 'events_list': {
      const calId = assertCalendarId(call.calendarId ?? 'primary');
      const u = new URL(`${CAL_BASE}/calendars/${encodeURIComponent(calId)}/events`);
      // Unscoped → upcoming + capped, so it never returns the whole calendar.
      const timeMin = call.timeMin ?? (call.timeMax ? undefined : new Date().toISOString());
      if (timeMin) u.searchParams.set('timeMin', timeMin);
      if (call.timeMax) u.searchParams.set('timeMax', call.timeMax);
      u.searchParams.set('singleEvents', 'true');
      u.searchParams.set('orderBy', 'startTime');
      u.searchParams.set('maxResults', String(call.maxResults ?? 25));
      // Compact projection — full event JSON is large enough to spill to a file.
      u.searchParams.set(
        'fields',
        'nextPageToken,items(summary,start,end,location,htmlLink,hangoutLink,attendees(email,responseStatus),organizer(email,displayName),conferenceData(conferenceSolution(name)))',
      );
      if (call.q) u.searchParams.set('q', call.q);
      if (call.pageToken) u.searchParams.set('pageToken', call.pageToken);
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'events_create': {
      const calId = assertCalendarId(call.calendarId ?? 'primary');
      const u = new URL(`${CAL_BASE}/calendars/${encodeURIComponent(calId)}/events`);
      if (call.addMeet) u.searchParams.set('conferenceDataVersion', '1');
      u.searchParams.set('sendUpdates', call.sendUpdates ?? 'none');
      const body = buildEventBody(call);
      return {
        method: 'POST',
        url: u.toString(),
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
      };
    }
    case 'events_update': {
      const calId = assertCalendarId(call.calendarId ?? 'primary');
      const eventId = assertEventId(call.eventId);
      const u = new URL(`${CAL_BASE}/calendars/${encodeURIComponent(calId)}/events/${eventId}`);
      if (call.addMeet) u.searchParams.set('conferenceDataVersion', '1');
      u.searchParams.set('sendUpdates', call.sendUpdates ?? 'none');
      const body = buildEventBody(call);
      return {
        method: 'PATCH',
        url: u.toString(),
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(body),
      };
    }
  }
}

const adapter: ConnectorAdapter = {
  key: 'google-calendar',
  oauth,
  async ingestEvent() {
    throw new Error('google-calendar.ingestEvent not implemented');
  },
  async send() {
    throw new Error(
      'google-calendar is read-only via the egress gateway; use buildGoogleCalendarRequest()',
    );
  },
};

export default adapter;
