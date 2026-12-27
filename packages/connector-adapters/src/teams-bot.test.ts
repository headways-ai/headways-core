import { describe, expect, it } from 'vitest';
import {
  buildTeamsCreateConversationRequest,
  buildTeamsMentionEntity,
  buildTeamsSendRequest,
  parseTeamsCreateConversationResult,
  decodeTeamsTokenHeader,
  isGuidanceOnly,
  normalizeBotId,
  normalizeTeamsText,
  parseTeamsActivity,
  parseTeamsSendResult,
  validateTeamsBotToken,
  TEAMS_BOT_ISSUER,
} from './teams-bot.js';

const BOT_ID = '33333333-3333-4333-8333-333333333333';

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function token(claims: Record<string, unknown>): string {
  return [
    base64Url({ alg: 'RS256', typ: 'JWT', kid: 'fixture-key' }),
    base64Url(claims),
    Buffer.from('signature-bytes').toString('base64url'),
  ].join('.');
}

const validClaims = {
  iss: TEAMS_BOT_ISSUER,
  aud: BOT_ID,
  appid: BOT_ID,
  exp: Math.floor(Date.now() / 1000) + 3600,
  nbf: Math.floor(Date.now() / 1000) - 60,
};

const acceptSignature = async () => true;

function channelActivity(overrides: Record<string, unknown> = {}) {
  return {
    type: 'message',
    id: '1750000000000',
    timestamp: '2026-11-10T18:00:00.000Z',
    serviceUrl: 'https://smba.trafficmanager.net/amer/',
    channelId: 'msteams',
    from: {
      id: '29:fixture-member',
      aadObjectId: '44444444-4444-4444-8444-444444444444',
      name: 'Fixture Member',
      role: 'user',
    },
    conversation: {
      id: '19:fixture@thread.tacv2;messageid=1750000000000',
      conversationType: 'channel',
      tenantId: '11111111-1111-4111-8111-111111111111',
    },
    recipient: { id: `28:${BOT_ID}`, name: 'Headways' },
    channelData: {
      tenant: { id: '11111111-1111-4111-8111-111111111111' },
      team: { id: '22222222-2222-4222-8222-222222222222' },
      channel: { id: '19:fixture@thread.tacv2' },
    },
    text: '<at>Headways</at> what does the runbook say?',
    entities: [
      {
        type: 'mention',
        text: '<at>Headways</at>',
        mentioned: { id: `28:${BOT_ID}`, name: 'Headways' },
      },
    ],
    replyToId: null,
    ...overrides,
  };
}

describe('parseTeamsActivity', () => {
  it('classifies a channel mention and strips the mention markup', () => {
    const parsed = parseTeamsActivity(channelActivity());
    expect(parsed.kind).toBe('message');
    if (parsed.kind !== 'message') return;
    expect(parsed.surface).toBe('channel');
    expect(parsed.mentionsApp).toBe(true);
    expect(parsed.text).toBe('what does the runbook say?');
    expect(parsed.botAppId).toBe(BOT_ID);
    expect(parsed.conversation.threadRootId).toBe('1750000000000');
    expect(parsed.conversation.tenantId).toBe('11111111-1111-4111-8111-111111111111');
    expect(parsed.conversation.teamId).toBe('22222222-2222-4222-8222-222222222222');
    expect(parsed.conversation.channelId).toBe('19:fixture@thread.tacv2');
    expect(parsed.author.aadObjectId).toBe('44444444-4444-4444-8444-444444444444');
    expect(parsed.author.isBot).toBe(false);
    expect(parsed.mentionFacts).toHaveLength(1);
  });

  it('marks a thread reply without a mention as unmentioned', () => {
    const parsed = parseTeamsActivity(
      channelActivity({
        id: '1750000000001',
        replyToId: '1750000000002',
        text: 'and the rollback step?',
        entities: [],
      }),
    );
    expect(parsed.kind).toBe('message');
    if (parsed.kind !== 'message') return;
    expect(parsed.mentionsApp).toBe(false);
    expect(parsed.conversation.threadRootId).toBe('1750000000002');
  });

  it('derives the thread root from the conversation id when replyToId is absent', () => {
    const parsed = parseTeamsActivity(
      channelActivity({
        id: '1750000000005',
        conversation: {
          id: '19:fixture@thread.tacv2;messageid=1750000000000',
          conversationType: 'channel',
          tenantId: '11111111-1111-4111-8111-111111111111',
        },
      }),
    );
    expect(parsed.kind).toBe('message');
    if (parsed.kind !== 'message') return;
    expect(parsed.conversation.threadRootId).toBe('1750000000000');
  });

  it('captures the channel and team display names', () => {
    const parsed = parseTeamsActivity(
      channelActivity({
        channelData: {
          tenant: { id: '11111111-1111-4111-8111-111111111111' },
          team: { id: '22222222-2222-4222-8222-222222222222', name: 'Headways AI' },
          channel: { id: '19:fixture@thread.tacv2', name: 'Product' },
        },
      }),
    );
    expect(parsed.kind).toBe('message');
    if (parsed.kind !== 'message') return;
    expect(parsed.conversation.channelName).toBe('Product');
    expect(parsed.conversation.teamName).toBe('Headways AI');
  });

  it('classifies a personal message as the personal surface', () => {
    const parsed = parseTeamsActivity(
      channelActivity({
        id: '1750000000003',
        conversation: {
          id: 'a:fixture-personal',
          conversationType: 'personal',
          tenantId: '11111111-1111-4111-8111-111111111111',
        },
        channelData: { tenant: { id: '11111111-1111-4111-8111-111111111111' } },
        text: 'summarize yesterday',
        entities: [],
      }),
    );
    expect(parsed.kind).toBe('message');
    if (parsed.kind !== 'message') return;
    expect(parsed.surface).toBe('personal');
    expect(parsed.mentionsApp).toBe(false);
    expect(parsed.text).toBe('summarize yesterday');
  });

  it.each(['typing', 'messageReaction', 'messageUpdate', 'messageDelete', 'conversationUpdate'])(
    'ignores the %s activity type',
    (type) => {
      const parsed = parseTeamsActivity(channelActivity({ type }));
      expect(parsed).toEqual({ kind: 'ignored', reason: 'activity_type' });
    },
  );

  it('ignores a group chat rather than guessing a surface', () => {
    const parsed = parseTeamsActivity(
      channelActivity({
        conversation: { id: '19:group@thread.v2', conversationType: 'groupChat' },
        channelData: {},
      }),
    );
    expect(parsed).toEqual({ kind: 'ignored', reason: 'unsupported_surface' });
  });

  it('classifies installation lifecycle events separately', () => {
    const parsed = parseTeamsActivity(
      channelActivity({ type: 'installationUpdate', action: 'remove' }),
    );
    expect(parsed.kind).toBe('lifecycle');
    if (parsed.kind !== 'lifecycle') return;
    expect(parsed.action).toBe('remove');
    expect(parsed.tenantId).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('rejects malformed payloads without throwing', () => {
    expect(parseTeamsActivity(null)).toEqual({ kind: 'ignored', reason: 'missing_identity' });
    expect(parseTeamsActivity('nope')).toEqual({ kind: 'ignored', reason: 'missing_identity' });
    expect(parseTeamsActivity({ type: 'message' })).toEqual({
      kind: 'ignored',
      reason: 'missing_identity',
    });
    expect(parseTeamsActivity(channelActivity({ serviceUrl: undefined, id: undefined }))).toEqual({
      kind: 'ignored',
      reason: 'missing_identity',
    });
  });

  it('recognizes a bot author', () => {
    const parsed = parseTeamsActivity(
      channelActivity({ from: { id: `28:${BOT_ID}`, name: 'Headways', role: 'bot' } }),
    );
    expect(parsed.kind).toBe('message');
    if (parsed.kind !== 'message') return;
    expect(parsed.author.isBot).toBe(true);
  });
});

describe('text helpers', () => {
  it('normalizes bot ids and mention markup', () => {
    expect(normalizeBotId(`28:${BOT_ID}`)).toBe(BOT_ID);
    expect(normalizeBotId(BOT_ID)).toBe(BOT_ID);
    expect(normalizeBotId(null)).toBeNull();
    expect(normalizeTeamsText('<at>Headways</at>  hello\n\nworld ')).toBe('hello world');
  });

  it('treats greetings and empty mentions as guidance only', () => {
    expect(isGuidanceOnly('')).toBe(true);
    expect(isGuidanceOnly('hi')).toBe(true);
    expect(isGuidanceOnly('Thanks!')).toBe(true);
    expect(isGuidanceOnly('what changed in the runbook?')).toBe(false);
  });
});

describe('validateTeamsBotToken', () => {
  const base = {
    allowedAppIds: [BOT_ID],
    verifySignature: acceptSignature,
  };

  it('accepts a valid bearer token', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token(validClaims)}`,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.claims.aud).toBe(BOT_ID);
  });

  it.each([
    ['missing header', null, 'missing_authorization'],
    ['non-bearer', 'Basic abc', 'malformed_token'],
    ['two segments', 'a.b', 'malformed_token'],
    ['bad alg', `${base64Url({ alg: 'none' })}.${base64Url(validClaims)}.c2ln`, 'malformed_token'],
  ])('rejects a %s', async (_label, authorization, reason) => {
    const result = await validateTeamsBotToken({ ...base, authorization });
    expect(result).toEqual({ ok: false, reason });
  });

  it('rejects a bad signature', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token(validClaims)}`,
      verifySignature: async () => false,
    });
    expect(result).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects the wrong issuer', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, iss: 'https://sts.windows.net/x/' })}`,
    });
    expect(result).toEqual({ ok: false, reason: 'wrong_issuer' });
  });

  it('rejects an audience that is not a registered application', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, aud: 'someone-else' })}`,
    });
    expect(result).toEqual({ ok: false, reason: 'wrong_audience' });
  });

  it('rejects an unknown application claim', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, appid: 'other-app' })}`,
    });
    expect(result).toEqual({ ok: false, reason: 'unknown_application' });
  });

  it('rejects an expired token beyond the skew window', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, exp: 1_000 })}`,
    });
    expect(result).toEqual({ ok: false, reason: 'expired' });
  });

  it('accepts an expiry inside the clock-skew window', async () => {
    const now = new Date();
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, exp: Math.floor(now.getTime() / 1000) - 30 })}`,
      now,
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a token whose validity starts beyond the skew window', async () => {
    const now = new Date();
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, nbf: Math.floor(now.getTime() / 1000) + 900 })}`,
      now,
    });
    expect(result).toEqual({ ok: false, reason: 'not_yet_valid' });
  });

  it('rejects a token minted for a different service url', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, serviceurl: 'https://evil.example.com/' })}`,
      expectedServiceUrl: 'https://smba.trafficmanager.net/amer/',
    });
    expect(result).toEqual({ ok: false, reason: 'service_url_mismatch' });
  });

  it('rejects a token with no service url when one is expected', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token(validClaims)}`,
      expectedServiceUrl: 'https://smba.trafficmanager.net/amer/',
    });
    expect(result).toEqual({ ok: false, reason: 'service_url_mismatch' });
  });

  it('rejects a token minted for a different tenant', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, tid: 'tenant-a' })}`,
      expectedTenantId: 'tenant-b',
    });
    expect(result).toEqual({ ok: false, reason: 'wrong_tenant' });
  });

  it('rejects a token with no tenant claim when one is expected', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token(validClaims)}`,
      expectedTenantId: 'tenant-b',
    });
    expect(result).toEqual({ ok: false, reason: 'wrong_tenant' });
  });

  it('accepts a token minted for the payload tenant', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, tid: 'tenant-b' })}`,
      expectedTenantId: 'tenant-b',
    });
    expect(result.ok).toBe(true);
  });

  it('accepts a single-tenant token that names the tenant in its service url', async () => {
    const tenant = 'd99eac1d-a944-497f-9440-fc29708de3df';
    const serviceurl = `https://smba.trafficmanager.net/amer/${tenant}/`;
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, serviceurl })}`,
      expectedServiceUrl: serviceurl,
      expectedTenantId: tenant,
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a single-tenant token whose service url names another tenant', async () => {
    const serviceurl = 'https://smba.trafficmanager.net/amer/11111111-1111-4111-8111-111111111111/';
    const result = await validateTeamsBotToken({
      ...base,
      authorization: `Bearer ${token({ ...validClaims, serviceurl })}`,
      expectedServiceUrl: serviceurl,
      expectedTenantId: '22222222-2222-4222-8222-222222222222',
    });
    expect(result).toEqual({ ok: false, reason: 'wrong_tenant' });
  });

  it('rejects an expected application that does not match', async () => {
    const result = await validateTeamsBotToken({
      ...base,
      allowedAppIds: [BOT_ID, 'another'],
      expectedAppId: 'another',
      authorization: `Bearer ${token(validClaims)}`,
    });
    expect(result).toEqual({ ok: false, reason: 'unknown_application' });
  });

  it('exposes the key id from the header', () => {
    const header = decodeTeamsTokenHeader(token(validClaims));
    expect(header?.kid).toBe('fixture-key');
  });
});

describe('outbound Bot Connector', () => {
  it('builds a thread reply URL', () => {
    const request = buildTeamsSendRequest({
      serviceUrl: 'https://smba.trafficmanager.net/amer/',
      conversationId: '19:fixture@thread.tacv2;messageid=1750000000000',
      replyToActivityId: '1750000000002',
      text: 'answer',
    });
    expect(request.url).toBe(
      'https://smba.trafficmanager.net/amer/v3/conversations/19%3Afixture%40thread.tacv2%3Bmessageid%3D1750000000000/activities/1750000000002',
    );
    expect(JSON.parse(request.body)).toEqual({ type: 'message', text: 'answer' });
  });

  it('builds a channel post URL and structured mentions', () => {
    const request = buildTeamsSendRequest({
      serviceUrl: 'https://smba.trafficmanager.net/amer',
      conversationId: '19:fixture@thread.tacv2',
      text: 'deploy finished',
      mentions: [{ id: '29:member', name: 'Fixture Member' }],
    });
    expect(request.url).toBe(
      'https://smba.trafficmanager.net/amer/v3/conversations/19%3Afixture%40thread.tacv2/activities',
    );
    const body = JSON.parse(request.body);
    expect(body.text).toContain('<at>Fixture Member</at>');
    expect(body.entities).toEqual([
      buildTeamsMentionEntity({ id: '29:member', name: 'Fixture Member' }),
    ]);
  });

  it('maps provider responses onto send outcomes', () => {
    expect(parseTeamsSendResult({ status: 201, body: '{"id":"1750000000123"}' })).toEqual({
      kind: 'posted',
      activityId: '1750000000123',
    });
    expect(parseTeamsSendResult({ status: 429, body: '', retryAfterSeconds: 7 })).toEqual({
      kind: 'rate_limited',
      retryAfterSeconds: 7,
    });
    expect(parseTeamsSendResult({ status: 403, body: '' })).toEqual({
      kind: 'rejected',
      reason: 'unauthorized',
    });
    expect(parseTeamsSendResult({ status: 500, body: '' })).toEqual({
      kind: 'ambiguous',
      reason: 'provider_500',
    });
    expect(parseTeamsSendResult({ status: 200, body: '{}' })).toEqual({
      kind: 'ambiguous',
      reason: 'missing_activity_id',
    });
  });
});

describe('Teams proactive conversation creation', () => {
  it('addresses a 1:1 conversation to the sender in their tenant', () => {
    const request = buildTeamsCreateConversationRequest({
      serviceUrl: 'https://smba.trafficmanager.net/amer/',
      botAppId: BOT_ID,
      tenantId: '11111111-1111-4111-8111-111111111111',
      memberObjectId: '44444444-4444-4444-8444-444444444444',
    });
    expect(request.method).toBe('POST');
    expect(request.url).toBe('https://smba.trafficmanager.net/amer/v3/conversations');
    expect(JSON.parse(request.body)).toEqual({
      bot: { id: BOT_ID },
      isGroup: false,
      members: [{ id: '44444444-4444-4444-8444-444444444444' }],
      tenantId: '11111111-1111-4111-8111-111111111111',
      channelData: { tenant: { id: '11111111-1111-4111-8111-111111111111' } },
    });
  });

  it('refuses to build a request without a verified member and tenant', () => {
    expect(() =>
      buildTeamsCreateConversationRequest({
        serviceUrl: 'https://smba.trafficmanager.net/amer/',
        botAppId: BOT_ID,
        tenantId: '',
        memberObjectId: '',
      }),
    ).toThrow();
  });

  it('maps a created conversation to its id', () => {
    expect(
      parseTeamsCreateConversationResult({
        status: 201,
        body: JSON.stringify({ id: 'a:personal-conversation' }),
      }),
    ).toEqual({ kind: 'created', conversationId: 'a:personal-conversation' });
  });

  it('maps an uninstalled user to a refusal and never to a conversation', () => {
    expect(parseTeamsCreateConversationResult({ status: 403, body: '{}' })).toEqual({
      kind: 'rejected',
      reason: 'unauthorized',
    });
    expect(parseTeamsCreateConversationResult({ status: 404, body: '{}' })).toEqual({
      kind: 'rejected',
      reason: 'not_found',
    });
    expect(parseTeamsCreateConversationResult({ status: 200, body: '{}' })).toEqual({
      kind: 'ambiguous',
      reason: 'missing_conversation_id',
    });
  });

  it('treats a provider outage as ambiguous, not a refusal', () => {
    expect(parseTeamsCreateConversationResult({ status: 503, body: '' })).toEqual({
      kind: 'ambiguous',
      reason: 'provider_503',
    });
  });
});
