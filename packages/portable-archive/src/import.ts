import { listRebuildModels } from '../../db/src/org-ownership.ts';
import type {
  ArchiveBlobEntry,
  ArchiveRecord,
  CommercialStateDescriptor,
  CompatibilityDeclaration,
  PortableArchiveBundle,
  SecretReference,
} from './manifest.ts';
import type { ArchiveObservabilityRecorder } from './observability.ts';
import { verifyOrganizationArchive } from './verify.ts';

export type ImportedTriggerState = {
  readonly triggerId: string;
  readonly model: 'ScheduleCursor' | 'WatchCursor';
  readonly armed: boolean;
  readonly consumedOccurrenceIds: string[];
  readonly pendingOccurrenceIds: string[];
};

export type TargetOrganizationState = {
  records: ArchiveRecord[];
  blobs: Record<string, ArchiveBlobEntry>;
  activeMemberUserIds: Set<string>;
  revokedUserIds: Set<string>;
  triggers: Record<string, ImportedTriggerState>;
  pendingRebuildModels: string[];
  hostedBillingRecords: ArchiveRecord[];
  liveConnections: ArchiveRecord[];
  liveShareLinks: ArchiveRecord[];
  runAssignments: ArchiveRecord[];
  queuedExternalActions: ArchiveRecord[];
};

export function createEmptyTargetState(): TargetOrganizationState {
  return {
    records: [],
    blobs: {},
    activeMemberUserIds: new Set<string>(),
    revokedUserIds: new Set<string>(),
    triggers: {},
    pendingRebuildModels: [],
    hostedBillingRecords: [],
    liveConnections: [],
    liveShareLinks: [],
    runAssignments: [],
    queuedExternalActions: [],
  };
}

export class TargetImportStore {
  private state: TargetOrganizationState;
  private readonly lockedOrgs = new Set<string>();
  private readonly installedCapabilities: Set<string>;

  constructor(
    initialState: TargetOrganizationState = createEmptyTargetState(),
    installedCapabilities: readonly string[] = [],
  ) {
    this.state = cloneTargetState(initialState);
    this.installedCapabilities = new Set(installedCapabilities);
  }

  getState(): TargetOrganizationState {
    return cloneTargetState(this.state);
  }

  snapshot(): TargetOrganizationState {
    return cloneTargetState(this.state);
  }

  restoreSnapshot(snapshot: TargetOrganizationState): void {
    this.state = cloneTargetState(snapshot);
  }

  acquireLock(organizationId: string): boolean {
    if (this.lockedOrgs.has(organizationId)) return false;
    this.lockedOrgs.add(organizationId);
    return true;
  }

  releaseLock(organizationId: string): void {
    this.lockedOrgs.delete(organizationId);
  }

  isLocked(organizationId: string): boolean {
    return this.lockedOrgs.has(organizationId);
  }

  hasCapability(capabilityId: string): boolean {
    return this.installedCapabilities.has(capabilityId);
  }

  canUserAccess(userId: string): boolean {
    if (this.state.revokedUserIds.has(userId)) return false;
    return this.state.activeMemberUserIds.has(userId);
  }

  applyStagedState(next: TargetOrganizationState): void {
    this.state = cloneTargetState(next);
  }
}

function cloneTargetState(s: TargetOrganizationState): TargetOrganizationState {
  const triggers: Record<string, ImportedTriggerState> = {};
  for (const [k, v] of Object.entries(s.triggers)) {
    triggers[k] = {
      triggerId: v.triggerId,
      model: v.model,
      armed: v.armed,
      consumedOccurrenceIds: [...v.consumedOccurrenceIds],
      pendingOccurrenceIds: [...v.pendingOccurrenceIds],
    };
  }
  return {
    records: s.records.map((r) => ({ ...r })),
    blobs: Object.fromEntries(Object.entries(s.blobs).map(([k, v]) => [k, { ...v }])),
    activeMemberUserIds: new Set(s.activeMemberUserIds),
    revokedUserIds: new Set(s.revokedUserIds),
    triggers,
    pendingRebuildModels: [...s.pendingRebuildModels],
    hostedBillingRecords: s.hostedBillingRecords.map((r) => ({ ...r })),
    liveConnections: s.liveConnections.map((r) => ({ ...r })),
    liveShareLinks: s.liveShareLinks.map((r) => ({ ...r })),
    runAssignments: s.runAssignments.map((r) => ({ ...r })),
    queuedExternalActions: s.queuedExternalActions.map((r) => ({ ...r })),
  };
}

export type DryRunReport = {
  readonly archiveId: string;
  readonly organizationId: string;
  readonly insertsByCategory: Record<string, number>;
  readonly conflictCount: number;
  readonly unresolvedSecretReferences: readonly SecretReference[];
  readonly unavailableCommercialState: readonly CommercialStateDescriptor[];
  readonly rebuildModels: readonly string[];
  readonly warnings: readonly string[];
};

export type ImportOrganizationArchiveOptions = {
  readonly expectedOrganizationId?: string;
  readonly signingKey?: string;
  readonly requireSignature?: boolean;
  readonly compatibility?: CompatibilityDeclaration;
  readonly maxBytes?: number;
  readonly apply?: boolean;
  readonly failAfterStageForTesting?: boolean;
  readonly observability?: ArchiveObservabilityRecorder;
};

export type ImportOrganizationArchiveResult = {
  readonly ok: boolean;
  readonly mode: 'dry_run' | 'applied' | 'rolled_back' | 'rejected';
  readonly dryRunReport?: DryRunReport;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
};

export function stageAndImportOrganizationArchive(
  bundle: PortableArchiveBundle,
  target: TargetImportStore,
  options: ImportOrganizationArchiveOptions = {},
): ImportOrganizationArchiveResult {
  const { observability } = options;
  const apply = options.apply === true;
  const orgId = bundle.manifest?.organization?.id ?? 'unknown';
  const archiveId = bundle.manifest?.archiveId ?? 'unknown';

  const verification = verifyOrganizationArchive(bundle, {
    expectedOrganizationId: options.expectedOrganizationId,
    signingKey: options.signingKey,
    requireSignature: options.requireSignature,
    compatibility: options.compatibility,
    maxBytes: options.maxBytes,
    observability,
  });

  if (!verification.ok) {
    observability?.emitAudit({
      type: 'archive.import.failed',
      organizationId: orgId,
      archiveId,
      outcome: 'error',
      details: { stage: 'verify', errors: verification.errors },
    });
    observability?.raiseAlert(
      'critical',
      'ARCHIVE_IMPORT_REJECTED',
      `Archive ${archiveId} rejected before staging`,
      { organizationId: orgId, archiveId },
    );
    return {
      ok: false,
      mode: 'rejected',
      errors: verification.errors,
      warnings: verification.warnings,
    };
  }

  const currentSnapshot = target.snapshot();
  const existingIds = new Set(currentSnapshot.records.map((r) => `${r.model}:${r.id}`));
  const insertsByCategory: Record<string, number> = {};
  let conflictCount = 0;

  for (const [path, records] of Object.entries(bundle.recordSets)) {
    insertsByCategory[path] = records.length;
    for (const record of records) {
      if (existingIds.has(`${record.model}:${record.id}`)) {
        conflictCount += 1;
      }
    }
  }

  const unavailableCommercialState = bundle.commercialState.filter(
    (item) => !target.hasCapability(item.capabilityId),
  );
  const rebuildModels = listRebuildModels().map((entry) => entry.model);

  const dryRunReport: DryRunReport = {
    archiveId,
    organizationId: orgId,
    insertsByCategory,
    conflictCount,
    unresolvedSecretReferences: bundle.secretReferences,
    unavailableCommercialState,
    rebuildModels,
    warnings: verification.warnings,
  };

  if (!apply) {
    observability?.emitAudit({
      type: 'archive.import.dry_run',
      organizationId: orgId,
      archiveId,
      outcome: 'dry_run',
      details: {
        conflictCount,
        unresolvedSecretReferenceCount: bundle.secretReferences.length,
        unavailableCommercialCount: unavailableCommercialState.length,
      },
    });
    return {
      ok: true,
      mode: 'dry_run',
      dryRunReport,
      errors: [],
      warnings: verification.warnings,
    };
  }

  if (!target.acquireLock(orgId)) {
    const error = `import lock is already held for organization "${orgId}"`;
    observability?.emitAudit({
      type: 'archive.import.failed',
      organizationId: orgId,
      archiveId,
      outcome: 'error',
      details: { stage: 'lock', error },
    });
    return {
      ok: false,
      mode: 'rejected',
      dryRunReport,
      errors: [error],
      warnings: verification.warnings,
    };
  }

  observability?.emitAudit({
    type: 'archive.import.started',
    organizationId: orgId,
    archiveId,
    outcome: 'ok',
    details: { recordCount: verification.summary.recordCount, blobCount: verification.summary.blobCount },
  });

  try {
    // Build staged target state from scratch for the restored organization.
    // Never carry over hosted billing/debits, live credentials/links, run assignments, or queued external actions.
    const staged = createEmptyTargetState();
    const occurrenceByTrigger = new Map<string, Set<string>>();

    for (const records of Object.values(bundle.recordSets)) {
      for (const record of records) {
        if (record.model === 'OrgMember') {
          if (
            typeof record.userId === 'string' &&
            record.identityState !== 'inactive' &&
            record.revoked !== true
          ) {
            staged.activeMemberUserIds.add(record.userId);
          } else if (typeof record.userId === 'string') {
            staged.revokedUserIds.add(record.userId);
          }
        }
        if (record.model === 'RevokedGrant' && typeof record.userId === 'string') {
          staged.revokedUserIds.add(record.userId);
          staged.activeMemberUserIds.delete(record.userId);
        }
        if (record.model === 'ScheduleCursor' || record.model === 'WatchCursor') {
          const consumed = Array.isArray(record.consumedOccurrenceIds)
            ? record.consumedOccurrenceIds.filter((x): x is string => typeof x === 'string')
            : [];
          staged.triggers[record.id] = {
            triggerId: record.id,
            model: record.model,
            armed: false, // Always restored disarmed until explicit re-arm
            consumedOccurrenceIds: [...new Set(consumed)],
            pendingOccurrenceIds: [],
          };
          staged.records.push({ ...record, armed: false });
          continue;
        }
        if (
          (record.model === 'OccurrenceReceipt' || record.model === 'EffectReceipt') &&
          typeof record.triggerId === 'string' &&
          typeof record.occurrenceId === 'string'
        ) {
          let set = occurrenceByTrigger.get(record.triggerId);
          if (!set) {
            set = new Set<string>();
            occurrenceByTrigger.set(record.triggerId, set);
          }
          set.add(record.occurrenceId);
        }
        staged.records.push({ ...record });
      }
    }

    // Merge occurrence/effect receipts into each trigger's consumed set so re-arm never replays them.
    for (const [triggerId, receiptIds] of occurrenceByTrigger.entries()) {
      const trigger = staged.triggers[triggerId];
      if (trigger) {
        const merged = new Set([...trigger.consumedOccurrenceIds, ...receiptIds]);
        trigger.consumedOccurrenceIds = [...merged].sort();
      }
    }

    // Revoked users always win over active membership.
    for (const revokedId of staged.revokedUserIds) {
      staged.activeMemberUserIds.delete(revokedId);
    }

    staged.blobs = Object.fromEntries(
      Object.entries(bundle.blobs).map(([k, v]) => [k, { ...v }]),
    );
    staged.pendingRebuildModels = [...rebuildModels];

    if (options.failAfterStageForTesting) {
      throw new Error('injected failure after staging for rollback verification');
    }

    target.applyStagedState(staged);

    // Post-import verification
    const postState = target.getState();
    const expectedRecordCount = verification.summary.recordCount;
    if (postState.records.length !== expectedRecordCount) {
      throw new Error(
        `post-import record count mismatch: expected ${expectedRecordCount}, got ${postState.records.length}`,
      );
    }
    if (Object.keys(postState.blobs).length !== verification.summary.blobCount) {
      throw new Error(
        `post-import blob count mismatch: expected ${verification.summary.blobCount}, got ${Object.keys(postState.blobs).length}`,
      );
    }

    observability?.emitAudit({
      type: 'archive.import.committed',
      organizationId: orgId,
      archiveId,
      outcome: 'ok',
      details: {
        recordCount: postState.records.length,
        blobCount: Object.keys(postState.blobs).length,
        rebuildModels,
      },
    });
    observability?.recordMetric('archive.import.success_total', 1, { organizationId: orgId });

    return {
      ok: true,
      mode: 'applied',
      dryRunReport,
      errors: [],
      warnings: verification.warnings,
    };
  } catch (error) {
    // Atomic rollback to pre-import snapshot
    target.restoreSnapshot(currentSnapshot);
    const message = error instanceof Error ? error.message : String(error);
    observability?.emitAudit({
      type: 'archive.import.rolled_back',
      organizationId: orgId,
      archiveId,
      outcome: 'rolled_back',
      details: { reason: message },
    });
    observability?.log('error', 'Organization archive import rolled back', {
      organizationId: orgId,
      archiveId,
      reason: message,
    });
    observability?.recordMetric('archive.import.rollback_total', 1, { organizationId: orgId });
    observability?.raiseAlert('critical', 'ARCHIVE_IMPORT_ROLLED_BACK', message, {
      organizationId: orgId,
      archiveId,
    });
    return {
      ok: false,
      mode: 'rolled_back',
      dryRunReport,
      errors: [message],
      warnings: verification.warnings,
    };
  } finally {
    target.releaseLock(orgId);
  }
}

export function rearmImportedTrigger(
  target: TargetImportStore,
  triggerId: string,
  candidateOccurrenceIds: readonly string[],
  observability?: ArchiveObservabilityRecorder,
  organizationId = 'unknown',
): { armed: boolean; scheduledOccurrences: string[]; skippedConsumedOccurrences: string[] } {
  const state = target.getState();
  const trigger = state.triggers[triggerId];
  if (!trigger) {
    throw new Error(`trigger "${triggerId}" not found in target organization state`);
  }

  const consumed = new Set(trigger.consumedOccurrenceIds);
  const scheduledOccurrences: string[] = [];
  const skippedConsumedOccurrences: string[] = [];

  for (const occId of candidateOccurrenceIds) {
    if (consumed.has(occId)) {
      skippedConsumedOccurrences.push(occId);
    } else {
      scheduledOccurrences.push(occId);
    }
  }

  trigger.armed = true;
  trigger.pendingOccurrenceIds = scheduledOccurrences;
  target.applyStagedState(state);

  observability?.emitAudit({
    type: 'archive.rearm.completed',
    organizationId,
    outcome: 'ok',
    details: {
      triggerId,
      scheduledCount: scheduledOccurrences.length,
      skippedConsumedCount: skippedConsumedOccurrences.length,
    },
  });

  return {
    armed: true,
    scheduledOccurrences,
    skippedConsumedOccurrences,
  };
}
