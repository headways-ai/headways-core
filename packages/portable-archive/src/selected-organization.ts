import {
  getOwnershipEntry,
  reconcileOwnershipCoverage,
  type ArchiveRecordSetCategory,
  type OwnershipCoverageReport,
} from '../../db/src/org-ownership.ts';
import { sha256Hex, type ArchiveRecord, type SecretReference } from './manifest.ts';
import type { ArchiveObservabilityRecorder } from './observability.ts';

export type SourceBlobRecord = {
  readonly digest: string;
  readonly organizationId: string;
  readonly content: Uint8Array;
};

export type CrossOrgRelationship = {
  readonly sourceModel: string;
  readonly sourceId: string;
  readonly sourceOrganizationId: string;
  readonly targetModel: string;
  readonly targetId: string;
  readonly targetOrganizationId: string;
};

export type SharedSecretReference = {
  readonly referenceId: string;
  readonly organizationIds: readonly string[];
};

export type ExtractionSourceSnapshot = {
  readonly cutPoint: string;
  readonly outboxWatermark: string;
  readonly records: readonly ArchiveRecord[];
  readonly blobs: readonly SourceBlobRecord[];
  readonly crossOrgRelationships?: readonly CrossOrgRelationship[];
  readonly sharedSecrets?: readonly SharedSecretReference[];
  readonly ambiguousModels?: readonly string[];
  readonly platformDispositions?: Readonly<Record<string, 'exclude' | 'transform-to-org' | 'move-to-control-plane'>>;
};

export type OrgWriteFreezeController = {
  freeze(organizationId: string): { cutPoint: string; outboxWatermark: string };
  unfreeze(organizationId: string): void;
  isFrozen(organizationId: string): boolean;
};

export function createInMemoryWriteFreezeController(
  now: () => string = () => new Date().toISOString(),
  watermarkFn: () => string = () => 'outbox:0',
): OrgWriteFreezeController {
  const frozen = new Set<string>();
  return {
    freeze(organizationId: string) {
      frozen.add(organizationId);
      return { cutPoint: now(), outboxWatermark: watermarkFn() };
    },
    unfreeze(organizationId: string) {
      frozen.delete(organizationId);
    },
    isFrozen(organizationId: string) {
      return frozen.has(organizationId);
    },
  };
}

export type SelectedOrganizationPreflightInput = {
  readonly organizationId: string;
  readonly snapshot: ExtractionSourceSnapshot;
  readonly backupConfirmed?: boolean;
};

export type SelectedOrganizationPreflightResult = {
  readonly ok: boolean;
  readonly organizationId: string;
  readonly coverage: OwnershipCoverageReport;
  readonly errors: readonly string[];
};

export type BlobReadEvidence = {
  readonly digest: string;
  readonly bytes: number;
  readonly verified: boolean;
};

export type ExcludedRecordSummary = {
  readonly model: string;
  readonly id: string;
  readonly reason: string;
};

export type SelectedOrganizationExtractionResult = {
  readonly organizationId: string;
  readonly cutPoint: string;
  readonly outboxWatermark: string;
  readonly coverage: OwnershipCoverageReport;
  readonly includedByCategory: Record<ArchiveRecordSetCategory, ArchiveRecord[]>;
  readonly excluded: ExcludedRecordSummary[];
  readonly rebuildModels: string[];
  readonly secretReferences: SecretReference[];
  readonly blobReadEvidence: BlobReadEvidence[];
  readonly blobs: Record<string, { digest: string; bytes: number; contentBase64: string }>;
};

const EMPTY_CATEGORIES = (): Record<ArchiveRecordSetCategory, ArchiveRecord[]> => ({
  identities: [],
  memberships: [],
  content: [],
  configuration: [],
  'runtime-history': [],
  audit: [],
  authorization: [],
});

function getRecordOrgId(record: ArchiveRecord): string | undefined {
  if (typeof record.organizationId === 'string') return record.organizationId;
  if (typeof record.orgId === 'string') return record.orgId;
  return undefined;
}

export function runSelectedOrganizationPreflight(
  input: SelectedOrganizationPreflightInput,
): SelectedOrganizationPreflightResult {
  const errors: string[] = [];
  const { organizationId, snapshot } = input;

  if (!organizationId || typeof organizationId !== 'string') {
    errors.push('exactly one organizationId is required for preflight');
  }

  const allModels = snapshot.records.map((r) => r.model);
  const coverage = reconcileOwnershipCoverage(allModels, snapshot.ambiguousModels ?? []);

  if (coverage.unknown.length > 0) {
    errors.push(`unknown model ownership: ${coverage.unknown.join(', ')}`);
  }
  if (coverage.ambiguous.length > 0) {
    errors.push(`ambiguous model ownership: ${coverage.ambiguous.join(', ')}`);
  }

  // Require explicit disposition for platform-scoped models present in the snapshot
  for (const model of coverage.covered) {
    const entry = getOwnershipEntry(model);
    if (entry?.platformDisposition && snapshot.platformDispositions) {
      const explicit = snapshot.platformDispositions[model];
      if (!explicit) {
        errors.push(`missing explicit platform disposition for model "${model}"`);
      }
    }
  }

  // Reject cross-organization relationships involving the selected organization
  for (const rel of snapshot.crossOrgRelationships ?? []) {
    const involvesSelected =
      rel.sourceOrganizationId === organizationId || rel.targetOrganizationId === organizationId;
    if (involvesSelected && rel.sourceOrganizationId !== rel.targetOrganizationId) {
      errors.push(
        `cross-org relationship rejected: ${rel.sourceModel}:${rel.sourceId} (${rel.sourceOrganizationId}) -> ${rel.targetModel}:${rel.targetId} (${rel.targetOrganizationId})`,
      );
    }
  }

  // Reject secrets shared across multiple organizations when any belongs to the selected org
  for (const shared of snapshot.sharedSecrets ?? []) {
    if (shared.organizationIds.includes(organizationId) && shared.organizationIds.length > 1) {
      errors.push(
        `shared secret rejected for reference "${shared.referenceId}" spanning organizations: ${shared.organizationIds.join(', ')}`,
      );
    }
  }

  if (input.backupConfirmed === false) {
    errors.push('pre-extraction backup requirement is not confirmed');
  }

  return {
    ok: errors.length === 0,
    organizationId,
    coverage,
    errors,
  };
}

export function extractSelectedOrganization(input: {
  organizationId: string;
  snapshot: ExtractionSourceSnapshot;
  backupConfirmed?: boolean;
  freezeController?: OrgWriteFreezeController;
  observability?: ArchiveObservabilityRecorder;
}): SelectedOrganizationExtractionResult {
  const { organizationId, snapshot, freezeController, observability } = input;

  const preflight = runSelectedOrganizationPreflight({
    organizationId,
    snapshot,
    backupConfirmed: input.backupConfirmed,
  });

  if (!preflight.ok) {
    observability?.emitAudit({
      type: 'archive.export.failed',
      organizationId,
      outcome: 'error',
      details: { stage: 'preflight', errors: preflight.errors },
    });
    observability?.raiseAlert(
      'critical',
      'ARCHIVE_PREFLIGHT_FAILED',
      `Preflight failed for organization ${organizationId}`,
      { organizationId },
    );
    throw new Error(`selected-organization preflight failed: ${preflight.errors.join('; ')}`);
  }

  const controller = freezeController ?? createInMemoryWriteFreezeController();
  const freezeState = controller.freeze(organizationId);
  observability?.emitAudit({
    type: 'archive.extraction.frozen',
    organizationId,
    outcome: 'ok',
    details: { cutPoint: snapshot.cutPoint || freezeState.cutPoint, outboxWatermark: snapshot.outboxWatermark },
  });

  try {
    const includedByCategory = EMPTY_CATEGORIES();
    const excluded: ExcludedRecordSummary[] = [];
    const rebuildSet = new Set<string>();
    const secretReferences: SecretReference[] = [];
    const seenSecretRefs = new Set<string>();

    for (const record of snapshot.records) {
      const recordOrgId = getRecordOrgId(record);

      // Strictly filter to the selected organization; never include unrelated org records.
      if (recordOrgId !== undefined && recordOrgId !== organizationId) {
        continue;
      }

      const entry = getOwnershipEntry(record.model);
      if (!entry) {
        throw new Error(`atomic extraction aborted: unknown ownership for model "${record.model}"`);
      }

      if (entry.disposition === 'excluded') {
        excluded.push({ model: record.model, id: record.id, reason: entry.reason });
        continue;
      }

      if (entry.disposition === 'rebuild') {
        rebuildSet.add(record.model);
        continue;
      }

      // Strip secret fields and emit descriptor-only secret references
      const sanitized: Record<string, unknown> = { ...record };
      for (const field of entry.strippedFields) {
        if (field in sanitized && sanitized[field] !== null && sanitized[field] !== undefined) {
          delete sanitized[field];
          const refId = `${record.model.toLowerCase()}:${record.id}:${field}`;
          if (!seenSecretRefs.has(refId)) {
            seenSecretRefs.add(refId);
            secretReferences.push({
              referenceId: refId,
              kind: field,
              owner: 'organization',
              requiredBy: [`${record.model}:${record.id}`],
              resupplyMethod: 'operator_secret_update',
              requiredBefore: `${record.model.toLowerCase()}_activation`,
            });
          }
        }
      }

      // Enforce disarmed schedules/watchers on export so restore cannot replay
      if (record.model === 'ScheduleCursor' || record.model === 'WatchCursor') {
        sanitized.armed = false;
      }

      // Historical webhook deliveries never retain queued retry state
      if (record.model === 'WebhookDelivery' && sanitized.status === 'PENDING') {
        excluded.push({
          model: record.model,
          id: record.id,
          reason: 'Pending external webhook deliveries are excluded to prevent replay after restore.',
        });
        continue;
      }

      const category = entry.category;
      if (!category) {
        throw new Error(`portable model "${record.model}" is missing a record set category`);
      }
      includedByCategory[category].push(sanitized as ArchiveRecord);
    }

    // Verify and collect content-addressed blobs strictly for this organization
    const blobReadEvidence: BlobReadEvidence[] = [];
    const blobs: Record<string, { digest: string; bytes: number; contentBase64: string }> = {};

    for (const blob of [...snapshot.blobs].sort((a, b) => a.digest.localeCompare(b.digest))) {
      if (blob.organizationId !== organizationId) {
        continue;
      }
      const computedDigest = sha256Hex(blob.content);
      const verified = computedDigest === blob.digest;
      blobReadEvidence.push({
        digest: blob.digest,
        bytes: blob.content.byteLength,
        verified,
      });
      if (!verified) {
        throw new Error(
          `blob integrity check failed for digest ${blob.digest} (got ${computedDigest})`,
        );
      }
      blobs[blob.digest] = {
        digest: blob.digest,
        bytes: blob.content.byteLength,
        contentBase64: Buffer.from(blob.content).toString('base64'),
      };
    }

    secretReferences.sort((a, b) => a.referenceId.localeCompare(b.referenceId));

    observability?.recordMetric('archive.extraction.records_included',
      Object.values(includedByCategory).reduce((sum, list) => sum + list.length, 0),
      { organizationId },
    );
    observability?.recordMetric('archive.extraction.records_excluded', excluded.length, {
      organizationId,
    });
    observability?.recordMetric('archive.extraction.blobs_verified', blobReadEvidence.length, {
      organizationId,
    });

    return {
      organizationId,
      cutPoint: snapshot.cutPoint || freezeState.cutPoint,
      outboxWatermark: snapshot.outboxWatermark || freezeState.outboxWatermark,
      coverage: preflight.coverage,
      includedByCategory,
      excluded,
      rebuildModels: [...rebuildSet].sort(),
      secretReferences,
      blobReadEvidence,
      blobs,
    };
  } finally {
    controller.unfreeze(organizationId);
    observability?.emitAudit({
      type: 'archive.extraction.unfrozen',
      organizationId,
      outcome: 'ok',
      details: { outboxWatermark: snapshot.outboxWatermark },
    });
  }
}
