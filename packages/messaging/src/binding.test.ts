import { describe, expect, it } from 'vitest';
import {
  applyVerificationEvent,
  bindingUnavailableReason,
  consumeEvidenceForEnable,
  consumeSlackEvidenceForEnable,
  evidenceStillApplies,
  isVerificationTerminal,
  sanitizeSlackEvidence,
  sanitizeTeamsEvidence,
  startVerification,
  verificationIsExpired,
  type TeamsBindingEvidence,
  type TeamsVerification,
} from './binding.js';
import { TEAMS_VERIFICATION_TTL_MS } from './contracts.js';

const NOW = new Date('2026-11-10T18:00:00.000Z');

function started(overrides: Partial<Parameters<typeof startVerification>[0]> = {}) {
  return startVerification({
    bindingId: 'binding-1',
    bindingVersion: 3,
    verificationId: 'verification-1',
    challenge: 'challenge-token',
    instruction: 'Post a mention in the channel.',
    now: NOW,
    ...overrides,
  });
}

function verified(): TeamsVerification {
  let state = started();
  const events = [
    { type: 'root_observed', at: '2026-11-10T18:00:30.000Z', activityId: 'root' },
    { type: 'reply_posted', at: '2026-11-10T18:00:40.000Z', activityId: 'root-reply' },
    { type: 'follow_up_observed', at: '2026-11-10T18:01:00.000Z', activityId: 'follow-up' },
    {
      type: 'follow_up_reply_posted',
      at: '2026-11-10T18:01:10.000Z',
      activityId: 'follow-up-reply',
    },
  ] as const;
  for (const event of events) {
    const decision = applyVerificationEvent(state, event);
    if (!decision.ok) throw new Error(`unexpected rejection: ${decision.reason}`);
    state = decision.verification;
  }
  return state;
}

const completeEvidence = {
  botAppId: 'bot-app',
  tenantId: 'tenant-1',
  teamId: 'team-1',
  channelId: 'channel-1',
  conversationId: 'conversation-1',
  rootActivityId: 'root',
  rootReplyActivityId: 'root-reply',
  followUpReplyActivityId: 'follow-up-reply',
  verifiedVersion: 3,
  verificationId: 'verification-1',
};

describe('verification state machine', () => {
  it('starts awaiting the root mention with a ten-minute TTL', () => {
    const state = started();
    expect(state.status).toBe('awaiting_root');
    expect(state.expiresAt).toBe(new Date(NOW.getTime() + TEAMS_VERIFICATION_TTL_MS).toISOString());
    expect(state.observed.rootMentionAt).toBeNull();
  });

  it('walks the three provider-confirmed facts to verified', () => {
    const state = verified();
    expect(state.status).toBe('verified');
    expect(state.observed).toEqual({
      rootMentionAt: '2026-11-10T18:00:30.000Z',
      rootActivityId: 'root',
      rootReplyActivityId: 'root-reply',
      followUpObservedAt: '2026-11-10T18:01:00.000Z',
      followUpActivityId: 'follow-up',
      followUpReplyActivityId: 'follow-up-reply',
    });
    expect(isVerificationTerminal(state.status)).toBe(true);
  });

  it('refuses an event out of order', () => {
    const decision = applyVerificationEvent(started(), {
      type: 'reply_posted',
      at: NOW.toISOString(),
      activityId: 'x',
    });
    expect(decision.ok).toBe(false);
    if (decision.ok) return;
    expect(decision.reason).toBe('wrong_state');
  });

  it('refuses any transition after a terminal state', () => {
    const decision = applyVerificationEvent(verified(), {
      type: 'expire',
      at: '2026-11-11T00:00:00.000Z',
    });
    expect(decision.ok).toBe(false);
    if (decision.ok) return;
    expect(decision.reason).toBe('terminal');
  });

  it('refuses a transition after expiry', () => {
    const later = new Date(NOW.getTime() + TEAMS_VERIFICATION_TTL_MS + 1);
    const decision = applyVerificationEvent(started(), {
      type: 'root_observed',
      at: later.toISOString(),
      activityId: 'root',
    });
    expect(decision).toMatchObject({ ok: false, reason: 'expired' });
  });

  it('refuses a transition pinned to another binding version', () => {
    const decision = applyVerificationEvent(
      started(),
      { type: 'root_observed', at: NOW.toISOString(), activityId: 'root' },
      { bindingVersion: 4 },
    );
    expect(decision).toMatchObject({ ok: false, reason: 'version_mismatch' });
  });

  it('records a failed reply as a bounded failure reason', () => {
    let state = started();
    state = applyVerificationEvent(state, {
      type: 'root_observed',
      at: NOW.toISOString(),
      activityId: 'root',
    }).verification;
    const failed = applyVerificationEvent(state, {
      type: 'reply_failed',
      at: NOW.toISOString(),
      reason: 'provider_unauthorized',
    });
    expect(failed.ok).toBe(true);
    expect(failed.verification.status).toBe('failed');
    expect(failed.verification.failureReason).toBe('provider_unauthorized');
  });

  it('invalidates on request', () => {
    const decision = applyVerificationEvent(started(), {
      type: 'invalidate',
      at: NOW.toISOString(),
      reason: 'route_changed',
    });
    expect(decision.ok).toBe(true);
    expect(decision.verification.status).toBe('invalidated');
    expect(decision.verification.failureReason).toBe('route_changed');
  });

  it('reports expiry without mutating state', () => {
    const state = started();
    expect(verificationIsExpired(state, NOW)).toBe(false);
    expect(
      verificationIsExpired(state, new Date(NOW.getTime() + TEAMS_VERIFICATION_TTL_MS + 1)),
    ).toBe(true);
  });
});

describe('channel evidence capture', () => {
  it('accepts exactly the allow-listed keys', () => {
    const result = sanitizeTeamsEvidence({ ...completeEvidence });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.evidence.conversationId).toBe('conversation-1');
  });

  it('rejects smuggled keys instead of dropping them', () => {
    const result = sanitizeTeamsEvidence({
      ...completeEvidence,
      serviceUrl: 'https://evil.example.com',
      secretRef: 'secret',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rejectedKeys.sort()).toEqual(['secretRef', 'serviceUrl']);
  });

  it('rejects incomplete evidence', () => {
    const { conversationId: _omitted, ...partial } = completeEvidence;
    const result = sanitizeTeamsEvidence(partial);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missingKeys).toContain('conversationId');
  });
});

describe('enablement', () => {
  const evidence: TeamsBindingEvidence = { ...completeEvidence };

  it('consumes evidence into the next version', () => {
    const decision = consumeEvidenceForEnable({
      evidence,
      verification: verified(),
      bindingVersion: 3,
      nextVersion: 4,
      retiredAt: null,
    });
    expect(decision.ok).toBe(true);
    if (!decision.ok) return;
    expect(decision.providerConfig.verifiedVersion).toBe(4);
    expect(decision.providerConfig.verificationId).toBe('verification-1');
  });

  it('refuses to enable without evidence', () => {
    const decision = consumeEvidenceForEnable({
      evidence: null,
      verification: null,
      bindingVersion: 3,
      nextVersion: 4,
      retiredAt: null,
    });
    expect(decision).toEqual({ ok: false, reason: 'verification_required' });
  });

  it('refuses stale evidence from an earlier version', () => {
    const decision = consumeEvidenceForEnable({
      evidence: { ...evidence, verifiedVersion: 2 },
      verification: verified(),
      bindingVersion: 3,
      nextVersion: 4,
      retiredAt: null,
    });
    expect(decision).toEqual({ ok: false, reason: 'stale_verification' });
  });

  it('refuses to enable a retired binding', () => {
    const decision = consumeEvidenceForEnable({
      evidence,
      verification: verified(),
      bindingVersion: 3,
      nextVersion: 4,
      retiredAt: '2026-11-10T18:00:00.000Z',
    });
    expect(decision).toEqual({ ok: false, reason: 'binding_retired' });
  });

  it('keeps evidence valid only while channel, installation and version agree', () => {
    const channel = { tenantId: 'tenant-1', channelId: 'channel-1', teamId: 'team-1' };
    const installation = { botAppId: 'bot-app', tenantId: 'tenant-1' };
    expect(evidenceStillApplies({ evidence, bindingVersion: 3, channel, installation })).toBe(true);
    expect(
      evidenceStillApplies({
        evidence,
        bindingVersion: 4,
        channel,
        installation,
      }),
    ).toBe(false);
    expect(
      evidenceStillApplies({
        evidence,
        bindingVersion: 3,
        channel: { ...channel, channelId: 'other' },
        installation,
      }),
    ).toBe(false);
    expect(
      evidenceStillApplies({
        evidence,
        bindingVersion: 3,
        channel,
        installation: { botAppId: 'other-app', tenantId: 'tenant-1' },
      }),
    ).toBe(false);
  });

  it('treats a route change as invalidation once the evidence is captured', () => {
    const decision = applyVerificationEvent(verified(), {
      type: 'invalidate',
      at: '2026-11-10T19:00:00.000Z',
      reason: 'route_changed',
    });
    expect(decision.ok).toBe(true);
    expect(decision.verification.status).toBe('invalidated');
  });
});

describe('administrator visibility', () => {
  it('names the first reason a binding cannot accept work', () => {
    expect(
      bindingUnavailableReason({
        retiredAt: null,
        enabled: true,
        verificationStatus: 'verified',
        installationStatus: 'active',
      }),
    ).toBeNull();
    expect(
      bindingUnavailableReason({
        retiredAt: '2026-11-10T00:00:00.000Z',
        enabled: true,
        verificationStatus: 'verified',
        installationStatus: 'active',
      }),
    ).toBe('retired');
    expect(
      bindingUnavailableReason({
        retiredAt: null,
        enabled: false,
        verificationStatus: 'verified',
        installationStatus: 'active',
      }),
    ).toBe('disabled');
    expect(
      bindingUnavailableReason({
        retiredAt: null,
        enabled: true,
        verificationStatus: 'expired',
        installationStatus: 'active',
      }),
    ).toBe('unverified');
    expect(
      bindingUnavailableReason({
        retiredAt: null,
        enabled: true,
        verificationStatus: 'verified',
        installationStatus: 'unavailable',
      }),
    ).toBe('installation_unavailable');
  });
});

describe('Slack verified channel evidence', () => {
  const evidence = {
    appId: 'A-1',
    workspaceId: 'T-1',
    channelId: 'C-1',
    rootTs: '1700000000.000100',
    rootReplyTs: '1700000000.000200',
    followUpTs: '1700000000.000300',
    followUpReplyTs: '1700000000.000400',
    verifiedVersion: 3,
    verificationId: 'verification-1',
  };

  it('accepts only the allow-listed evidence keys', () => {
    expect(sanitizeSlackEvidence(evidence)).toEqual({ ok: true, evidence });
    const rejected = sanitizeSlackEvidence({ ...evidence, serviceUrl: 'https://evil' });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) return;
    expect(rejected.rejectedKeys).toContain('serviceUrl');
  });

  it('consumes verified evidence into the next version only', () => {
    const verification = { ...started(), status: 'verified' as const };
    const consumed = consumeSlackEvidenceForEnable({
      evidence,
      verification,
      bindingVersion: 3,
      nextVersion: 4,
      retiredAt: null,
      channel: { workspaceId: 'T-1', channelId: 'C-1' },
    });
    expect(consumed.ok).toBe(true);
    if (!consumed.ok) return;
    expect(consumed.providerConfig.verifiedVersion).toBe(4);
  });

  it('refuses stale, unverified or wrong-channel evidence', () => {
    const verification = { ...started(), status: 'verified' as const };
    expect(
      consumeSlackEvidenceForEnable({
        evidence: { ...evidence, verifiedVersion: 2 },
        verification,
        bindingVersion: 3,
        nextVersion: 4,
        retiredAt: null,
        channel: { workspaceId: 'T-1', channelId: 'C-1' },
      }),
    ).toMatchObject({ ok: false, reason: 'stale_verification' });
    expect(
      consumeSlackEvidenceForEnable({
        evidence: { ...evidence, channelId: 'C-2' },
        verification,
        bindingVersion: 3,
        nextVersion: 4,
        retiredAt: null,
        channel: { workspaceId: 'T-1', channelId: 'C-1' },
      }),
    ).toMatchObject({ ok: false, reason: 'stale_verification' });
    expect(
      consumeSlackEvidenceForEnable({
        evidence,
        verification: { ...verification, status: 'awaiting_follow_up' },
        bindingVersion: 3,
        nextVersion: 4,
        retiredAt: null,
        channel: { workspaceId: 'T-1', channelId: 'C-1' },
      }),
    ).toMatchObject({ ok: false, reason: 'verification_required' });
  });
});
