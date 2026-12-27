import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  createBootstrapClaim,
  redeemBootstrapClaim,
  type BootstrapClaim,
} from '../../packages/deployment-mode/src/bootstrap.js';
import { parseInstallationManifest } from '../../packages/deployment-mode/src/manifest.js';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const example = parse(
  readFileSync(resolve(repoRoot, 'deploy/examples/gcp/installation.example.yaml'), 'utf8'),
) as Record<string, any>;

function manifestFor(mode: 'self_hosted' | 'managed_dedicated' | 'managed_shared') {
  const value = structuredClone(example);
  value.spec.mode = mode;
  if (mode === 'managed_shared') {
    delete value.spec.organization;
    value.spec.controlPlane = {
      contractVersion: '1.0.0',
      workloadIdentity:
        'principal://iam.googleapis.com/projects/1/locations/global/workloadIdentityPools/p/subject/s',
      managementAudience: 'https://control.example.com',
    };
  } else {
    value.spec.controlPlane = null;
  }
  return value;
}

function claim(): BootstrapClaim {
  return createBootstrapClaim({
    id: 'claim-1',
    installationId: 'installation-1',
    organizationId: 'organization-1',
    token: 'raw-secret-token',
    expiresAt: '2026-12-26T01:00:00.000Z',
    authorizedBy: 'operator',
    now: '2026-12-26T00:00:00.000Z',
  });
}

describe('bootstrap mode acceptance', () => {
  it('accepts local, dedicated, and shared installation mode manifests', () => {
    expect(parseInstallationManifest(manifestFor('self_hosted')).spec.mode).toBe('self_hosted');
    expect(parseInstallationManifest(manifestFor('managed_dedicated')).spec.mode).toBe(
      'managed_dedicated',
    );
    expect(parseInstallationManifest(manifestFor('managed_shared')).spec.mode).toBe(
      'managed_shared',
    );
  });

  it('enforces single-use claim redemption, replay, expiry, and owner binding', () => {
    const claimValue = claim();
    expect(
      redeemBootstrapClaim({
        claim: claimValue,
        token: 'wrong-token',
        installationId: 'installation-1',
        userId: 'user-1',
        now: '2026-12-26T00:00:01.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'invalid_token' });

    const redeemed = redeemBootstrapClaim({
      claim: claimValue,
      token: 'raw-secret-token',
      installationId: 'installation-1',
      userId: 'user-1',
      now: '2026-12-26T00:00:01.000Z',
    });
    expect(redeemed).toMatchObject({ ok: true, changed: true, alreadyClaimed: false });
    expect(
      redeemBootstrapClaim({
        claim: redeemed.claim,
        token: 'raw-secret-token',
        installationId: 'installation-1',
        userId: 'user-1',
        now: '2026-12-26T00:00:02.000Z',
      }),
    ).toMatchObject({ ok: true, changed: false, alreadyClaimed: true });
    expect(
      redeemBootstrapClaim({
        claim: redeemed.claim,
        token: 'raw-secret-token',
        installationId: 'installation-1',
        userId: 'user-2',
        now: '2026-12-26T00:00:02.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'claimed_by_other_user' });

    const second = claim();
    expect(
      redeemBootstrapClaim({
        claim: second,
        token: 'raw-secret-token',
        installationId: 'installation-1',
        userId: 'user-1',
        now: '2026-12-26T01:00:01.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'expired', changed: true });
  });
});
