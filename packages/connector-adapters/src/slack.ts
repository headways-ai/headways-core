import { createHmac, timingSafeEqual } from 'node:crypto';
import * as oauth from './oauth.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

const SLACK_BASE = 'https://slack.com/api';

/** Slack API requests the egress gateway forwards (bot token injected there). */
export type SlackCall =
  | {
      op: 'post_message';
      channel: string;
      /** Notification/search fallback; Slack renders blocks instead when given. */
      text: string;
      blocks?: readonly Record<string, unknown>[];
      /** Native thread root ts. Messaging replies must always continue a thread. */
      threadTs?: string;
      /**
       * Messaging posts opt out of link expansion and name matching so user
       * prose cannot accidentally notify @channel/@here or unfurl links.
       */
      safeMessaging?: boolean;
    }
  | {
      op: 'conversations_history';
      channel: string;
      oldest?: string;
      cursor?: string;
      limit?: number;
    }
  | { op: 'users_conversations'; user?: string }
  | { op: 'conversations_open'; users: string }
  | {
      /**
       * Agent/assistant working indicator. Slack clears it when the app replies,
       * and after two minutes of silence, so it needs no explicit teardown.
       */
      op: 'assistant_status';
      channel: string;
      threadTs: string;
      status: string;
    }
  | {
      op: 'conversations_list';
      cursor?: string;
      limit?: number;
      /** Slack channel type filters. Defaults to public channels only. */
      types?: readonly string[];
    };

export function buildSlackRequest(call: SlackCall): ProviderRequest {
  const json = { 'content-type': 'application/json; charset=utf-8' };
  switch (call.op) {
    case 'post_message': {
      const payload: Record<string, unknown> = { channel: call.channel, text: call.text };
      if (call.blocks && call.blocks.length > 0) payload.blocks = call.blocks;
      if (call.threadTs) payload.thread_ts = call.threadTs;
      if (call.safeMessaging) {
        payload.unfurl_links = false;
        payload.unfurl_media = false;
        payload.link_names = false;
      }
      return {
        method: 'POST',
        url: `${SLACK_BASE}/chat.postMessage`,
        headers: json,
        body: JSON.stringify(payload),
      };
    }
    case 'conversations_open': {
      return {
        method: 'POST',
        url: `${SLACK_BASE}/conversations.open`,
        headers: json,
        body: JSON.stringify({ users: call.users }),
      };
    }
    case 'conversations_history': {
      const u = new URL(`${SLACK_BASE}/conversations.history`);
      u.searchParams.set('channel', call.channel);
      if (call.oldest) u.searchParams.set('oldest', call.oldest);
      // Cursor-based paging: drain a channel's history page by page.
      if (call.cursor) u.searchParams.set('cursor', call.cursor);
      if (call.limit != null) u.searchParams.set('limit', String(call.limit));
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'users_conversations': {
      const u = new URL(`${SLACK_BASE}/users.conversations`);
      // Omit `user` → Slack uses the authenticated user (the token owner).
      if (call.user) u.searchParams.set('user', call.user);
      u.searchParams.set('types', 'public_channel,private_channel');
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'assistant_status': {
      return {
        method: 'POST',
        url: `${SLACK_BASE}/assistant.threads.setStatus`,
        headers: json,
        body: JSON.stringify({
          channel_id: call.channel,
          thread_ts: call.threadTs,
          status: call.status,
        }),
      };
    }
    case 'conversations_list': {
      // Metadata only: archived channels are excluded and no history is read.
      const u = new URL(`${SLACK_BASE}/conversations.list`);
      u.searchParams.set('types', (call.types ?? ['public_channel']).join(','));
      u.searchParams.set('exclude_archived', 'true');
      u.searchParams.set('limit', String(call.limit ?? 200));
      if (call.cursor) u.searchParams.set('cursor', call.cursor);
      return { method: 'GET', url: u.toString(), headers: {} };
    }
  }
}

/** Slack cursor-based pagination: next `cursor` from response_metadata, or null. */
export function parseSlackNextCursor(body: string): string | null {
  try {
    const b = JSON.parse(body) as { response_metadata?: { next_cursor?: string } };
    const c = b.response_metadata?.next_cursor;
    return c && c.length > 0 ? c : null;
  } catch {
    return null;
  }
}

/**
 * Channels the skill may read for a user: the intersection of the channels the
 * user is in and the channels the org bot is in — never a channel the user
 * isn't a member of.
 */
export function channelScopeIntersection(
  userChannelIds: string[],
  botChannelIds: string[],
): string[] {
  const bot = new Set(botChannelIds);
  return userChannelIds.filter((id) => bot.has(id));
}

/** Verify a Slack request signature (interactive callbacks), v0 scheme. */
export function verifySlackSignature(args: {
  signingSecret: string;
  timestamp: string;
  rawBody: string;
  signature: string;
  nowSec?: number;
}): boolean {
  const ts = Number(args.timestamp);
  if (!Number.isFinite(ts)) return false;
  const now = args.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > 60 * 5) return false; // 5-min replay window
  const base = `v0:${args.timestamp}:${args.rawBody}`;
  const expected = `v0=${createHmac('sha256', args.signingSecret).update(base).digest('hex')}`;
  const a = Buffer.from(args.signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type SlackChannel = {
  id: string;
  name: string;
  isPrivate: boolean;
  /** True when the bot itself is a member and may post. */
  isMember: boolean;
};

export type SlackChannelList =
  | { ok: true; channels: SlackChannel[]; nextCursor: string | null }
  | { ok: false; error: string };

/**
 * Sanitize `conversations.list` into bindable candidates. Only channel metadata
 * is returned: no topic/purpose text, messages, members or tokens.
 */
export function parseSlackChannels(body: string): SlackChannelList {
  type SlackChannelsBody = {
    ok?: unknown;
    channels?: unknown;
    error?: unknown;
    response_metadata?: unknown;
  };
  let parsed: SlackChannelsBody | null = null;
  try {
    const raw: unknown = JSON.parse(body);
    parsed = raw !== null && typeof raw === 'object' ? (raw as SlackChannelsBody) : null;
  } catch {
    parsed = null;
  }
  if (!parsed) return { ok: false, error: 'unparseable_response' };
  if (parsed.ok === false) {
    return { ok: false, error: typeof parsed.error === 'string' ? parsed.error : 'unknown_error' };
  }
  if (parsed.ok !== true || !Array.isArray(parsed.channels)) {
    return { ok: false, error: 'unexpected_response' };
  }

  const channels: SlackChannel[] = [];
  for (const entry of parsed.channels) {
    if (!entry || typeof entry !== 'object') continue;
    const channel = entry as Record<string, unknown>;
    if (typeof channel.id !== 'string' || typeof channel.name !== 'string') continue;
    if (channel.is_archived === true) continue;
    channels.push({
      id: channel.id,
      name: channel.name,
      isPrivate: channel.is_private === true,
      isMember: channel.is_member === true,
    });
  }

  const metadata = parsed.response_metadata as Record<string, unknown> | undefined;
  const cursor = metadata && typeof metadata.next_cursor === 'string' ? metadata.next_cursor : '';
  return { ok: true, channels, nextCursor: cursor.length > 0 ? cursor : null };
}

export type SlackPostOutcome =
  | { kind: 'posted'; ts: string; channel: string | null }
  | { kind: 'rate_limited'; retryAfterSeconds: number; error: string }
  | { kind: 'rejected'; error: string }
  | { kind: 'ambiguous'; reason: string };

/**
 * Interpret a `chat.postMessage` response. Only `ok:true` with a `ts` confirms a
 * post; a transport failure or unparseable body stays ambiguous because the
 * request may already have reached Slack.
 */
export function parseSlackPostMessage(response: {
  status: number;
  body: string;
  retryAfterSeconds?: number | null;
}): SlackPostOutcome {
  type SlackPostBody = { ok?: unknown; ts?: unknown; channel?: unknown; error?: unknown };
  let parsed: SlackPostBody | null = null;
  try {
    const raw: unknown = JSON.parse(response.body);
    parsed = raw !== null && typeof raw === 'object' ? (raw as SlackPostBody) : null;
  } catch {
    parsed = null;
  }
  const slackError = parsed && typeof parsed.error === 'string' ? parsed.error : null;

  if (response.status === 429) {
    return {
      kind: 'rate_limited',
      retryAfterSeconds: response.retryAfterSeconds ?? 1,
      error: slackError ?? 'rate_limited',
    };
  }
  if (parsed && parsed.ok === true && typeof parsed.ts === 'string' && parsed.ts.length > 0) {
    return {
      kind: 'posted',
      ts: parsed.ts,
      channel: typeof parsed.channel === 'string' ? parsed.channel : null,
    };
  }
  if (parsed && parsed.ok === false) {
    return {
      kind: 'rejected',
      error: slackError ?? 'unknown_error',
    };
  }
  if (response.status >= 500) {
    return { kind: 'ambiguous', reason: `http_${response.status}` };
  }
  return { kind: 'ambiguous', reason: parsed ? 'unexpected_response' : 'unparseable_response' };
}

const adapter: ConnectorAdapter = {
  key: 'slack',
  oauth,
  async ingestEvent() {
    throw new Error('slack.ingestEvent not implemented');
  },
  async send() {
    throw new Error('slack.send is via the egress gateway; use buildSlackRequest()');
  },
};

export default adapter;

/** A working Slack mention; only call it with a user in the workspace. */
export function formatSlackMention(userId: string): string {
  return `<@${userId}>`;
}

export type SlackConversationOpenOutcome =
  | { kind: 'opened'; channelId: string }
  | { kind: 'rejected'; error: string }
  | { kind: 'ambiguous'; reason: string };

/** Interpret a `conversations.open` response; only a channel id is success. */
export function parseSlackConversationOpen(response: {
  status: number;
  body: string;
}): SlackConversationOpenOutcome {
  type SlackOpenBody = { ok?: unknown; channel?: unknown; error?: unknown };
  let parsed: SlackOpenBody | null = null;
  try {
    const raw: unknown = JSON.parse(response.body);
    parsed = raw !== null && typeof raw === 'object' ? (raw as SlackOpenBody) : null;
  } catch {
    return { kind: 'ambiguous', reason: 'unparseable_response' };
  }
  if (response.status === 429) {
    return { kind: 'rejected', error: 'rate_limited' };
  }
  if (parsed?.ok === true) {
    const channel = parsed.channel;
    const id =
      channel && typeof channel === 'object' && typeof (channel as { id?: unknown }).id === 'string'
        ? (channel as { id: string }).id
        : null;
    return id ? { kind: 'opened', channelId: id } : { kind: 'ambiguous', reason: 'no_channel' };
  }
  return {
    kind: 'rejected',
    error: typeof parsed?.error === 'string' ? parsed.error : 'conversations_open_failed',
  };
}
