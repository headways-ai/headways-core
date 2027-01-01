import { gunzipSync, gzipSync } from 'node:zlib';
import {
  buildManifest,
  canonicalizeJson,
  computeChecksums,
  DEFAULT_ARCHIVE_FORMAT_VERSION,
  detectRawSecretValues,
  signManifest,
  validateManifest,
  validateSecretReferences,
  type ArchiveOrganization,
  type ArchiveRecord,
  type ArchiveSource,
  type CommercialStateDescriptor,
  type PortableArchiveBundle,
  type SecretReference,
} from './manifest.ts';
import type { ArchiveObservabilityRecorder } from './observability.ts';
import {
  extractSelectedOrganization,
  type ExtractionSourceSnapshot,
  type OrgWriteFreezeController,
} from './selected-organization.ts';

export type ExportOrganizationArchiveInput = {
  readonly archiveId: string;
  readonly organization: ArchiveOrganization;
  readonly source: ArchiveSource;
  readonly createdAt: string;
  readonly formatVersion?: string;
  readonly snapshot: ExtractionSourceSnapshot;
  readonly extraSecretReferences?: readonly SecretReference[];
  readonly commercialState?: readonly CommercialStateDescriptor[];
  readonly signingKey?: string;
  readonly signingKeyId?: string;
  readonly backupConfirmed?: boolean;
  readonly freezeController?: OrgWriteFreezeController;
  readonly observability?: ArchiveObservabilityRecorder;
};

export type ExportOrganizationArchiveResult = {
  readonly bundle: PortableArchiveBundle;
  readonly excludedCount: number;
  readonly rebuildModels: readonly string[];
  readonly cutPoint: string;
  readonly outboxWatermark: string;
};

export function exportOrganizationArchive(
  input: ExportOrganizationArchiveInput,
): ExportOrganizationArchiveResult {
  const { organization, observability } = input;

  observability?.emitAudit({
    type: 'archive.export.started',
    organizationId: organization.id,
    archiveId: input.archiveId,
    outcome: 'ok',
    details: { mode: input.source.mode, coreVersion: input.source.coreVersion },
  });

  try {
    const extraction = extractSelectedOrganization({
      organizationId: organization.id,
      snapshot: input.snapshot,
      backupConfirmed: input.backupConfirmed,
      freezeController: input.freezeController,
      observability,
    });

    const recordSets: Record<string, ArchiveRecord[]> = {};
    for (const [category, records] of Object.entries(extraction.includedByCategory).sort()) {
      recordSets[`records/${category}.jsonl`] = [...records].sort((a, b) => {
        const modelCmp = a.model.localeCompare(b.model);
        if (modelCmp !== 0) return modelCmp;
        return a.id.localeCompare(b.id);
      });
    }

    const secretRefMap = new Map<string, SecretReference>();
    for (const ref of extraction.secretReferences) {
      secretRefMap.set(ref.referenceId, ref);
    }
    for (const ref of input.extraSecretReferences ?? []) {
      secretRefMap.set(ref.referenceId, ref);
    }
    const secretReferences = [...secretRefMap.values()].sort((a, b) =>
      a.referenceId.localeCompare(b.referenceId),
    );

    const secretRefValidation = validateSecretReferences(secretReferences);
    if (!secretRefValidation.ok) {
      throw new Error(`invalid secret references: ${secretRefValidation.errors.join('; ')}`);
    }

    const commercialState = [...(input.commercialState ?? [])].sort((a, b) =>
      a.capabilityId.localeCompare(b.capabilityId),
    );

    // Ensure no raw secret leaked into exported records or commercial state
    const secretLeakFindings = [
      ...detectRawSecretValues(recordSets, 'recordSets'),
      ...detectRawSecretValues(commercialState, 'commercialState'),
    ];
    if (secretLeakFindings.length > 0) {
      throw new Error(`raw secret detected during export: ${secretLeakFindings.join('; ')}`);
    }

    const checksums = computeChecksums(recordSets, extraction.blobs, secretReferences, commercialState);
    const manifest = buildManifest({
      archiveId: input.archiveId,
      organization,
      source: input.source,
      createdAt: input.createdAt,
      formatVersion: input.formatVersion ?? DEFAULT_ARCHIVE_FORMAT_VERSION,
      recordSets,
      blobs: extraction.blobs,
      secretReferences,
      commercialState,
      checksums,
    });

    const manifestValidation = validateManifest(manifest);
    if (!manifestValidation.ok) {
      throw new Error(`generated manifest invalid: ${manifestValidation.errors.join('; ')}`);
    }

    const signature = input.signingKey
      ? signManifest(manifest, input.signingKey, input.signingKeyId ?? 'default')
      : undefined;

    const bundle: PortableArchiveBundle = {
      manifest,
      recordSets,
      blobs: extraction.blobs,
      secretReferences,
      commercialState,
      checksums,
      ...(signature ? { signature } : {}),
    };

    observability?.emitAudit({
      type: 'archive.export.completed',
      organizationId: organization.id,
      archiveId: input.archiveId,
      outcome: 'ok',
      details: {
        recordSetCount: manifest.recordSets.length,
        blobCount: manifest.blobCount,
        blobBytes: manifest.blobBytes,
        excludedCount: extraction.excluded.length,
        secretReferenceCount: manifest.secretReferenceCount,
        commercialStateCount: manifest.commercialStateCount,
        checksumsDigest: manifest.checksumsDigest,
      },
    });
    observability?.log('info', 'Organization archive exported', {
      organizationId: organization.id,
      archiveId: input.archiveId,
      blobCount: manifest.blobCount,
      excludedCount: extraction.excluded.length,
    });
    observability?.recordMetric('archive.export.success_total', 1, {
      organizationId: organization.id,
      mode: input.source.mode,
    });

    return {
      bundle,
      excludedCount: extraction.excluded.length,
      rebuildModels: extraction.rebuildModels,
      cutPoint: extraction.cutPoint,
      outboxWatermark: extraction.outboxWatermark,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    observability?.emitAudit({
      type: 'archive.export.failed',
      organizationId: organization.id,
      archiveId: input.archiveId,
      outcome: 'error',
      details: { error: message },
    });
    observability?.log('error', 'Organization archive export failed', {
      organizationId: organization.id,
      archiveId: input.archiveId,
      error: message,
    });
    observability?.recordMetric('archive.export.failure_total', 1, {
      organizationId: organization.id,
    });
    observability?.raiseAlert('critical', 'ARCHIVE_EXPORT_FAILED', message, {
      organizationId: organization.id,
      archiveId: input.archiveId,
    });
    throw error;
  }
}

export function serializeArchiveBundle(bundle: PortableArchiveBundle): Buffer {
  const canonical = canonicalizeJson(bundle);
  return gzipSync(Buffer.from(canonical, 'utf8'), { level: 6 });
}

export function deserializeArchiveBundle(data: Uint8Array): PortableArchiveBundle {
  const raw = gunzipSync(Buffer.from(data)).toString('utf8');
  return JSON.parse(raw) as PortableArchiveBundle;
}
