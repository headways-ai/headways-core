import { describe, expect, it } from 'vitest';
import {
  normalizeTeamsInbound,
  TEAMS_INBOUND_ALLOWED_FIELDS,
  toAdmittedMessage,
  validateInboundAcceptance,
} from '../src/inbound.js';

const BOT = 'bot-app-1';
const TENANT = 'tenant-1';
const TEAM = 'team-1';
const CHANNEL = 'channel-1';
const ACTIVITY = '1750000000000';

const proof = {
  proofId: 'proof-teams-1',
  audience: 'teams_messaging',
  binding: 'teams:user-1:tenant-1:object-1',
  capturedAt: '2026-11-10T18:00:00.000Z',
  expiresAt: '2026-11-11T18:00:00.000Z',
  membershipGeneration: '3',
  policyGeneration: '5',
};

function teamsRaw(overrides: Record<string, unknown> = {}) {
  return {
    provider: 'teams',
    appId: BOT,
    workspaceId: TENANT,
    teamId: TEAM,
    channelId: CHANNEL,
    serviceUrl: 'https://smba.trafficmanager.net/amer/',
    channelName: 'Product',
    externalMessageId: ACTIVITY,
    externalThreadId: ACTIVITY,
    organizationId: 'org-1',
    connectionId: 'conn-1',
    bindingId: 'binding-1',
    bindingVersion: 4,
    admissionGeneration: '9',
    author: { userId: 'user-1', externalUserId: 'object-1' },
    proof,
    text: 'what changed in the runbook?',
    receivedAt: '2026-11-10T18:00:01.000Z',
    mentionsApp: true,
    ...overrides,
  };
}

const workflowId = ['teams-in', BOT, TENANT, TEAM, CHANNEL, ACTIVITY].join(':');

function validate(overrides: Record<string, unknown> = {}) {
  return validateInboundAcceptance({
    workflowId,
    // A private turn runs under its own workflow name; the durable identity is
    // still the same activity.
    workflowName:
      overrides.surface === 'personal' ? 'processTeamsPersonalInbound' : 'processTeamsInbound',
    raw: teamsRaw(overrides),
    expectedOrganizationId: 'org-1',
  });
}

describe('Teams surface-aware admission', () => {
  it('accepts a mentioned channel turn', () => {
    const result = validate({ surface: 'channel' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.surface).toBe('channel');
    expect(result.input.mentionsApp).toBe(true);
  });

  it('requires a mention on every channel turn, including replies', () => {
    expect(validate({ surface: 'channel', mentionsApp: false })).toEqual({
      ok: false,
      reason: 'missing_mention',
    });
    expect(validate({ mentionsApp: false })).toEqual({
      ok: false,
      reason: 'missing_mention',
    });
  });

  const personal = {
    surface: 'personal',
    mentionsApp: false,
    workstreamId: 'ws-1',
    routineId: 'routine-1',
  };

  it('admits a personal turn without a mention', () => {
    const result = validate(personal);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.surface).toBe('personal');
    expect(result.input.mentionsApp).toBe(false);
  });

  it('still refuses empty text on the personal surface', () => {
    expect(validate({ ...personal, text: '   ' })).toEqual({
      ok: false,
      reason: 'empty_text',
    });
  });

  it('refuses an unknown surface rather than assuming one', () => {
    expect(validate({ surface: 'groupChat' })).toEqual({
      ok: false,
      reason: 'malformed_input',
    });
  });

  it('refuses a bot or app author on either surface', () => {
    expect(validate({ ...personal, authorIsBot: true })).toEqual({
      ok: false,
      reason: 'author_is_bot',
    });
    expect(validate({ authorIsApp: true })).toEqual({ ok: false, reason: 'app_author' });
  });

  it('carries the surface into the admitted message and ignores the worker home', () => {
    const result = validate(personal);
    if (!result.ok) throw new Error('expected acceptance');
    expect(result.input.surface).toBe('personal');
    expect(result.input.personal).toBeNull();
    const admitted = toAdmittedMessage(result.input);
    expect(admitted.route.provider).toBe('teams');
    expect(admitted.route.teamId).toBe(TEAM);
    expect(admitted.bindingId).toBe('');
    expect(admitted.bindingVersion).toBe(1);
  });
});

describe('Teams inbound allow-list', () => {
  it('retains exactly the allow-listed fields', () => {
    const result = normalizeTeamsInbound(teamsRaw());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.retained).sort()).toEqual([...TEAMS_INBOUND_ALLOWED_FIELDS].sort());
    expect(result.discarded).toEqual([]);
  });

  it('discards raw payloads, tokens and profile fields before persistence', () => {
    const result = normalizeTeamsInbound(
      teamsRaw({
        rawActivity: { entities: [{ type: 'mention' }] },
        attachments: [{ contentType: 'application/vnd.microsoft.card' }],
        authorization: 'Bearer provider-token',
        email: 'member@example.com',
        displayName: 'Fixture Member',
        author: {
          userId: 'user-1',
          externalUserId: 'object-1',
          displayName: 'Fixture Member',
          email: 'member@example.com',
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.discarded.sort()).toEqual([
      'attachments',
      'authorization',
      'displayName',
      'email',
      'rawActivity',
    ]);
    const serialized = JSON.stringify(result.retained);
    expect(serialized).not.toContain('provider-token');
    expect(serialized).not.toContain('member@example.com');
    expect(serialized).not.toContain('Fixture Member');
    expect(result.retained.author).toEqual({ userId: 'user-1', externalUserId: 'object-1' });
  });

  it('normalizes mention markup out of the retained text', () => {
    const result = normalizeTeamsInbound(
      teamsRaw({ text: '  <at>Headways</at>  what\n\nchanged?  ' }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.retained.text).toBe('what changed?');
  });

  it('rejects a record missing a required field', () => {
    const { channelId: _omitted, ...partial } = teamsRaw();
    const result = normalizeTeamsInbound(partial);
    expect(result).toEqual({
      ok: false,
      reason: 'missing_field',
      fields: ['channelId'],
    });
  });

  it('rejects a non-object payload', () => {
    expect(normalizeTeamsInbound(null)).toEqual({
      ok: false,
      reason: 'malformed_input',
      fields: [],
    });
  });
});

// ── Route re-derivation at acceptance ────────────────────────────

import { bindingMatchesInbound, type BindingIdentity } from '../src/inbound.js';

const admitted = {
  provider: 'teams' as const,
  appId: BOT,
  workspaceId: TENANT,
  teamId: TEAM,
  channelId: CHANNEL,
  externalMessageId: ACTIVITY,
  externalThreadId: ACTIVITY,
  organizationId: 'org-1',
  connectionId: 'conn-1',
  bindingId: 'binding-1',
  bindingVersion: 4,
  admissionGeneration: '9',
  author: { userId: 'user-1', externalUserId: 'object-1' },
  proof,
  text: 'what changed?',
  receivedAt: '2026-11-10T18:00:01.000Z',
  mentionsApp: true,
  surface: 'channel' as const,
};

const currentBinding: BindingIdentity = {
  provider: 'teams',
  externalWorkspaceId: TENANT,
  externalChannelId: CHANNEL,
  enabled: true,
  version: 4,
  retiredAt: null,
};

describe('bindingMatchesInbound', () => {
  it('accepts a durable route that agrees with the enabled binding', () => {
    expect(bindingMatchesInbound(admitted, currentBinding, { hasExistingThread: false })).toEqual({
      ok: true,
    });
  });

  it('rejects a missing, disabled or retired binding', () => {
    expect(bindingMatchesInbound(admitted, null, { hasExistingThread: false })).toEqual({
      ok: false,
      reason: 'binding_missing',
    });
    expect(
      bindingMatchesInbound(
        admitted,
        { ...currentBinding, enabled: false },
        {
          hasExistingThread: false,
        },
      ),
    ).toEqual({ ok: false, reason: 'binding_disabled' });
    expect(
      bindingMatchesInbound(
        admitted,
        { ...currentBinding, retiredAt: '2026-11-10T00:00:00.000Z' },
        { hasExistingThread: false },
      ),
    ).toEqual({ ok: false, reason: 'binding_disabled' });
  });

  it('rejects a route that disagrees with the binding row', () => {
    expect(
      bindingMatchesInbound(
        admitted,
        { ...currentBinding, externalChannelId: 'another-channel' },
        { hasExistingThread: false },
      ),
    ).toEqual({ ok: false, reason: 'route_mismatch' });
    expect(
      bindingMatchesInbound(
        admitted,
        { ...currentBinding, externalWorkspaceId: 'another-tenant' },
        { hasExistingThread: false },
      ),
    ).toEqual({ ok: false, reason: 'route_mismatch' });
    expect(
      bindingMatchesInbound({ ...admitted, provider: 'slack' as const }, currentBinding, {
        hasExistingThread: false,
      }),
    ).toEqual({ ok: false, reason: 'provider_mismatch' });
  });

  it('rejects a version the binding never had', () => {
    expect(
      bindingMatchesInbound({ ...admitted, bindingVersion: 9 }, currentBinding, {
        hasExistingThread: false,
      }),
    ).toEqual({ ok: false, reason: 'binding_version_ahead' });
  });

  it('allows an older version only when the thread already exists', () => {
    expect(
      bindingMatchesInbound({ ...admitted, bindingVersion: 3 }, currentBinding, {
        hasExistingThread: false,
      }),
    ).toEqual({ ok: false, reason: 'binding_version_stale' });
    expect(
      bindingMatchesInbound({ ...admitted, bindingVersion: 3 }, currentBinding, {
        hasExistingThread: true,
      }),
    ).toEqual({ ok: true });
  });
});

// ── Personal-surface admission ───────────────────────────────

import { admitPersonalTurn } from '../src/inbound.js';

describe('admitPersonalTurn', () => {
  const base = {
    surface: 'personal' as const,
    mentionsApp: false,
    hasVerifiedLink: true,
    isMember: true,
    organizationId: 'org-1',
  };

  it('admits a private message with no mention', () => {
    expect(admitPersonalTurn(base)).toEqual({ ok: true });
  });

  it('refuses a channel turn on the personal path', () => {
    expect(admitPersonalTurn({ ...base, surface: 'channel' })).toEqual({
      ok: false,
      reason: 'not_personal_surface',
    });
  });

  it('refuses a person with no verified link', () => {
    expect(admitPersonalTurn({ ...base, hasVerifiedLink: false })).toEqual({
      ok: false,
      reason: 'unverified_identity',
    });
  });

  it('refuses a member who has left the organization', () => {
    expect(admitPersonalTurn({ ...base, isMember: false })).toEqual({
      ok: false,
      reason: 'member_left',
    });
  });

  it('refuses when the organization could not be resolved from the installation', () => {
    expect(admitPersonalTurn({ ...base, organizationId: null })).toEqual({
      ok: false,
      reason: 'organization_required',
    });
  });
});
