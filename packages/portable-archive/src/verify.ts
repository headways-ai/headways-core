import { getOwnershipEntry } from '../../db/src/org-ownership.ts';
import {
  computeChecksums,
  computeChecksumsDigest,
  detectRawSecretValues,
  sha256Hex,
  validateManifest,
  validateSecretReferences,
  verifyManifestSignature,
  type CompatibilityDeclaration,
  type PortableArchiveBundle,
} from './manifest.ts';
import type { ArchiveObservabilityRecorder } from './observability.ts';

export type VerifyArchiveOptions = {
  readonly expectedOrganizationId?: string;
  readonly signingKey?: string;
  readonly requireSignature?: boolean;
  readonly compatibility?: CompatibilityDeclaration;
  readonly maxBytes?: number;
  readonly observability?: ArchiveObservabilityRecorder;
};

export type VerifyArchiveResult = {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly summary: {
    readonly archiveId: string;
    readonly organizationId: string;
    readonly recordCount: number;
    readonly blobCount: number;
    readonly blobBytes: number;
    readonly secretReferenceCount: number;
    readonly commercialStateCount: number;
  };
};

const FORBIDDEN_PATH_RE = /(?:^\/|\\|\.\.|\0)/;

function isSafeRelativePath(path: string): boolean {
  if (!path || FORBIDDEN_PATH_RE.test(path)) return false;
  if (path.startsWith('records/')) return /^records\/[a-z0-9][a-z0-9-]*\.jsonl$/.test(path);
  if (path.startsWith('blobs/sha256/')) return /^blobs\/sha256\/[0-9a-f]{64}$/.test(path);
  return path === 'secret-references.json' || path === 'commercial-state.json';
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('-')[0].split('.').map(Number);
  const pb = b.split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function verifyOrganizationArchive(
  bundle: PortableArchiveBundle,
  options: VerifyArchiveOptions = {},
): VerifyArchiveResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { observability } = options;

  const orgId = bundle.manifest?.organization?.id ?? 'unknown';
  const archiveId = bundle.manifest?.archiveId ?? 'unknown';

  observability?.emitAudit({
    type: 'archive.verify.started',
    organizationId: orgId,
    archiveId,
    outcome: 'ok',
    details: {},
  });

  // 1. Validate manifest schema
  const manifestResult = validateManifest(bundle.manifest);
  if (!manifestResult.ok) {
    errors.push(...manifestResult.errors);
  }

  // 2. Signature verification
  if (options.requireSignature && !bundle.signature) {
    errors.push('archive signature is required but missing');
  } else if (bundle.signature && options.signingKey) {
    const validSig = verifyManifestSignature(bundle.manifest, bundle.signature, options.signingKey);
    if (!validSig) {
      errors.push('archive manifest signature verification failed');
    }
  } else if (options.requireSignature && !options.signingKey) {
    errors.push('signingKey is required to verify archive signature');
  }

  // 3. Expected organization check
  if (
    options.expectedOrganizationId &&
    bundle.manifest.organization.id !== options.expectedOrganizationId
  ) {
    errors.push(
      `organization mismatch: expected "${options.expectedOrganizationId}", archive contains "${bundle.manifest.organization.id}"`,
    );
  }

  // 4. Path safety check
  for (const path of Object.keys(bundle.recordSets)) {
    if (!isSafeRelativePath(path)) {
      errors.push(`unsafe record set path: "${path}"`);
    }
  }
  for (const digest of Object.keys(bundle.blobs)) {
    const path = `blobs/sha256/${digest}`;
    if (!isSafeRelativePath(path)) {
      errors.push(`unsafe blob path: "${path}"`);
    }
  }
  for (const path of Object.keys(bundle.checksums)) {
    if (!isSafeRelativePath(path)) {
      errors.push(`unsafe checksum path: "${path}"`);
    }
  }

  // 5. Compatibility check (including downgrade policy)
  if (options.compatibility) {
    const compat = options.compatibility;
    if (!compat.supportedFormatVersions.includes(bundle.manifest.formatVersion)) {
      errors.push(
        `unsupported archive formatVersion "${bundle.manifest.formatVersion}" (supported: ${compat.supportedFormatVersions.join(', ')})`,
      );
    }
    const sourceVersion = bundle.manifest.source.coreVersion;
    const isDowngrade = compareSemver(sourceVersion, compat.targetCoreVersion) > 0;
    if (isDowngrade) {
      const allowed = compat.allowDowngradeFrom ?? [];
      if (!allowed.includes(sourceVersion)) {
        errors.push(
          `downgrade from coreVersion "${sourceVersion}" to "${compat.targetCoreVersion}" is not permitted by compatibility declaration`,
        );
      } else {
        warnings.push(
          `downgrade import from "${sourceVersion}" to "${compat.targetCoreVersion}" permitted by compatibility declaration`,
        );
      }
    } else if (!compat.supportedCoreVersions.includes(sourceVersion)) {
      errors.push(
        `unsupported source coreVersion "${sourceVersion}" (supported: ${compat.supportedCoreVersions.join(', ')})`,
      );
    }
  }

  // 6. Capacity check
  let totalBlobBytes = 0;
  for (const [digest, blob] of Object.entries(bundle.blobs)) {
    const raw = Buffer.from(blob.contentBase64, 'base64');
    if (raw.byteLength !== blob.bytes) {
      errors.push(`blob size mismatch for "${digest}": declared ${blob.bytes}, actual ${raw.byteLength}`);
    }
    const actualDigest = sha256Hex(raw);
    if (actualDigest !== digest) {
      errors.push(`blob digest mismatch for "${digest}": actual "${actualDigest}"`);
    }
    totalBlobBytes += raw.byteLength;
  }
  if (totalBlobBytes !== bundle.manifest.blobBytes) {
    errors.push(
      `manifest.blobBytes mismatch: declared ${bundle.manifest.blobBytes}, actual ${totalBlobBytes}`,
    );
  }
  if (Object.keys(bundle.blobs).length !== bundle.manifest.blobCount) {
    errors.push(
      `manifest.blobCount mismatch: declared ${bundle.manifest.blobCount}, actual ${Object.keys(bundle.blobs).length}`,
    );
  }
  if (options.maxBytes !== undefined && totalBlobBytes > options.maxBytes) {
    errors.push(`archive blob bytes (${totalBlobBytes}) exceed target capacity limit (${options.maxBytes})`);
  }

  // 7. Checksum verification
  const expectedChecksums = computeChecksums(
    bundle.recordSets,
    bundle.blobs,
    bundle.secretReferences,
    bundle.commercialState,
  );
  for (const [path, expectedHash] of Object.entries(expectedChecksums)) {
    const actualHash = bundle.checksums[path];
    if (!actualHash) {
      errors.push(`missing checksum entry for "${path}"`);
    } else if (actualHash !== expectedHash) {
      errors.push(`checksum mismatch for "${path}": recorded ${actualHash}, computed ${expectedHash}`);
    }
  }
  for (const path of Object.keys(bundle.checksums)) {
    if (!(path in expectedChecksums)) {
      errors.push(`unexpected checksum entry for "${path}"`);
    }
  }
  const computedDigest = computeChecksumsDigest(bundle.checksums);
  if (computedDigest !== bundle.manifest.checksumsDigest) {
    errors.push(
      `manifest.checksumsDigest mismatch: declared ${bundle.manifest.checksumsDigest}, computed ${computedDigest}`,
    );
  }

  // 8. Record set counts, single-org isolation, ownership & forbidden live-authority check
  let recordCount = 0;
  const manifestSetByPath = new Map(bundle.manifest.recordSets.map((s) => [s.path, s]));
  for (const [path, records] of Object.entries(bundle.recordSets)) {
    const declared = manifestSetByPath.get(path);
    if (!declared) {
      errors.push(`record set "${path}" is missing from manifest.recordSets`);
    } else {
      if (declared.count !== records.length) {
        errors.push(`record count mismatch for "${path}": declared ${declared.count}, actual ${records.length}`);
      }
      if (declared.sha256 !== expectedChecksums[path]) {
        errors.push(`record set digest mismatch for "${path}"`);
      }
    }
    for (const record of records) {
      recordCount += 1;
      const recOrgId =
        typeof record.organizationId === 'string'
          ? record.organizationId
          : typeof record.orgId === 'string'
            ? record.orgId
            : undefined;
      if (record.model === 'Organization' && record.id !== bundle.manifest.organization.id) {
        errors.push(
          `cross-org record rejected: Organization:${record.id} does not match manifest organization "${bundle.manifest.organization.id}"`,
        );
      }
      if (recOrgId !== undefined && recOrgId !== bundle.manifest.organization.id) {
        errors.push(
          `cross-org record rejected: ${record.model}:${record.id} belongs to "${recOrgId}", expected "${bundle.manifest.organization.id}"`,
        );
      }
      const entry = getOwnershipEntry(record.model);
      if (!entry) {
        errors.push(`unknown model ownership in archive: "${record.model}" (${record.id})`);
      } else if (entry.disposition === 'excluded') {
        errors.push(
          `excluded live-authority or billing model forbidden in archive: "${record.model}" (${record.id})`,
        );
      }
    }
  }

  // 9. Secret references & raw secret scan
  if (bundle.secretReferences.length !== bundle.manifest.secretReferenceCount) {
    errors.push(
      `manifest.secretReferenceCount mismatch: declared ${bundle.manifest.secretReferenceCount}, actual ${bundle.secretReferences.length}`,
    );
  }
  if (bundle.commercialState.length !== bundle.manifest.commercialStateCount) {
    errors.push(
      `manifest.commercialStateCount mismatch: declared ${bundle.manifest.commercialStateCount}, actual ${bundle.commercialState.length}`,
    );
  }
  const secretRefCheck = validateSecretReferences(bundle.secretReferences);
  errors.push(...secretRefCheck.errors);

  const leakFindings = [
    ...detectRawSecretValues(bundle.recordSets, 'recordSets'),
    ...detectRawSecretValues(bundle.commercialState, 'commercialState'),
  ];
  errors.push(...leakFindings);

  const ok = errors.length === 0;
  observability?.emitAudit({
    type: ok ? 'archive.verify.completed' : 'archive.verify.failed',
    organizationId: orgId,
    archiveId,
    outcome: ok ? 'ok' : 'error',
    details: { errorCount: errors.length, warningCount: warnings.length, recordCount },
  });
  observability?.recordMetric(
    ok ? 'archive.verify.success_total' : 'archive.verify.failure_total',
    1,
    { organizationId: orgId },
  );

  return {
    ok,
    errors,
    warnings,
    summary: {
      archiveId,
      organizationId: orgId,
      recordCount,
      blobCount: Object.keys(bundle.blobs).length,
      blobBytes: totalBlobBytes,
      secretReferenceCount: bundle.secretReferences.length,
      commercialStateCount: bundle.commercialState.length,
    },
  };
}
