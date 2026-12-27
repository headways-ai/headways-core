import { expect, test } from 'vitest';
import {
  InMemoryBootstrapClaimStore,
  createBootstrapClaim,
  hashBootstrapToken,
  redeemBootstrapClaim,
  revokeBootstrapClaim,
} from './bootstrap';

const installationId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const token = 'bootstrap-token-0123456789abcdef';
const createdAt = '2026-09-24T10:00:00.000Z';
const expiresAt = '2026-09-24T10:15:00.000Z';

function claim() {
  return createBootstrapClaim({
    installationId,
    organizationId,
    token,
    expiresAt,
    authorizedBy: 'operator-1',
    now: createdAt,
  });
}

test('stores only a hash of a bootstrap token and never the raw secret', () => {
  const value = claim();
  expect(value.tokenHash).toBe(hashBootstrapToken(token));
  expect(value.tokenHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(JSON.stringify(value)).not.toContain(token);
  expect(value.status).toBe('pending');
  expect(value.expiresAt).toBe(expiresAt);
});

test('redeems a pending claim once, and retries by the same user are idempotent', () => {
  const value = claim();
  const first = redeemBootstrapClaim({
    claim: value,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
  });
  expect(first.ok).toBe(true);
  if (!first.ok) throw new Error('expected claim');
  expect(first.claim.status).toBe('claimed');
  expect(first.claim.claimedByUserId).toBe('user-1');
  expect(first.claim.claimedAt).toBe('2026-09-24T10:01:00.000Z');
  expect(first.changed).toBe(true);

  const retry = redeemBootstrapClaim({
    claim: first.claim,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:02:00.000Z',
  });
  expect(retry.ok).toBe(true);
  if (!retry.ok) throw new Error('expected retry');
  expect(retry.alreadyClaimed).toBe(true);
  expect(retry.changed).toBe(false);
  expect(retry.claim.claimedAt).toBe(first.claim.claimedAt);
});

test('rejects theft, wrong installation binding, a revoked claim, and a wrong token', () => {
  const redeemed = redeemBootstrapClaim({
    claim: claim(),
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
  });
  if (!redeemed.ok) throw new Error('expected claim');

  const theft = redeemBootstrapClaim({
    claim: redeemed.claim,
    token,
    installationId,
    userId: 'user-2',
    now: '2026-09-24T10:02:00.000Z',
  });
  expect(theft).toMatchObject({ ok: false, reason: 'claimed_by_other_user', changed: false });

  const wrongInstallation = redeemBootstrapClaim({
    claim: claim(),
    token,
    installationId: '33333333-3333-4333-8333-333333333333',
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
  });
  expect(wrongInstallation).toMatchObject({
    ok: false,
    reason: 'installation_mismatch',
    changed: false,
  });

  const wrongToken = redeemBootstrapClaim({
    claim: claim(),
    token: 'wrong-token',
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
  });
  expect(wrongToken).toMatchObject({ ok: false, reason: 'invalid_token', changed: false });

  const revoked = revokeBootstrapClaim(claim());
  expect(revoked.status).toBe('revoked');
  const revokedAttempt = redeemBootstrapClaim({
    claim: revoked,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:01:00.000Z',
  });
  expect(revokedAttempt).toMatchObject({ ok: false, reason: 'revoked', changed: false });
});

test('expires a pending claim at its deadline and never revives a terminal state', () => {
  const expired = redeemBootstrapClaim({
    claim: claim(),
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:15:00.000Z',
  });
  expect(expired).toMatchObject({ ok: false, reason: 'expired', changed: true });
  expect(expired.claim.status).toBe('expired');

  const retry = redeemBootstrapClaim({
    claim: expired.claim,
    token,
    installationId,
    userId: 'user-1',
    now: '2026-09-24T10:16:00.000Z',
  });
  expect(retry).toMatchObject({ ok: false, reason: 'expired', changed: false });
  expect(retry.claim.status).toBe('expired');
});

test('a concurrent claim store lets exactly one user win the single-use token', async () => {
  const store = new InMemoryBootstrapClaimStore();
  const value = claim();
  store.add(value);
  const results = await Promise.all([
    store.redeem({
      claimId: value.id,
      token,
      installationId,
      userId: 'user-1',
      now: '2026-09-24T10:01:00.000Z',
    }),
    store.redeem({
      claimId: value.id,
      token,
      installationId,
      userId: 'user-2',
      now: '2026-09-24T10:01:00.000Z',
    }),
  ]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(results.filter((result) => !result.ok)).toEqual([
    expect.objectContaining({ reason: 'claimed_by_other_user' }),
  ]);
  expect(store.get(value.id)?.status).toBe('claimed');
});
