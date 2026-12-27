import { describe, expect, it } from 'vitest';
import {
  buildOutlookRequest,
  parseCalendars,
  parseCalendarEvents,
  parseMessages,
} from './outlook.js';

// Recorded Graph fixtures (calendar + message shapes).
const EVENTS_FIXTURE = {
  value: [
    {
      id: 'evt-1',
      subject: 'Planning sync',
      start: { dateTime: '2026-08-24T10:00:00Z', timeZone: 'UTC' },
      end: { dateTime: '2026-08-24T11:00:00Z', timeZone: 'UTC' },
      location: { displayName: 'Room 1' },
      attendees: [
        { emailAddress: { address: 'alice@example.com', name: 'Alice' }, type: 'required' },
        { emailAddress: { address: 'bob@example.com', name: 'Bob' }, type: 'optional' },
      ],
      bodyPreview: 'Review the plan',
    },
    {
      id: 'evt-2',
      subject: '1:1',
      start: { dateTime: '2026-08-24T15:00:00Z', timeZone: 'UTC' },
      end: { dateTime: '2026-08-24T15:30:00Z', timeZone: 'UTC' },
      attendees: [],
    },
  ],
  '@odata.nextLink':
    'https://graph.microsoft.com/v1.0/me/events?$skiptoken=abc123',
};

const CALENDARS_FIXTURE = {
  value: [
    { id: 'cal-1', name: 'Calendar', owner: { address: 'me@example.com' } },
    { id: 'cal-2', name: 'Birthdays', owner: { address: 'me@example.com' } },
  ],
};

const MESSAGES_FIXTURE = {
  value: [
    {
      id: 'msg-1',
      subject: 'Weekly update',
      bodyPreview: 'Here is the status...',
      from: { emailAddress: { address: 'alice@example.com', name: 'Alice' } },
      receivedDateTime: '2026-08-24T09:00:00Z',
    },
    {
      id: 'msg-2',
      subject: 'Re: Intake',
      bodyPreview: 'Thanks!',
      from: { emailAddress: { address: 'bob@example.com', name: 'Bob' } },
      receivedDateTime: '2026-08-24T08:00:00Z',
    },
  ],
  '@odata.nextLink':
    'https://graph.microsoft.com/v1.0/me/messages?$skiptoken=xyz',
};

describe('buildOutlookRequest — calendar operations', () => {
  it('calendars_list builds a GET to /me/calendars', () => {
    const req = buildOutlookRequest({ op: 'calendars_list' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/me/calendars');
  });

  it('calendar_events_list builds a GET to /me/events by default', () => {
    const req = buildOutlookRequest({ op: 'calendar_events_list' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/me/events?$select=id,subject,start,end,location,attendees,bodyPreview',
    );
  });

  it('calendar_events_list scopes to a calendar id', () => {
    const req = buildOutlookRequest({ op: 'calendar_events_list', calendarId: 'cal-1' });
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/me/calendars/cal-1/events?$select=id,subject,start,end,location,attendees,bodyPreview',
    );
  });

  it('calendar_events_list appends a literal $filter date range (value percent-encoded)', () => {
    const req = buildOutlookRequest({
      op: 'calendar_events_list',
      startDateTime: '2026-08-24T00:00:00Z',
      endDateTime: '2026-08-25T00:00:00Z',
    });
    expect(req.url).toContain('$filter=start%2FdateTime%20ge%20');
    expect(req.url).toContain("''2026-08-24T00%3A00%3A00Z''");
    expect(req.url).toContain("end%2FdateTime%20le%20''2026-08-25T00%3A00%3A00Z''");
  });

  it('percent-encodes & and # inside the date range (query-param injection guard)', () => {
    const req = buildOutlookRequest({
      op: 'calendar_events_list',
      startDateTime: "2026-08-24T00:00:00Z&$select=*,attachments#frag",
      endDateTime: '2026-08-25T00:00:00Z',
    });
    // The injected fragment must be encoded, not parsed as new query params.
    expect(req.url).not.toContain('&$select=*,attachments');
    expect(req.url).not.toContain('#frag');
    expect(req.url).toContain('%26%24select%3D*%2Cattachments');
  });

  it('event_get builds a GET to /me/events/{id} with the event projection', () => {
    const req = buildOutlookRequest({ op: 'event_get', eventId: 'evt-1' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/me/events/evt-1?$select=id,subject,start,end,location,attendees,bodyPreview',
    );
  });

  it('rejects an event id with a path separator (anti-traversal)', () => {
    expect(() => buildOutlookRequest({ op: 'event_get', eventId: '../evil' })).toThrow(
      /invalid outlook id/,
    );
  });
});

describe('buildOutlookRequest — email operations', () => {
  it('email_list builds a GET to /me/messages with $select + $top + $orderby', () => {
    const req = buildOutlookRequest({ op: 'email_list' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/me/messages?$select=id,subject,from,toRecipients,receivedDateTime,isRead,bodyPreview,hasAttachments&$top=50&$orderby=receivedDateTime desc',
    );
  });

  it('email_list adds a subject filter when q is given (value percent-encoded)', () => {
    const req = buildOutlookRequest({ op: 'email_list', q: 'intake' });
    expect(req.url).toContain("$select=id,subject,from,toRecipients,receivedDateTime,isRead,bodyPreview,hasAttachments");
    expect(req.url).toContain("$filter=contains(tolower(subject)%2Ctolower(''intake''))");
  });

  it('percent-encodes & and # in the search query (query-param injection guard)', () => {
    const req = buildOutlookRequest({
      op: 'email_list',
      q: "x')) or true or contains(subject,'z&$select=*,attachments&$top=999#frag",
    });
    // Injected $select/$top must be encoded, not parsed as new query params.
    expect(req.url).not.toContain('&$select=*,attachments');
    expect(req.url).not.toContain('&$top=999');
    expect(req.url).not.toContain('#frag');
    expect(req.url).toContain('%26%24select%3D*%2Cattachments');
  });

  it('email_draft builds a POST to /me/messages (a draft — never sends)', () => {
    const req = buildOutlookRequest({ op: 'email_draft', to: 'a@x.com, b@y.com', subject: 'Hi', body: 'Hello' });
    expect(req.method).toBe('POST');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/me/messages');
    expect(req.headers['content-type']).toBe('application/json');
    const body = JSON.parse(req.body!);
    expect(body.toRecipients).toEqual([
      { emailAddress: { address: 'a@x.com' } },
      { emailAddress: { address: 'b@y.com' } },
    ]);
    // No send flag — the draft is for human review.
    expect(body).not.toHaveProperty('send');
  });

  it('email_draft includes optional cc/bcc', () => {
    const req = buildOutlookRequest({
      op: 'email_draft',
      to: 'a@x.com',
      cc: 'c@x.com',
      bcc: 'd@x.com',
      subject: 'Hi',
      body: 'Hello',
    });
    const body = JSON.parse(req.body!);
    expect(body.ccRecipients).toEqual([{ emailAddress: { address: 'c@x.com' } }]);
    expect(body.bccRecipients).toEqual([{ emailAddress: { address: 'd@x.com' } }]);
  });

  it('continue passes the nextLink through verbatim (D9 — not reconstructed)', () => {
    const req = buildOutlookRequest({
      op: 'continue',
      nextLink: 'https://graph.microsoft.com/v1.0/me/messages?$skiptoken=xyz',
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/me/messages?$skiptoken=xyz');
  });
});

describe('parseCalendars', () => {
  it('parses id, name, and owner', () => {
    const parsed = parseCalendars(JSON.stringify(CALENDARS_FIXTURE));
    expect(parsed.calendars).toEqual([
      { id: 'cal-1', name: 'Calendar', owner: 'me@example.com' },
      { id: 'cal-2', name: 'Birthdays', owner: 'me@example.com' },
    ]);
  });

  it('returns empty calendars on a malformed body', () => {
    expect(parseCalendars('not-json').calendars).toEqual([]);
  });

  it('throws on a Graph error envelope instead of returning an empty list', () => {
    const body = JSON.stringify({ error: { code: 'InvalidAuthenticationToken', message: 'Token expired' } });
    expect(() => parseCalendars(body)).toThrow(/Token expired/);
  });
});

describe('parseCalendarEvents', () => {
  it('parses events with attendees and surfaces the nextLink', () => {
    const parsed = parseCalendarEvents(JSON.stringify(EVENTS_FIXTURE));
    expect(parsed.events[0]).toMatchObject({
      id: 'evt-1',
      subject: 'Planning sync',
      start: '2026-08-24T10:00:00Z',
      end: '2026-08-24T11:00:00Z',
      attendees: ['alice@example.com', 'bob@example.com'],
    });
    expect(parsed.nextLink).toBe(
      'https://graph.microsoft.com/v1.0/me/events?$skiptoken=abc123',
    );
  });

  it('handles events with no attendees', () => {
    const parsed = parseCalendarEvents(JSON.stringify(EVENTS_FIXTURE));
    expect(parsed.events[1].attendees).toEqual([]);
  });

  it('returns empty events + null nextLink on a malformed body', () => {
    const parsed = parseCalendarEvents('not-json');
    expect(parsed.events).toEqual([]);
    expect(parsed.nextLink).toBeNull();
  });

  it('throws on a Graph error envelope instead of returning an empty list', () => {
    const body = JSON.stringify({ error: { code: 'ErrorItemNotFound', message: 'No calendar' } });
    expect(() => parseCalendarEvents(body)).toThrow(/No calendar/);
  });
});

describe('parseMessages', () => {
  it('parses subject, from, snippet, received, and nextLink', () => {
    const parsed = parseMessages(JSON.stringify(MESSAGES_FIXTURE));
    expect(parsed.messages[0]).toMatchObject({
      id: 'msg-1',
      subject: 'Weekly update',
      from: 'alice@example.com',
      snippet: 'Here is the status...',
      received: '2026-08-24T09:00:00Z',
    });
    expect(parsed.nextLink).toBe(
      'https://graph.microsoft.com/v1.0/me/messages?$skiptoken=xyz',
    );
  });

  it('returns empty messages on a malformed body', () => {
    expect(parseMessages('not-json').messages).toEqual([]);
  });

  it('throws on a Graph error envelope instead of returning an empty list', () => {
    const body = JSON.stringify({ error: { code: 'MailboxNotEnabledForRESTAPI', message: 'No mailbox' } });
    expect(() => parseMessages(body)).toThrow(/No mailbox/);
  });
});
