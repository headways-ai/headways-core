import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deserializeArchiveBundle,
  exportOrganizationArchive,
  rearmImportedTrigger,
  serializeArchiveBundle,
  sha256Hex,
  stageAndImportOrganizationArchive,
  TargetImportStore,
  type ExtractionSourceSnapshot,
} from '../../packages/portable-archive/src/index.ts';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const INSTALL_SELF_HOSTED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const INSTALL_MANAGED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeRoundTripSnapshot(): ExtractionSourceSnapshot {
  const blob = Buffer.from('SC-038 portable attachment payload', 'utf8');
  return {
    cutPoint: '2026-12-31T08:00:00.000Z',
    outboxWatermark: 'outbox:900',
    records: [
      { model: 'Organization', id: ORG_ID, slug: 'portable-org', name: 'Portable Org' },
      { model: 'OrgMember', id: 'm-active', organizationId: ORG_ID, userId: 'usr-active', role: 'admin', identityState: 'active' },
      { model: 'OrgMember', id: 'm-stale', organizationId: ORG_ID, userId: 'usr-stale', role: 'member', identityState: 'inactive' },
      { model: 'RevokedGrant', id: 'rg-1', organizationId: ORG_ID, userId: 'usr-revoked', reason: 'offboarded' },
      { model: 'PolicyVersion', id: 'pol-1', organizationId: ORG_ID, version: 5 },
      { model: 'AuthzRelationship', id: 'az-1', organizationId: ORG_ID, subject: 'user:usr-active', relation: 'admin', object: `org:${ORG_ID}` },
      { model: 'WebhookEndpoint', id: 'wh-1', orgId: ORG_ID, url: 'https://example.test/wh', secretEncrypted: 'raw-encrypted-secret' },
      { model: 'ScheduleCursor', id: 'sched-1', organizationId: ORG_ID, armed: true, consumedOccurrenceIds: ['occ-1', 'occ-2'] },
      { model: 'OccurrenceReceipt', id: 'rec-3', organizationId: ORG_ID, triggerId: 'sched-1', occurrenceId: 'occ-3' },
      { model: 'EffectReceipt', id: 'eff-4', organizationId: ORG_ID, triggerId: 'sched-1', occurrenceId: 'occ-4' },
      // Excluded live/billing/execution records that MUST NOT be restored
      { model: 'HostedBillingState', id: 'hb-1', organizationId: ORG_ID, plan: 'enterprise' },
      { model: 'HostedCreditLedger', id: 'hc-1', organizationId: ORG_ID, debitCents: 1200 },
      { model: 'Connection', id: 'conn-1', organizationId: ORG_ID, status: 'active' },
      { model: 'ShareLink', id: 'sl-1', organizationId: ORG_ID, token: 'live-share-secret' },
      { model: 'RunAssignment', id: 'ra-1', organizationId: ORG_ID, executionGeneration: 7 },
      { model: 'QueuedExternalAction', id: 'qea-1', organizationId: ORG_ID, action: 'send_email' },
      { model: 'WebhookDelivery', id: 'wd-queued', orgId: ORG_ID, status: 'PENDING' },
      // Derived views marked rebuild
      { model: 'DerivedKnowledgeGraph', id: 'dkg-1', organizationId: ORG_ID },
      { model: 'DerivedInboxView', id: 'div-1', organizationId: ORG_ID },
    ],
    blobs: [{ digest: sha256Hex(blob), organizationId: ORG_ID, content: blob }],
  };
}

test('SC-038 bidirectional round-trip (self-hosted <-> managed) and downgrade export', () => {
  // 1. Export from self-hosted -> import into managed (without hosted billing/live authority)
  const exportedToManaged = exportOrganizationArchive({
    archiveId: '10000000-0000-4000-8000-000000000001',
    organization: { id: ORG_ID, slug: 'portable-org', name: 'Portable Org' },
    source: { installationId: INSTALL_SELF_HOSTED, mode: 'self_hosted', coreVersion: '1.2.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T08:00:00.000Z',
    snapshot: makeRoundTripSnapshot(),
  });

  const managedBytes = serializeArchiveBundle(exportedToManaged.bundle);
  const managedBundle = deserializeArchiveBundle(managedBytes);
  const managedTarget = new TargetImportStore();

  const importToManaged = stageAndImportOrganizationArchive(managedBundle, managedTarget, {
    expectedOrganizationId: ORG_ID,
    apply: true,
    compatibility: {
      supportedFormatVersions: ['1.0.0'],
      supportedCoreVersions: ['1.2.0'],
      targetCoreVersion: '1.3.0',
      targetSchemaVersion: '2026.12.0',
    },
  });
  assert.equal(importToManaged.ok, true, importToManaged.errors.join('; '));

  // Verify NO hosted debit, live credential/link, run assignment, or queued external action restored
  const managedState = managedTarget.getState();
  assert.equal(managedState.hostedBillingRecords.length, 0);
  assert.equal(managedState.liveConnections.length, 0);
  assert.equal(managedState.liveShareLinks.length, 0);
  assert.equal(managedState.runAssignments.length, 0);
  assert.equal(managedState.queuedExternalActions.length, 0);

  const restoredModels = new Set(managedState.records.map((r) => r.model));
  for (const forbidden of [
    'HostedBillingState',
    'HostedCreditLedger',
    'Connection',
    'ShareLink',
    'RunAssignment',
    'QueuedExternalAction',
  ]) {
    assert.equal(restoredModels.has(forbidden), false, `forbidden model restored: ${forbidden}`);
  }

  // Verify stale/revoked collaborators cannot access restored data
  assert.equal(managedTarget.canUserAccess('usr-active'), true);
  assert.equal(managedTarget.canUserAccess('usr-stale'), false);
  assert.equal(managedTarget.canUserAccess('usr-revoked'), false);
  assert.equal(managedTarget.canUserAccess('usr-never-a-member'), false);

  // Verify imported schedule starts disarmed and explicit re-arm skips consumed/receipted occurrences
  assert.equal(managedState.triggers['sched-1'].armed, false);
  const rearm = rearmImportedTrigger(
    managedTarget,
    'sched-1',
    ['occ-1', 'occ-2', 'occ-3', 'occ-4', 'occ-5'],
    undefined,
    ORG_ID,
  );
  assert.equal(rearm.armed, true);
  assert.deepEqual(rearm.skippedConsumedOccurrences, ['occ-1', 'occ-2', 'occ-3', 'occ-4']);
  assert.deepEqual(rearm.scheduledOccurrences, ['occ-5']);

  // 2. Downgrade export from managed (1.3.0) back to self-hosted (1.2.0)
  const exportedToOss = exportOrganizationArchive({
    archiveId: '10000000-0000-4000-8000-000000000002',
    organization: { id: ORG_ID, slug: 'portable-org', name: 'Portable Org' },
    source: { installationId: INSTALL_MANAGED, mode: 'managed_shared', coreVersion: '1.3.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T09:00:00.000Z',
    snapshot: {
      cutPoint: '2026-12-31T09:00:00.000Z',
      outboxWatermark: 'outbox:950',
      records: managedState.records,
      blobs: Object.values(managedState.blobs).map((b) => ({
        digest: b.digest,
        organizationId: ORG_ID,
        content: Buffer.from(b.contentBase64, 'base64'),
      })),
    },
    commercialState: [
      {
        capabilityId: 'hosted-billing',
        owningModule: '@headways/cloud-billing',
        exportPath: null,
        portableFormatVersion: '1.0.0',
        nonPortableMetadata: ['stripe_customer_id'],
      },
    ],
  });

  const ossTarget = new TargetImportStore(); // No commercial entitlements installed
  const importToOss = stageAndImportOrganizationArchive(exportedToOss.bundle, ossTarget, {
    expectedOrganizationId: ORG_ID,
    apply: true,
    compatibility: {
      supportedFormatVersions: ['1.0.0'],
      supportedCoreVersions: ['1.2.0'],
      targetCoreVersion: '1.2.0',
      targetSchemaVersion: '2026.12.0',
      allowDowngradeFrom: ['1.3.0'],
    },
  });
  assert.equal(importToOss.ok, true, importToOss.errors.join('; '));
  assert.equal(importToOss.dryRunReport?.unavailableCommercialState.length, 1);
  assert.equal(ossTarget.canUserAccess('usr-active'), true);
  assert.equal(ossTarget.canUserAccess('usr-stale'), false);
  assert.equal(ossTarget.canUserAccess('usr-revoked'), false);
  assert.deepEqual(ossTarget.getState().pendingRebuildModels, ['DerivedKnowledgeGraph', 'DerivedInboxView']);
});
