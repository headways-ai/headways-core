import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyModelOwnership,
  ORG_OWNERSHIP_INVENTORY,
  reconcileOwnershipCoverage,
} from '../../db/src/org-ownership.ts';
import {
  createInMemoryWriteFreezeController,
  extractSelectedOrganization,
  runSelectedOrganizationPreflight,
  sha256Hex,
  type ExtractionSourceSnapshot,
} from './index.ts';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

function makeSnapshot(overrides: Partial<ExtractionSourceSnapshot> = {}): ExtractionSourceSnapshot {
  const blobContent = Buffer.from('hello world org A document', 'utf8');
  const otherBlob = Buffer.from('secret org B document', 'utf8');
  return {
    cutPoint: '2026-12-31T00:00:00.000Z',
    outboxWatermark: 'outbox:42',
    records: [
      { model: 'Organization', id: ORG_A, slug: 'acme', name: 'Acme' },
      { model: 'Organization', id: ORG_B, slug: 'other', name: 'Other' },
      { model: 'OrgMember', id: 'mem-a1', organizationId: ORG_A, userId: 'usr-1', role: 'owner' },
      { model: 'OrgMember', id: 'mem-b1', organizationId: ORG_B, userId: 'usr-2', role: 'owner' },
      { model: 'PolicyVersion', id: 'pol-1', organizationId: ORG_A, version: 3 },
      { model: 'WebhookEndpoint', id: 'wh-1', orgId: ORG_A, url: 'https://example.test/hook', secretEncrypted: 'enc-value' },
      { model: 'WebhookDelivery', id: 'wd-pending', orgId: ORG_A, status: 'PENDING' },
      { model: 'WebhookDelivery', id: 'wd-done', orgId: ORG_A, status: 'DELIVERED' },
      { model: 'HostedBillingState', id: 'bill-1', organizationId: ORG_A, plan: 'pro' },
      { model: 'HostedCreditLedger', id: 'cred-1', organizationId: ORG_A, balanceCents: 5000 },
      { model: 'Connection', id: 'conn-1', organizationId: ORG_A, status: 'active' },
      { model: 'ShareLink', id: 'sl-1', organizationId: ORG_A, token: 'live-share-token' },
      { model: 'RunAssignment', id: 'ra-1', organizationId: ORG_A, runnerId: 'run-1' },
      { model: 'QueuedExternalAction', id: 'qea-1', organizationId: ORG_A, status: 'queued' },
      { model: 'DerivedKnowledgeGraph', id: 'dkg-1', organizationId: ORG_A },
      { model: 'DerivedInboxView', id: 'div-1', organizationId: ORG_A },
      { model: 'ScheduleCursor', id: 'sched-1', organizationId: ORG_A, armed: true, consumedOccurrenceIds: ['occ-1'] },
    ],
    blobs: [
      { digest: sha256Hex(blobContent), organizationId: ORG_A, content: blobContent },
      { digest: sha256Hex(otherBlob), organizationId: ORG_B, content: otherBlob },
    ],
    ...overrides,
  };
}

test('ownership inventory classifies every model with explicit portable/excluded/rebuild disposition', () => {
  assert.ok(ORG_OWNERSHIP_INVENTORY.length >= 30);
  assert.equal(classifyModelOwnership('Organization'), 'portable');
  assert.equal(classifyModelOwnership('HostedBillingState'), 'excluded');
  assert.equal(classifyModelOwnership('HostedCreditLedger'), 'excluded');
  assert.equal(classifyModelOwnership('Connection'), 'excluded');
  assert.equal(classifyModelOwnership('ShareLink'), 'excluded');
  assert.equal(classifyModelOwnership('RunAssignment'), 'excluded');
  assert.equal(classifyModelOwnership('QueuedExternalAction'), 'excluded');
  assert.equal(classifyModelOwnership('DerivedKnowledgeGraph'), 'rebuild');
  assert.equal(classifyModelOwnership('DerivedInboxView'), 'rebuild');
  assert.equal(classifyModelOwnership('NonExistentModel'), 'unknown');

  const coverage = reconcileOwnershipCoverage(['Organization', 'HostedBillingState', 'DerivedInboxView', 'MysteryModel']);
  assert.deepEqual(coverage.portable, ['Organization']);
  assert.deepEqual(coverage.excluded, ['HostedBillingState']);
  assert.deepEqual(coverage.rebuild, ['DerivedInboxView']);
  assert.deepEqual(coverage.unknown, ['MysteryModel']);
});

test('preflight passes for clean single-org snapshot and fails on unknown/ambiguous/cross-org/shared secrets', () => {
  const clean = runSelectedOrganizationPreflight({
    organizationId: ORG_A,
    snapshot: makeSnapshot(),
    backupConfirmed: true,
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.errors.length, 0);

  const withCrossOrg = runSelectedOrganizationPreflight({
    organizationId: ORG_A,
    snapshot: makeSnapshot({
      crossOrgRelationships: [
        {
          sourceModel: 'Card',
          sourceId: 'c1',
          sourceOrganizationId: ORG_A,
          targetModel: 'Thread',
          targetId: 't1',
          targetOrganizationId: ORG_B,
        },
      ],
    }),
  });
  assert.equal(withCrossOrg.ok, false);
  assert.ok(withCrossOrg.errors.some((e) => e.includes('cross-org relationship')));

  const withSharedSecret = runSelectedOrganizationPreflight({
    organizationId: ORG_A,
    snapshot: makeSnapshot({
      sharedSecrets: [{ referenceId: 'shared:slack', organizationIds: [ORG_A, ORG_B] }],
    }),
  });
  assert.equal(withSharedSecret.ok, false);
  assert.ok(withSharedSecret.errors.some((e) => e.includes('shared secret')));

  const withAmbiguous = runSelectedOrganizationPreflight({
    organizationId: ORG_A,
    snapshot: makeSnapshot({ ambiguousModels: ['PolicyVersion'] }),
  });
  assert.equal(withAmbiguous.ok, false);
  assert.ok(withAmbiguous.errors.some((e) => e.includes('ambiguous model ownership')));

  const withUnknown = runSelectedOrganizationPreflight({
    organizationId: ORG_A,
    snapshot: makeSnapshot({
      records: [{ model: 'UnknownTenantTable', id: 'u1', organizationId: ORG_A }],
    }),
  });
  assert.equal(withUnknown.ok, false);
  assert.ok(withUnknown.errors.some((e) => e.includes('unknown model ownership')));
});

test('extractSelectedOrganization enforces bounded org-scoped freeze, keeps unrelated org available, strips secrets, and verifies blobs', () => {
  const freezeController = createInMemoryWriteFreezeController();
  const seenDuringFreeze: { orgAFrozen?: boolean; orgBFrozen?: boolean } = {};

  const wrappedController = {
    freeze(orgId: string) {
      const state = freezeController.freeze(orgId);
      seenDuringFreeze.orgAFrozen = freezeController.isFrozen(ORG_A);
      seenDuringFreeze.orgBFrozen = freezeController.isFrozen(ORG_B);
      return state;
    },
    unfreeze(orgId: string) {
      freezeController.unfreeze(orgId);
    },
    isFrozen(orgId: string) {
      return freezeController.isFrozen(orgId);
    },
  };

  const result = extractSelectedOrganization({
    organizationId: ORG_A,
    snapshot: makeSnapshot(),
    freezeController: wrappedController,
  });

  // Freeze was scoped strictly to ORG_A; ORG_B stayed available; ORG_A unfroze afterward.
  assert.equal(seenDuringFreeze.orgAFrozen, true);
  assert.equal(seenDuringFreeze.orgBFrozen, false);
  assert.equal(freezeController.isFrozen(ORG_A), false);

  assert.equal(result.cutPoint, '2026-12-31T00:00:00.000Z');
  assert.equal(result.outboxWatermark, 'outbox:42');

  // Verify org B records and blobs were excluded
  const allIncluded = Object.values(result.includedByCategory).flat();
  assert.ok(allIncluded.every((r) => r.id !== 'mem-b1'));
  assert.equal(result.blobReadEvidence.length, 1);
  assert.equal(result.blobReadEvidence[0].verified, true);
  assert.equal(Object.keys(result.blobs).length, 1);

  // Verify webhook secret was stripped into a secret reference
  const wh = result.includedByCategory.configuration.find((r) => r.id === 'wh-1');
  assert.ok(wh);
  assert.equal('secretEncrypted' in wh, false);
  assert.ok(result.secretReferences.some((ref) => ref.referenceId === 'webhookendpoint:wh-1:secretEncrypted'));

  // Verify pending webhook delivery, billing, credits, connections, share links, run assignments, queued actions excluded
  const excludedIds = new Set(result.excluded.map((e) => e.id));
  for (const id of ['wd-pending', 'bill-1', 'cred-1', 'conn-1', 'sl-1', 'ra-1', 'qea-1']) {
    assert.ok(excludedIds.has(id), `expected ${id} to be excluded`);
  }

  // Verify derived views marked rebuild
  assert.deepEqual(result.rebuildModels, ['DerivedInboxView', 'DerivedKnowledgeGraph']);

  // Verify schedules exported disarmed
  const sched = result.includedByCategory['runtime-history'].find((r) => r.id === 'sched-1');
  assert.ok(sched);
  assert.equal(sched.armed, false);
});

test('extractSelectedOrganization aborts atomically on corrupt blob digest and releases freeze', () => {
  const freezeController = createInMemoryWriteFreezeController();
  const corruptContent = Buffer.from('tampered bytes', 'utf8');
  assert.throws(
    () =>
      extractSelectedOrganization({
        organizationId: ORG_A,
        freezeController,
        snapshot: makeSnapshot({
          blobs: [
            {
              digest: 'a'.repeat(64),
              organizationId: ORG_A,
              content: corruptContent,
            },
          ],
        }),
      }),
    /blob integrity check failed/,
  );
  assert.equal(freezeController.isFrozen(ORG_A), false);
});
