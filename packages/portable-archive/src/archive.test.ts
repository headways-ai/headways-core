import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARCHIVE_API_VERSION,
  deserializeArchiveBundle,
  exportOrganizationArchive,
  serializeArchiveBundle,
  sha256Hex,
  stageAndImportOrganizationArchive,
  TargetImportStore,
  validateManifest,
  verifyOrganizationArchive,
  type ExtractionSourceSnapshot,
} from './index.ts';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const INSTALL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ARCHIVE_ID = '99999999-9999-4999-8999-999999999999';
const SIGNING_KEY = 'test-archive-signing-key-2026';

function sampleSnapshot(): ExtractionSourceSnapshot {
  const blob = Buffer.from('portable knowledge document bytes', 'utf8');
  return {
    cutPoint: '2026-12-31T10:00:00.000Z',
    outboxWatermark: 'outbox:100',
    records: [
      { model: 'Organization', id: ORG_ID, slug: 'acme-corp', name: 'Acme Corp' },
      { model: 'OrgMember', id: 'm1', organizationId: ORG_ID, userId: 'u1', role: 'owner' },
      { model: 'PolicyVersion', id: 'pv1', organizationId: ORG_ID, version: 2 },
      { model: 'WebhookEndpoint', id: 'wh1', orgId: ORG_ID, url: 'https://hooks.example.test', secretEncrypted: 'opaque-secret' },
      { model: 'SourceDocument', id: 'doc1', organizationId: ORG_ID, title: 'Runbook' },
      { model: 'AuthzRelationship', id: 'rel1', organizationId: ORG_ID, subject: 'user:u1', relation: 'owner', object: `org:${ORG_ID}` },
    ],
    blobs: [{ digest: sha256Hex(blob), organizationId: ORG_ID, content: blob }],
  };
}

test('deterministic export produces byte-identical serialized archives and schema-valid manifest', () => {
  const first = exportOrganizationArchive({
    archiveId: ARCHIVE_ID,
    organization: { id: ORG_ID, slug: 'acme-corp', name: 'Acme Corp' },
    source: { installationId: INSTALL_ID, mode: 'self_hosted', coreVersion: '1.2.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T10:00:00.000Z',
    snapshot: sampleSnapshot(),
    signingKey: SIGNING_KEY,
    signingKeyId: 'k1',
  });

  const second = exportOrganizationArchive({
    archiveId: ARCHIVE_ID,
    organization: { id: ORG_ID, slug: 'acme-corp', name: 'Acme Corp' },
    source: { installationId: INSTALL_ID, mode: 'self_hosted', coreVersion: '1.2.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T10:00:00.000Z',
    snapshot: sampleSnapshot(),
    signingKey: SIGNING_KEY,
    signingKeyId: 'k1',
  });

  assert.equal(first.bundle.manifest.apiVersion, ARCHIVE_API_VERSION);
  assert.equal(validateManifest(first.bundle.manifest).ok, true);
  assert.deepEqual(first.bundle.manifest, second.bundle.manifest);
  assert.equal(
    serializeArchiveBundle(first.bundle).equals(serializeArchiveBundle(second.bundle)),
    true,
  );

  const roundTripped = deserializeArchiveBundle(serializeArchiveBundle(first.bundle));
  const verified = verifyOrganizationArchive(roundTripped, {
    expectedOrganizationId: ORG_ID,
    signingKey: SIGNING_KEY,
    requireSignature: true,
    compatibility: {
      supportedFormatVersions: ['1.0.0'],
      supportedCoreVersions: ['1.2.0'],
      targetCoreVersion: '1.2.0',
      targetSchemaVersion: '2026.12.0',
    },
  });
  assert.equal(verified.ok, true, verified.errors.join('; '));
});

test('verify rejects incompatible format/version, unpermitted downgrade, invalid signature, and exceeded capacity', () => {
  const { bundle } = exportOrganizationArchive({
    archiveId: ARCHIVE_ID,
    organization: { id: ORG_ID, slug: 'acme-corp', name: 'Acme Corp' },
    source: { installationId: INSTALL_ID, mode: 'managed_shared', coreVersion: '2.0.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T10:00:00.000Z',
    snapshot: sampleSnapshot(),
    signingKey: SIGNING_KEY,
  });

  const badSig = verifyOrganizationArchive(bundle, {
    signingKey: 'wrong-key',
    requireSignature: true,
  });
  assert.equal(badSig.ok, false);
  assert.ok(badSig.errors.some((e) => e.includes('signature')));

  const badDowngrade = verifyOrganizationArchive(bundle, {
    compatibility: {
      supportedFormatVersions: ['1.0.0'],
      supportedCoreVersions: ['1.5.0'],
      targetCoreVersion: '1.5.0',
      targetSchemaVersion: '2026.09.0',
      allowDowngradeFrom: [],
    },
  });
  assert.equal(badDowngrade.ok, false);
  assert.ok(badDowngrade.errors.some((e) => e.includes('downgrade')));

  const overCapacity = verifyOrganizationArchive(bundle, { maxBytes: 4 });
  assert.equal(overCapacity.ok, false);
  assert.ok(overCapacity.errors.some((e) => e.includes('capacity')));
});

test('staged import defaults to dry-run and rolls back atomically on failure', () => {
  const { bundle } = exportOrganizationArchive({
    archiveId: ARCHIVE_ID,
    organization: { id: ORG_ID, slug: 'acme-corp', name: 'Acme Corp' },
    source: { installationId: INSTALL_ID, mode: 'self_hosted', coreVersion: '1.2.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T10:00:00.000Z',
    snapshot: sampleSnapshot(),
    commercialState: [
      {
        capabilityId: 'managed-analytics',
        owningModule: '@headways/cloud-analytics',
        exportPath: null,
        portableFormatVersion: '1.0.0',
        nonPortableMetadata: ['billing_metrics'],
      },
    ],
  });

  const target = new TargetImportStore();

  // Dry-run does not mutate target
  const dryRun = stageAndImportOrganizationArchive(bundle, target);
  assert.equal(dryRun.ok, true);
  assert.equal(dryRun.mode, 'dry_run');
  assert.equal(target.getState().records.length, 0);
  assert.equal(dryRun.dryRunReport?.unavailableCommercialState.length, 1);
  assert.equal(dryRun.dryRunReport?.unresolvedSecretReferences.length, 1);

  // Inject failure after staging -> rollback preserves previous state and releases lock
  const rolledBack = stageAndImportOrganizationArchive(bundle, target, {
    apply: true,
    failAfterStageForTesting: true,
  });
  assert.equal(rolledBack.ok, false);
  assert.equal(rolledBack.mode, 'rolled_back');
  assert.equal(target.getState().records.length, 0);
  assert.equal(target.isLocked(ORG_ID), false);

  // Subsequent apply succeeds
  const applied = stageAndImportOrganizationArchive(bundle, target, { apply: true });
  assert.equal(applied.ok, true);
  assert.equal(applied.mode, 'applied');
  assert.equal(target.getState().records.length, 6);
});
