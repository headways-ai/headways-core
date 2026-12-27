import { describe, it, expect } from 'vitest';
import { buildGmailRequest, buildGmailRaw, parseMessageIds } from './gmail.js';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

describe('buildGmailRequest', () => {
  it('messages_list → GET /messages with q + paging', () => {
    const r = buildGmailRequest({ op: 'messages_list', q: 'newer_than:1d', maxResults: 25 });
    expect(r.method).toBe('GET');
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe(`${BASE}/messages`);
    expect(u.searchParams.get('q')).toBe('newer_than:1d');
    expect(u.searchParams.get('maxResults')).toBe('25');
  });

  it('messages_get → GET /messages/{id} with format', () => {
    const r = buildGmailRequest({ op: 'messages_get', id: '18c9f0a1b2c3d4e5' });
    const u = new URL(r.url);
    expect(r.method).toBe('GET');
    expect(u.pathname).toBe('/gmail/v1/users/me/messages/18c9f0a1b2c3d4e5');
    expect(u.searchParams.get('format')).toBe('full');
  });

  it('thread_get → GET /threads/{id}', () => {
    const r = buildGmailRequest({ op: 'thread_get', id: 'T_abc-123', format: 'metadata' });
    const u = new URL(r.url);
    expect(u.pathname).toBe('/gmail/v1/users/me/threads/T_abc-123');
    expect(u.searchParams.get('format')).toBe('metadata');
  });

  it('profile → GET /profile', () => {
    const r = buildGmailRequest({ op: 'profile' });
    expect(r.url).toBe(`${BASE}/profile`);
  });

  it('rejects a non-id (path-traversal) message id', () => {
    expect(() => buildGmailRequest({ op: 'messages_get', id: '../threads/x' })).toThrow(
      /invalid gmail id/,
    );
  });
});

describe('buildGmailRaw', () => {
  it('builds base64url RFC822 with To / Subject / body', () => {
    const raw = buildGmailRaw({ to: 'alex@example.com', subject: 'hi', body: 'hello there' });
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    expect(decoded).toContain('To: alex@example.com');
    expect(decoded).toContain('Subject: hi');
    expect(decoded).toContain('Content-Type: text/plain; charset=utf-8');
    expect(decoded).toContain('hello there');
    expect(decoded).toContain('\r\n');
  });

  it('includes Cc / Bcc headers when supplied', () => {
    const decoded = Buffer.from(
      buildGmailRaw({ to: 'a@x.com', subject: 's', body: 'b', cc: 'c@x.com', bcc: 'd@x.com' }),
      'base64url',
    ).toString('utf8');
    expect(decoded).toContain('Cc: c@x.com');
    expect(decoded).toContain('Bcc: d@x.com');
  });

  it('RFC 2047 encodes a non-ASCII subject (em dash) instead of raw UTF-8', () => {
    const subject = 'Introducing Headways.ai — an AI collaboration platform';
    const decoded = Buffer.from(
      buildGmailRaw({ to: 'a@x.com', subject, body: 'b' }),
      'base64url',
    ).toString('utf8');
    const header = decoded.match(/^Subject: (.*(?:\r\n\s+.*)*)$/m)![1];
    expect(header).toMatch(/^=\?utf-8\?B\?/);
    expect(header).not.toContain('—');
    // decoding the folded encoded-word(s) round-trips to the original subject
    const roundTripped = header
      .split(/\r\n\s+/)
      .map((w) => w.replace(/^=\?utf-8\?B\?/, '').replace(/\?=$/, ''))
      .map((b64) => Buffer.from(b64, 'base64').toString('utf8'))
      .join('');
    expect(roundTripped).toBe(subject);
  });

  it('leaves an ASCII-only subject unencoded', () => {
    const decoded = Buffer.from(
      buildGmailRaw({ to: 'a@x.com', subject: 'plain subject', body: 'b' }),
      'base64url',
    ).toString('utf8');
    expect(decoded).toContain('Subject: plain subject');
  });

  it('rejects CR/LF in a header value (header injection)', () => {
    expect(() =>
      buildGmailRaw({ to: 'a@x.com\nBcc: attacker@x.com', subject: 's', body: 'b' }),
    ).toThrow(/header injection/);
    expect(() =>
      buildGmailRaw({ to: 'a@x.com', subject: 's\r\nBcc: attacker@x.com', body: 'b' }),
    ).toThrow(/header injection/);
  });

  it('requires at least one recipient', () => {
    expect(() => buildGmailRaw({ to: '   ', subject: 's', body: 'b' })).toThrow(/recipient/);
  });
});

describe('buildGmailRequest — writes', () => {
  it('drafts_create → POST /drafts with { message: { raw } }', () => {
    const r = buildGmailRequest({
      op: 'drafts_create',
      to: 'alex@example.com',
      subject: 'draft',
      body: 'body',
    });
    expect(r.method).toBe('POST');
    expect(r.url).toBe(`${BASE}/drafts`);
    expect(r.headers['content-type']).toMatch(/application\/json/);
    const body = JSON.parse(r.body!);
    expect(body.message.raw).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('messages_send → POST /messages/send with raw', () => {
    const r = buildGmailRequest({
      op: 'messages_send',
      to: 'alex@example.com',
      subject: 'send',
      body: 'body',
    });
    expect(r.method).toBe('POST');
    expect(r.url).toBe(`${BASE}/messages/send`);
    const body = JSON.parse(r.body!);
    expect(body.raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(body.threadId).toBeUndefined();
  });

  it('messages_send threads on replyToThreadId', () => {
    const r = buildGmailRequest({
      op: 'messages_send',
      to: 'alex@example.com',
      subject: 're',
      body: 'body',
      replyToThreadId: '18c9f0a1b2c3d4e5',
    });
    const body = JSON.parse(r.body!);
    expect(body.threadId).toBe('18c9f0a1b2c3d4e5');
  });

  it('messages_send rejects a malformed replyToThreadId', () => {
    expect(() =>
      buildGmailRequest({
        op: 'messages_send',
        to: 'alex@example.com',
        subject: 're',
        body: 'body',
        replyToThreadId: '../evil',
      }),
    ).toThrow(/invalid gmail id/);
  });
});

describe('parseMessageIds', () => {
  it('extracts ids from a messages.list response', () => {
    expect(parseMessageIds(JSON.stringify({ messages: [{ id: 'a' }, { id: 'b' }] }))).toEqual([
      'a',
      'b',
    ]);
  });
  it('returns [] for an empty / unparseable body', () => {
    expect(parseMessageIds(JSON.stringify({ resultSizeEstimate: 0 }))).toEqual([]);
    expect(parseMessageIds('not json')).toEqual([]);
  });
});
