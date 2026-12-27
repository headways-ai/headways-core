import * as oauth from './oauth.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

/**
 * Teams calls the egress gateway forwards (user token injected there). Mirrors
 * `GmailCall` in shape, but pagination is structurally different (research D9):
 * Graph returns a complete `@odata.nextLink` URL to continue a list, not a bare
 * token to splice into a rebuilt URL — so continuing a page is its own variant
 * rather than an optional field on the original op. `GET /me/joinedTeams`
 * (teams_and_channels_list) never needs it: it doesn't paginate.
 */
export type TeamsCall =
  | { op: 'chats_list' }
  | { op: 'chat_messages_list'; chatId: string; top?: number }
  | { op: 'chat_message_send'; chatId: string; body: string }
  | { op: 'teams_and_channels_list' }
  | { op: 'channels_list'; teamId: string }
  | { op: 'channel_messages_list'; teamId: string; channelId: string; top?: number }
  | { op: 'channel_message_send'; teamId: string; channelId: string; body: string }
  // Continues a prior list response's @odata.nextLink verbatim — not reconstructed
  // from {op, id, pageToken} the way Gmail's pagination is.
  | { op: 'continue'; nextLink: string };

// Ids are interpolated into the request path — reject path/query-structure
// characters so a malformed value can't traverse to another endpoint. Wider
// than a bare GUID charset on purpose: Graph channel/chat ids look like
// `19:abc123@thread.tacv2`, not a plain GUID (team ids are plain GUIDs, but
// this validator is shared across all three id kinds).
const TEAMS_ID = /^[A-Za-z0-9_.:@-]+$/;
function assertTeamsId(id: string): string {
  // Reject a value that is only dots: `..` would pass the charset but traverse
  // a path segment when interpolated into a Graph URL.
  if (!TEAMS_ID.test(id) || /^\.+$/.test(id)) throw new Error(`invalid teams id: ${JSON.stringify(id)}`);
  return id;
}

/** Build a Graph message POST body (the `chatMessage` create shape). */
function messageBody(content: string): string {
  return JSON.stringify({ body: { content, contentType: 'text' } });
}

// Graph's list endpoints take `$top` with a literal `$` prefix — URLSearchParams
// would encode it to `%24top`, which Graph rejects. Append it literally.
function withTop(base: string, top?: number): string {
  return top != null ? `${base}?$top=${top}` : base;
}

/**
 * Build a Teams request for the egress gateway: chat + channel reads and sends.
 * Writes require the `ChatMessage.Send`/`ChannelMessage.Send` scope and app-layer
 * approval (`requiresApproval` in the op catalog); the gateway injects the token.
 * Pure (no fetch, no credential).
 */
export function buildTeamsRequest(call: TeamsCall): ProviderRequest {
  switch (call.op) {
    case 'chats_list':
      return { method: 'GET', url: `${GRAPH_BASE}/me/chats`, headers: {} };
    case 'chat_messages_list':
      return {
        method: 'GET',
        url: withTop(`${GRAPH_BASE}/chats/${assertTeamsId(call.chatId)}/messages`, call.top),
        headers: {},
      };
    case 'chat_message_send':
      return {
        method: 'POST',
        url: `${GRAPH_BASE}/chats/${assertTeamsId(call.chatId)}/messages`,
        headers: { 'content-type': 'application/json' },
        body: messageBody(call.body),
      };
    case 'teams_and_channels_list':
      return { method: 'GET', url: `${GRAPH_BASE}/me/joinedTeams`, headers: {} };
    case 'channels_list':
      return {
        method: 'GET',
        url: `${GRAPH_BASE}/teams/${assertTeamsId(call.teamId)}/channels`,
        headers: {},
      };
    case 'channel_messages_list':
      return {
        method: 'GET',
        url: withTop(
          `${GRAPH_BASE}/teams/${assertTeamsId(call.teamId)}/channels/${assertTeamsId(call.channelId)}/messages`,
          call.top,
        ),
        headers: {},
      };
    case 'channel_message_send':
      return {
        method: 'POST',
        url: `${GRAPH_BASE}/teams/${assertTeamsId(call.teamId)}/channels/${assertTeamsId(call.channelId)}/messages`,
        headers: { 'content-type': 'application/json' },
        body: messageBody(call.body),
      };
    case 'continue':
      // Pass Graph's complete next-page URL through verbatim (D9) — never
      // reconstruct it from a bare token.
      return { method: 'GET', url: call.nextLink, headers: {} };
  }
}

type ChatMessage = {
  id: string;
  messageType?: string;
  deletedDateTime?: string | null;
  from?: { user?: { id?: string; displayName?: string } | null } | null;
  body?: { contentType?: string; content?: string };
};

type ParsedMessages = {
  messages: { id: string; sender: string | null; text: string }[];
  nextLink: string | null;
};

/**
 * Parse a Graph `chatMessage` list response (shared by chat and channel message
 * lists — same resource type). Filters to `messageType: 'message'` (spec: only
 * message text + standard metadata is in scope) and treats a non-null
 * `deletedDateTime` as hidden (soft-deleted), not filtered out of the raw body.
 */
function parseMessages(responseBody: string): ParsedMessages {
  try {
    const b = JSON.parse(responseBody) as {
      value?: ChatMessage[];
      '@odata.nextLink'?: string;
    };
    const messages = (b.value ?? [])
      .filter((m) => m.messageType === 'message' && !m.deletedDateTime)
      .map((m) => ({
        id: m.id,
        sender: m.from?.user?.displayName ?? null,
        text: m.body?.content ?? '',
      }));
    const nextLink = b['@odata.nextLink'] && b['@odata.nextLink'].length > 0 ? b['@odata.nextLink'] : null;
    return { messages, nextLink };
  } catch {
    return { messages: [], nextLink: null };
  }
}

/** Parse a chat-messages list response. */
export function parseChatMessages(responseBody: string): ParsedMessages {
  return parseMessages(responseBody);
}

/** Parse a channel-messages list response. */
export function parseChannelMessages(responseBody: string): ParsedMessages {
  return parseMessages(responseBody);
}

const adapter: ConnectorAdapter = {
  key: 'teams',
  oauth,
  async ingestEvent() {
    throw new Error('teams.ingestEvent not implemented');
  },
  async send() {
    throw new Error('teams.send is not implemented; use buildTeamsRequest() for sends');
  },
};

export default adapter;
