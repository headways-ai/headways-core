import { describe, expect, it } from 'vitest';
import { evaluateBindingReadiness, reconcileAvailability } from '../src/readiness.js';

const routine = {
  publishedVersionId: 'rv-1',
  runWorkstreamId: 'ws-1',
  workstreamArchived: false,
};
const channel = { id: 'C1', name: 'support', isPrivate: false, isMember: true };

function readiness(overrides: Partial<Parameters<typeof evaluateBindingReadiness>[0]> = {}) {
  return evaluateBindingReadiness({
    connectionStatus: 'active',
    consumers: ['messaging'],
    routine,
    channel,
    ...overrides,
  });
}

describe('binding readiness', () => {
  it('is ready only when every gate passes', () => {
    expect(readiness()).toEqual({ ready: true, availability: 'available' });
  });

  it('reports each missing prerequisite distinctly', () => {
    expect(readiness({ connectionStatus: 'needs_relink' })).toMatchObject({
      ready: false,
      reason: 'connection_inactive',
    });
    expect(readiness({ consumers: ['data_sync'] })).toMatchObject({
      reason: 'messaging_consumer_missing',
    });
    expect(readiness({ routine: { ...routine, publishedVersionId: null } })).toMatchObject({
      reason: 'routine_version_missing',
    });
    expect(readiness({ routine: { ...routine, runWorkstreamId: null } })).toMatchObject({
      reason: 'routine_home_missing',
    });
    expect(readiness({ routine: { ...routine, workstreamArchived: true } })).toMatchObject({
      reason: 'routine_home_missing',
    });
    expect(readiness({ routine: null })).toMatchObject({
      reason: 'routine_version_missing',
    });
    expect(readiness({ channel: null })).toMatchObject({ reason: 'channel_not_visible' });
    expect(readiness({ channel: { ...channel, isMember: false } })).toMatchObject({
      reason: 'bot_not_in_channel',
    });
  });

  it('keeps availability a finite value for the API', () => {
    for (const result of [
      readiness(),
      readiness({ connectionStatus: 'expired' }),
      readiness({ channel: null }),
    ]) {
      expect(['available', 'unavailable']).toContain(result.availability);
    }
  });
});

describe('availability reconciliation', () => {
  it('marks bindings unavailable when the channel disappears or the bot leaves', () => {
    const results = reconcileAvailability({
      bindings: [
        { id: 'b1', externalChannelId: 'C1', available: true },
        { id: 'b2', externalChannelId: 'C2', available: true },
        { id: 'b3', externalChannelId: 'C3', available: true },
      ],
      channels: [channel, { ...channel, id: 'C2', isMember: false }],
    });
    expect(results).toEqual([
      { id: 'b1', available: true, reason: null },
      { id: 'b2', available: false, reason: 'bot_not_in_channel' },
      { id: 'b3', available: false, reason: 'channel_not_visible' },
    ]);
  });

  it('never invents channels or re-targets a binding', () => {
    const results = reconcileAvailability({
      bindings: [{ id: 'b1', externalChannelId: 'C-missing', available: true }],
      channels: [channel],
    });
    expect(results).toEqual([{ id: 'b1', available: false, reason: 'channel_not_visible' }]);
  });
});

import { evaluateSendGate } from '../src/readiness.js';

describe('send-time gate', () => {
  const binding = { enabled: true, retiredAt: null, connectionId: 'conn-1' };
  const connection = { status: 'active', revokedAt: null };

  it('allows a send only on a live binding and active connection', () => {
    expect(evaluateSendGate({ binding, connection })).toEqual({ allowed: true });
  });

  it('stops every disable, rebind, disconnect and revoke before the request', () => {
    expect(evaluateSendGate({ binding: null, connection })).toEqual({
      allowed: false,
      reason: 'binding_missing',
    });
    expect(evaluateSendGate({ binding: { ...binding, enabled: false }, connection })).toEqual({
      allowed: false,
      reason: 'binding_disabled',
    });
    expect(
      evaluateSendGate({
        binding: { ...binding, retiredAt: '2026-11-04T00:00:00.000Z' },
        connection,
      }),
    ).toEqual({ allowed: false, reason: 'binding_retired' });
    expect(evaluateSendGate({ binding, connection: null })).toEqual({
      allowed: false,
      reason: 'connection_missing',
    });
    expect(
      evaluateSendGate({ binding, connection: { status: 'active', revokedAt: '2026-11-04' } }),
    ).toEqual({ allowed: false, reason: 'connection_revoked' });
    expect(
      evaluateSendGate({ binding, connection: { status: 'needs_relink', revokedAt: null } }),
    ).toEqual({
      allowed: false,
      reason: 'connection_inactive',
    });
  });
});

import { evaluateMessagingConnectorReadiness } from '../src/readiness.js';

describe('messaging connector readiness', () => {
  it('walks the admin from installation to a usable channel', () => {
    expect(
      evaluateMessagingConnectorReadiness({
        installation: null,
        consumers: [],
        hasLiveBinding: false,
      }),
    ).toEqual({ status: 'not_installed', ready: false, reason: 'no_installation' });

    expect(
      evaluateMessagingConnectorReadiness({
        installation: { status: 'active', revokedAt: null },
        consumers: ['data_sync'],
        hasLiveBinding: true,
      }),
    ).toMatchObject({ status: 'needs_attention', reason: 'messaging_consumer_missing' });

    expect(
      evaluateMessagingConnectorReadiness({
        installation: { status: 'active', revokedAt: null },
        consumers: ['messaging'],
        hasLiveBinding: false,
      }),
    ).toEqual({ status: 'installed', ready: false, reason: 'no_bound_channel' });

    expect(
      evaluateMessagingConnectorReadiness({
        installation: { status: 'active', revokedAt: null },
        consumers: ['messaging'],
        hasLiveBinding: true,
      }),
    ).toEqual({ status: 'ready', ready: true, reason: null });
  });

  it('flags an inactive or revoked installation', () => {
    expect(
      evaluateMessagingConnectorReadiness({
        installation: { status: 'initializing', revokedAt: null },
        consumers: ['messaging'],
        hasLiveBinding: true,
      }),
    ).toMatchObject({ status: 'needs_attention', reason: 'installation_inactive' });
    expect(
      evaluateMessagingConnectorReadiness({
        installation: { status: 'active', revokedAt: '2026-11-04T00:00:00Z' },
        consumers: ['messaging'],
        hasLiveBinding: true,
      }),
    ).toMatchObject({ status: 'needs_attention', reason: 'installation_revoked' });
  });
});
