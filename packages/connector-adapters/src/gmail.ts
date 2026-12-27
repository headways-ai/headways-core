import * as oauth from './oauth.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** Gmail requests the egress gateway forwards (user token injected there). */
export type GmailCall =
  | { op: 'messages_list'; q?: string; maxResults?: number; pageToken?: string }
  | { op: 'messages_get'; id: string; format?: 'full' | 'metadata' | 'minimal' }
  | { op: 'thread_get'; id: string; format?: 'full' | 'metadata' | 'minimal' }
  | { op: 'profile' }
  | { op: 'drafts_create'; to: string; subject: string; body: string; cc?: string; bcc?: string }
  | {
      op: 'messages_send';
      to: string;
      subject: string;
      body: string;
      cc?: string;
      bcc?: string;
      replyToThreadId?: string;
    };

// Ids are interpolated into the request path — reject anything with a path
// separator so a malformed value can't traverse to another endpoint.
const GMAIL_ID = /^[A-Za-z0-9_-]+$/;
function assertGmailId(id: string): string {
  if (!GMAIL_ID.test(id)) throw new Error(`invalid gmail id: ${JSON.stringify(id)}`);
  return id;
}

// CR/LF in a header value smuggles extra RFC822 headers — reject at the boundary.
function assertNoHeaderInjection(value: string, field: string): string {
  if (/[\r\n]/.test(value)) throw new Error(`gmail ${field} contains CR/LF (header injection)`);
  return value;
}

// Raw UTF-8 bytes in an RFC822 header get reinterpreted as Latin-1 by mail
// clients (em dash → "Ã¢Â€Â"" mojibake); charset=utf-8 covers only the body.
// RFC 2047 base64 "encoded-word" keeps the charset explicit. Chunked so each
// word stays ≤75 chars and no multibyte sequence is split across chunks.
function encodeHeaderWord(value: string): string {
  // ASCII-range test — the \x00 control char is intentional here.
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  const MAX_BYTES = 45; // base64(45 bytes)=60 chars, +12 for "=?utf-8?B??=" = 72
  const words: string[] = [];
  let chunk: number[] = [];
  const flush = () => {
    if (chunk.length) {
      words.push(`=?utf-8?B?${Buffer.from(chunk).toString('base64')}?=`);
      chunk = [];
    }
  };
  for (const ch of value) {
    const bytes = Buffer.from(ch, 'utf8');
    if (chunk.length + bytes.length > MAX_BYTES) flush();
    chunk.push(...bytes);
  }
  flush();
  return words.join('\r\n ');
}

export type GmailCompose = {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  bcc?: string;
};

/** Build a minimal RFC822 message, base64url-encoded for Gmail's `raw` field. */
export function buildGmailRaw(c: GmailCompose): string {
  assertNoHeaderInjection(c.to, 'to');
  assertNoHeaderInjection(c.subject, 'subject');
  if (!c.to.trim()) throw new Error('gmail send requires at least one "to" recipient');
  const lines: string[] = [
    `To: ${c.to}`,
    `Subject: ${encodeHeaderWord(c.subject)}`,
  ];
  if (c.cc) {
    assertNoHeaderInjection(c.cc, 'cc');
    lines.push(`Cc: ${c.cc}`);
  }
  if (c.bcc) {
    assertNoHeaderInjection(c.bcc, 'bcc');
    lines.push(`Bcc: ${c.bcc}`);
  }
  lines.push('Content-Type: text/plain; charset=utf-8');
  lines.push('MIME-Version: 1.0');
  lines.push('', c.body);
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

/**
 * Build a Gmail request for the CRM run: reads (list/get messages + threads,
 * profile) plus writes (drafts create, messages send). Writes require the
 * `gmail.compose` scope and app-layer approval (`requiresApproval` in the op
 * catalog); the egress gateway injects the token. Pure (no fetch, no credential).
 */
export function buildGmailRequest(call: GmailCall): ProviderRequest {
  switch (call.op) {
    case 'messages_list': {
      const u = new URL(`${GMAIL_BASE}/messages`);
      if (call.q) u.searchParams.set('q', call.q);
      if (call.maxResults != null) u.searchParams.set('maxResults', String(call.maxResults));
      if (call.pageToken) u.searchParams.set('pageToken', call.pageToken);
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'messages_get': {
      const u = new URL(`${GMAIL_BASE}/messages/${assertGmailId(call.id)}`);
      u.searchParams.set('format', call.format ?? 'full');
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'thread_get': {
      const u = new URL(`${GMAIL_BASE}/threads/${assertGmailId(call.id)}`);
      u.searchParams.set('format', call.format ?? 'full');
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'profile':
      return { method: 'GET', url: `${GMAIL_BASE}/profile`, headers: {} };
    case 'drafts_create': {
      const raw = buildGmailRaw(call);
      return {
        method: 'POST',
        url: `${GMAIL_BASE}/drafts`,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ message: { raw } }),
      };
    }
    case 'messages_send': {
      const raw = buildGmailRaw(call);
      const payload: Record<string, string> = { raw };
      if (call.replyToThreadId) {
        payload.threadId = assertGmailId(call.replyToThreadId);
      }
      return {
        method: 'POST',
        url: `${GMAIL_BASE}/messages/send`,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
      };
    }
  }
}

/** Extract message ids from a `messages.list` response (for the list→get loop). */
export function parseMessageIds(responseBody: string): string[] {
  try {
    const b = JSON.parse(responseBody) as { messages?: Array<{ id?: string }> };
    return (b.messages ?? []).map((m) => m.id).filter((id): id is string => !!id);
  } catch {
    return [];
  }
}

/** Next-page token from a `messages.list` response (drives drain pagination), or null. */
export function parseGmailNextPageToken(responseBody: string): string | null {
  try {
    const b = JSON.parse(responseBody) as { nextPageToken?: string };
    return b.nextPageToken && b.nextPageToken.length > 0 ? b.nextPageToken : null;
  } catch {
    return null;
  }
}

const adapter: ConnectorAdapter = {
  key: 'gmail',
  oauth,
  async ingestEvent() {
    throw new Error('gmail.ingestEvent not implemented');
  },
  async send() {
    throw new Error('gmail.send is not implemented; use buildGmailRequest() for drafts/send');
  },
};

export default adapter;
