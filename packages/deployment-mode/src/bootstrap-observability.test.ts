import { expect, test } from 'vitest';
import {
  createBootstrapClaim,
  redeemBootstrapClaim,
  revokeBootstrapClaim,
  type BootstrapClaimObserver,
  type BootstrapClaimSignal,
} from './bootstrap';

const installationId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const token = 'bootstrap-token-0123456789abcdef';
const now = '2026-09-24T10:00:00.000Z';
const expiresAt = '2026-09-24T10:15:00.000Z';

function create(observer?: BootstrapClaimObserver) {
  return createBootstrapClaim({
    installationId,
    organizationId,
    token,
    expiresAt,
    authorizedBy: 'operator-1',
    now,
    observer,
  });
}

function signals() {
  const events: BootstrapClaimSignal[] = [];
  const observer: BootstrapClaimObserver = (event) => events.push(event);
  return { events, observer };
}

test('emits audit, structured log, and metric signals for creation and successful claims without alerts', () => {
  const { events, observer } = signals();
  const claim = create(observer);
  expect(events.map((event) => `${event.kind}:${event.event}`)).toEqual([
    'audit:bootstrap.claim.created',
    'log:bootstrap.claim.created',
    'metric:bootstrap.claim.created',
  ]);
  expect(events.every((event) => event.redacted && event.outcome === 'success')).toBe(true);
  expect(events.find((event) => event.kind === 'log')).toMatchObject({ level: 'info' });
  expect(events.find((event) => event.kind === 'metric')).toMatchObject({
    metricName: 'bootstrap_claim_transitions_total',
    metricValue: 1,
  });
  expect(events.filter((event) => event.kind === 'alert')).toHaveLength(0);

  const claimed = redeemBootstrapClaim({
    claim,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
    observer,
  });
  if (!claimed.ok) throw new Error('expected claim');
  expect(events.slice(-3).map((event) => `${event.kind}:${event.event}`)).toEqual([
    'audit:bootstrap.claim.claimed',
    'log:bootstrap.claim.claimed',
    'metric:bootstrap.claim.claimed',
  ]);
  expect(events.filter((event) => event.kind === 'alert')).toHaveLength(0);

  const retry = redeemBootstrapClaim({
    claim: claimed.claim,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:02:00.000Z',
    observer,
  });
  expect(retry.ok).toBe(true);
  expect(events.slice(-3).every((event) => event.event === 'bootstrap.claim.retry')).toBe(true);
});

test('emits a redacted failure alert for theft, bad tokens, and expiry without leaking the raw claim', () => {
  const { events, observer } = signals();
  const claim = create();
  const badToken = redeemBootstrapClaim({
    claim,
    token: 'not-the-token',
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
    observer,
  });
  expect(badToken.ok).toBe(false);
  const invalidEvents = events.slice(-4);
  expect(invalidEvents.map((event) => `${event.kind}:${event.event}`)).toEqual([
    'audit:bootstrap.claim.rejected',
    'log:bootstrap.claim.rejected',
    'metric:bootstrap.claim.rejected',
    'alert:bootstrap.claim.rejected',
  ]);
  expect(invalidEvents.every((event) => event.reason === 'invalid_token')).toBe(true);
  expect(invalidEvents.find((event) => event.kind === 'alert')).toMatchObject({
    alertName: 'bootstrap_claim_failure',
    level: 'warn',
  });

  const claimed = redeemBootstrapClaim({
    claim,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
  });
  if (!claimed.ok) throw new Error('expected claim');
  redeemBootstrapClaim({
    claim: claimed.claim,
    token,
    installationId,
    userId: 'user-2',
    now: '2026-09-24T10:02:00.000Z',
    observer,
  });
  expect(events.at(-1)).toMatchObject({
    kind: 'alert',
    reason: 'claimed_by_other_user',
  });

  const expired = redeemBootstrapClaim({
    claim: create(),
    token,
    installationId,
    userId: 'user-1',
    now: expiresAt,
    observer,
  });
  expect(expired.ok).toBe(false);
  expect(events.at(-1)).toMatchObject({
    kind: 'alert',
    event: 'bootstrap.claim.expired',
    reason: 'expired',
  });

  const serialized = JSON.stringify(events);
  expect(serialized).not.toContain(token);
  expect(serialized).not.toContain('not-the-token');
  expect(serialized).not.toContain(claim.tokenHash);
  expect(events.every((event) => event.redacted)).toBe(true);
});

test('emits revocation as an audited lifecycle state transition', () => {
  const { events, observer } = signals();
  const revoked = revokeBootstrapClaim(create(), { now, observer });
  expect(revoked.status).toBe('revoked');
  expect(events.every((event) => event.event === 'bootstrap.claim.revoked')).toBe(true);
  expect(events.map((event) => event.kind)).toEqual(['audit', 'log', 'metric']);
  expect(events.every((event) => event.outcome === 'success' && event.redacted)).toBe(true);
});

test('uses a fixed event taxonomy and complete redacted signal fields', () => {
  const { events, observer } = signals();
  const claim = create(observer);
  redeemBootstrapClaim({
    claim,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
    observer,
  });
  const allowedEvents = new Set([
    'bootstrap.claim.created',
    'bootstrap.claim.claimed',
    'bootstrap.claim.retry',
    'bootstrap.claim.expired',
    'bootstrap.claim.revoked',
    'bootstrap.claim.rejected',
  ]);
  for (const event of events) {
    expect(allowedEvents.has(event.event), event.event).toBe(true);
    expect(event.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(event.claimId).toBe(claim.id);
    expect(event.installationId).toBe(installationId);
    expect(event.organizationId).toBe(organizationId);
    expect(event.redacted).toBe(true);
    if (event.kind === 'log') expect(['info', 'warn']).toContain(event.level);
    if (event.kind === 'metric') {
      expect(event.metricName).toBeTruthy();
      expect(event.metricValue).toBe(1);
      expect(event.labels).toBeDefined();
      expect(JSON.stringify(event.labels)).not.toContain(installationId);
    }
    if (event.kind === 'alert') expect(event.alertName).toBeTruthy();
  }
});
