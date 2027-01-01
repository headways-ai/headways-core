import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARCHIVE_AUDIT_EVENT_TYPES,
  ArchiveObservabilityRecorder,
  exportOrganizationArchive,
  redactSensitiveData,
  stageAndImportOrganizationArchive,
  TargetImportStore,
} from './index.ts';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const INSTALL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ARCHIVE_ID = '88888888-8888-4888-8888-888888888888';

test('redactSensitiveData scrubs secret keys, tokens, content bodies, and raw secret patterns', () => {
  const raw = {
    organizationId: ORG_ID,
    password: 'super-secret-password',
    accessToken: 'tok_123456',
    nested: {
      secretEncrypted: 'ciphertext',
      content: 'private document body',
      note: 'contains sk_live_1234567890abcdef token',
    },
    safeField: 'visible',
  };

  const redacted = redactSensitiveData(raw) as Record<string, unknown>;
  assert.equal(redacted.organizationId, ORG_ID);
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.accessToken, '[REDACTED]');
  assert.equal(redacted.safeField, 'visible');
  const nested = redacted.nested as Record<string, unknown>;
  assert.equal(nested.secretEncrypted, '[REDACTED]');
  assert.equal(nested.content, '[REDACTED]');
  assert.equal(nested.note, '[REDACTED]');
});

test('export, verify, and rollback import emit taxonomy-valid audit events, logs, metrics, and alerts', () => {
  const obs = new ArchiveObservabilityRecorder(() => '2026-12-31T12:00:00.000Z');
  const allowed = new Set<string>(ARCHIVE_AUDIT_EVENT_TYPES);

  const { bundle } = exportOrganizationArchive({
    archiveId: ARCHIVE_ID,
    organization: { id: ORG_ID, slug: 'obs-org', name: 'Obs Org' },
    source: { installationId: INSTALL_ID, mode: 'self_hosted', coreVersion: '1.0.0', schemaVersion: '2026.12.0' },
    createdAt: '2026-12-31T12:00:00.000Z',
    observability: obs,
    snapshot: {
      cutPoint: '2026-12-31T12:00:00.000Z',
      outboxWatermark: 'outbox:1',
      records: [
        { model: 'Organization', id: ORG_ID, slug: 'obs-org', name: 'Obs Org' },
        { model: 'WebhookEndpoint', id: 'w1', orgId: ORG_ID, secretEncrypted: 'do-not-log-me' },
      ],
      blobs: [],
    },
  });

  const target = new TargetImportStore();
  const rollbackResult = stageAndImportOrganizationArchive(bundle, target, {
    apply: true,
    failAfterStageForTesting: true,
    observability: obs,
  });
  assert.equal(rollbackResult.mode, 'rolled_back');

  const events = obs.getAuditEvents();
  assert.ok(events.length >= 6);
  for (const event of events) {
    assert.ok(allowed.has(event.type), `unexpected event type: ${event.type}`);
  }
  assert.ok(events.some((e) => e.type === 'archive.export.completed'));
  assert.ok(events.some((e) => e.type === 'archive.import.rolled_back'));
  assert.ok(obs.getAlerts().some((a) => a.code === 'ARCHIVE_IMPORT_ROLLED_BACK'));
  assert.ok(obs.getMetrics().some((m) => m.name === 'archive.import.rollback_total'));
  assert.ok(obs.getLogs().length >= 2);
});
