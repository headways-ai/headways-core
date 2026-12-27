import { describe, expect, it } from 'vitest';
import {
  buildTeamsRequest,
  parseChatMessages,
  parseChannelMessages,
} from './teams.js';

// Recorded Graph fixtures (data-model.md `chatMessage` shape). `deletedDateTime`
// is present-but-null on live messages, populated on soft-delete.
const CHAT_MESSAGES_FIXTURE = {
  value: [
    {
      id: 'msg-1',
      messageType: 'message',
      createdDateTime: '2026-08-01T10:00:00Z',
      deletedDateTime: null,
      from: { user: { id: 'u-1', displayName: 'Alice' } },
      body: { contentType: 'text', content: 'hello' },
      chatId: 'chat-1',
    },
    {
      id: 'msg-2',
      messageType: 'chatEvent',
      createdDateTime: '2026-08-01T10:01:00Z',
      deletedDateTime: null,
      from: null,
      body: { contentType: 'text', content: 'Alice joined' },
      chatId: 'chat-1',
    },
    {
      id: 'msg-3',
      messageType: 'message',
      createdDateTime: '2026-08-01T10:02:00Z',
      deletedDateTime: '2026-08-01T10:03:00Z',
      from: { user: { id: 'u-2', displayName: 'Bob' } },
      body: { contentType: 'text', content: 'deleted message' },
      chatId: 'chat-1',
    },
  ],
  '@odata.nextLink':
    'https://graph.microsoft.com/v1.0/chats/chat-1/messages?$top=2&$skiptoken=abc123',
};

const CHANNEL_MESSAGES_FIXTURE = {
  value: [
    {
      id: 'cmsg-1',
      messageType: 'message',
      createdDateTime: '2026-08-01T11:00:00Z',
      deletedDateTime: null,
      from: { user: { id: 'u-1', displayName: 'Alice' } },
      body: { contentType: 'text', content: 'channel hello' },
      channelIdentity: { teamId: 'team-1', channelId: 'chan-1' },
    },
  ],
  '@odata.nextLink':
    'https://graph.microsoft.com/v1.0/teams/team-1/channels/chan-1/messages?$skiptoken=xyz',
};

describe('buildTeamsRequest — chat operations', () => {
  it('chats_list builds a GET to /me/chats', () => {
    const req = buildTeamsRequest({ op: 'chats_list' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/me/chats');
  });

  it('chat_messages_list builds a GET to /chats/{id}/messages with optional $top', () => {
    const req = buildTeamsRequest({ op: 'chat_messages_list', chatId: 'chat-1', top: 5 });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/chats/chat-1/messages?$top=5',
    );
  });

  it('chat_messages_list omits $top when not provided', () => {
    const req = buildTeamsRequest({ op: 'chat_messages_list', chatId: 'chat-1' });
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/chats/chat-1/messages');
  });

  it('chat_message_send builds a POST with a JSON body', () => {
    const req = buildTeamsRequest({ op: 'chat_message_send', chatId: 'chat-1', body: 'hi' });
    expect(req.method).toBe('POST');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/chats/chat-1/messages');
    expect(req.headers['content-type']).toBe('application/json');
    expect(JSON.parse(req.body!)).toEqual({ body: { content: 'hi', contentType: 'text' } });
  });

  it('continue passes the nextLink through verbatim (D9 — not reconstructed)', () => {
    const req = buildTeamsRequest({
      op: 'continue',
      nextLink:
        'https://graph.microsoft.com/v1.0/chats/chat-1/messages?$top=2&$skiptoken=abc123',
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/chats/chat-1/messages?$top=2&$skiptoken=abc123',
    );
  });

  it('rejects a chat id with a path separator (anti-traversal)', () => {
    expect(() => buildTeamsRequest({ op: 'chat_messages_list', chatId: '../evil' })).toThrow(
      /invalid teams id/,
    );
  });
});

describe('parseChatMessages — response parsing', () => {
  it('filters to messageType: message and treats a non-null deletedDateTime as hidden', () => {
    const parsed = parseChatMessages(JSON.stringify(CHAT_MESSAGES_FIXTURE));
    // msg-2 is a chatEvent (filtered); msg-3 is soft-deleted (hidden).
    expect(parsed.messages.map((m) => m.id)).toEqual(['msg-1']);
    expect(parsed.messages[0]).toMatchObject({
      id: 'msg-1',
      sender: 'Alice',
      text: 'hello',
    });
  });

  it('surfaces the nextLink for pagination continuation', () => {
    const parsed = parseChatMessages(JSON.stringify(CHAT_MESSAGES_FIXTURE));
    expect(parsed.nextLink).toBe(
      'https://graph.microsoft.com/v1.0/chats/chat-1/messages?$top=2&$skiptoken=abc123',
    );
  });

  it('returns empty messages + null nextLink on a malformed body', () => {
    const parsed = parseChatMessages('not-json');
    expect(parsed.messages).toEqual([]);
    expect(parsed.nextLink).toBeNull();
  });
});

describe('buildTeamsRequest — channel operations', () => {
  it('teams_and_channels_list builds a GET to /me/joinedTeams (no pagination, D9)', () => {
    const req = buildTeamsRequest({ op: 'teams_and_channels_list' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/me/joinedTeams');
  });

  it('channels_list builds a GET to /teams/{teamId}/channels', () => {
    const req = buildTeamsRequest({ op: 'channels_list', teamId: 'team-1' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/teams/team-1/channels');
  });

  it('accepts real Graph channel/chat id shapes (colon + @ + dots, not a plain GUID)', () => {
    const channelId = '19:abc123def456@thread.tacv2';
    const req = buildTeamsRequest({
      op: 'channel_messages_list',
      teamId: '72f988bf-86f1-41af-91ab-2d7cd011db47',
      channelId,
    });
    expect(req.url).toBe(
      `https://graph.microsoft.com/v1.0/teams/72f988bf-86f1-41af-91ab-2d7cd011db47/channels/${channelId}/messages`,
    );
  });

  it('channel_messages_list builds a GET to /teams/{teamId}/channels/{channelId}/messages', () => {
    const req = buildTeamsRequest({
      op: 'channel_messages_list',
      teamId: 'team-1',
      channelId: 'chan-1',
      top: 10,
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/teams/team-1/channels/chan-1/messages?$top=10',
    );
  });

  it('channel_message_send builds a POST with a JSON body', () => {
    const req = buildTeamsRequest({
      op: 'channel_message_send',
      teamId: 'team-1',
      channelId: 'chan-1',
      body: 'channel hi',
    });
    expect(req.method).toBe('POST');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/teams/team-1/channels/chan-1/messages',
    );
    expect(JSON.parse(req.body!)).toEqual({
      body: { content: 'channel hi', contentType: 'text' },
    });
  });
});

describe('parseChannelMessages — response parsing', () => {
  it('filters to messageType: message and surfaces the nextLink', () => {
    const parsed = parseChannelMessages(JSON.stringify(CHANNEL_MESSAGES_FIXTURE));
    expect(parsed.messages.map((m) => m.id)).toEqual(['cmsg-1']);
    expect(parsed.messages[0]).toMatchObject({ id: 'cmsg-1', sender: 'Alice' });
    expect(parsed.nextLink).toBe(
      'https://graph.microsoft.com/v1.0/teams/team-1/channels/chan-1/messages?$skiptoken=xyz',
    );
  });
});
