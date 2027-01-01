import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportOrganizationArchive,
  stageAndImportOrganizationArchive,
  TargetImportStore,
  verifyOrganizationArchive,
  type PortableArchiveBundle,
} from '../../packages/portable-archive/src/index.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const INSTALL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function buildValidBundle(): PortableArchiveBundle {
  return exportOrganizationArchive({
    archiveId: '30000000-0000-4000-8000-000000000001',
    organization: { id: ORG_A, slug: 'org-a', name: 'Org A' },
    source: { installationId: INSTALL_ID, mode: 'self_hosted', coreVersion: '1.0.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T10:00:00.000Z',
    snapshot: {
      cutPoint: '2026-12-31T10:00:00.000Z',
      outboxWatermark: 'outbox:10',
      records: [
        { model: 'Organization', id: ORG_A, slug: 'org-a', name: 'Org A' },
        { model: 'OrgMember', id: 'm1', organizationId: ORG_A, userId: 'u1', role: 'owner' },
      ],
      blobs: [],
    },
  }).bundle;
}

test('rejects mismatched target organization ID without mutating target', () => {
  const bundle = buildValidBundle();
  const target = new TargetImportStore();
  const result = stageAndImportOrganizationArchive(bundle, target, {
    expectedOrganizationId: ORG_B,
    apply: true,
  });
  assert.equal(result.ok, false);
  assert.equal(result.mode, 'rejected');
  assert.ok(result.errors.some((e) => e.includes('organization mismatch')));
  assert.equal(target.getState().records.length, 0);
});

test('rejects archive containing injected cross-org record atomically', () => {
  const valid = buildValidBundle();
  const tampered: PortableArchiveBundle = {
    ...valid,
    recordSets: {
      ...valid.recordSets,
      'records/memberships.jsonl': [
        ...(valid.recordSets['records/memberships.jsonl'] ?? []),
        { model: 'OrgMember', id: 'm-foreign', organizationId: ORG_B, userId: 'u-evil', role: 'owner' },
      ],
    },
  };

  const target = new TargetImportStore();
  const result = stageAndImportOrganizationArchive(tampered, target, {
    expectedOrganizationId: ORG_A,
    apply: true,
  });
  assert.equal(result.ok, false);
  assert.equal(result.mode, 'rejected');
  assert.ok(result.errors.some((e) => e.includes('cross-org record rejected')));
  assert.equal(target.getState().records.length, 0);
});

test('rejects tampered checksumsDigest and raw secrets in archive', () => {
  const valid = buildValidBundle();
  const tamperedChecksum: PortableArchiveBundle = {
    ...valid,
    manifest: {
      ...valid.manifest,
      checksumsDigest: `sha256:${'0'.repeat(64)}`,
    },
  };
  const checksumCheck = verifyOrganizationArchive(tamperedChecksum);
  assert.equal(checksumCheck.ok, false);
  assert.ok(checksumCheck.errors.some((e) => e.includes('checksumsDigest mismatch')));

  const withRawSecret: PortableArchiveBundle = {
    ...valid,
    recordSets: {
      ...valid.recordSets,
      'records/configuration.jsonl': [
        { model: 'PolicyVersion', id: 'p1', organizationId: ORG_A, apiKey: 'sk_live_1234567890abcdefghij' },
      ],
    },
  };
  const secretCheck = verifyOrganizationArchive(withRawSecret);
  assert.equal(secretCheck.ok, false);
  assert.ok(secretCheck.errors.some((e) => e.includes('forbidden secret field')));
});

test('rejects archive containing excluded live-authority or hosted-billing record', () => {
  const valid = buildValidBundle();
  const withBilling: PortableArchiveBundle = {
    ...valid,
    recordSets: {
      ...valid.recordSets,
      'records/configuration.jsonl': [
        { model: 'HostedCreditLedger', id: 'hc-evil', organizationId: ORG_A, debitCents: 9999 },
      ],
    },
  };
  const target = new TargetImportStore();
  const result = stageAndImportOrganizationArchive(withBilling, target, { apply: true });
  assert.equal(result.ok, false);
  assert.equal(result.mode, 'rejected');
  assert.ok(result.errors.some((e) => e.includes('excluded live-authority or billing model forbidden')));
  assert.equal(target.getState().records.length, 0);
});
