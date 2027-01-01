import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ARCHIVE_API_VERSION = 'archive.headways.dev/v1' as const;
export const DEFAULT_ARCHIVE_FORMAT_VERSION = '1.0.0' as const;

export type ArchiveMode = 'self_hosted' | 'managed_dedicated' | 'managed_shared';

export type ArchiveOrganization = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
};

export type ArchiveSource = {
  readonly installationId: string;
  readonly mode: ArchiveMode;
  readonly coreVersion: string;
  readonly schemaVersion: string;
};

export type ArchiveRecordSet = {
  readonly path: string;
  readonly count: number;
  readonly sha256: string;
};

export type ArchiveManifest = {
  readonly apiVersion: typeof ARCHIVE_API_VERSION;
  readonly archiveId: string;
  readonly organization: ArchiveOrganization;
  readonly source: ArchiveSource;
  readonly createdAt: string;
  readonly formatVersion: string;
  readonly recordSets: readonly ArchiveRecordSet[];
  readonly blobCount: number;
  readonly blobBytes: number;
  readonly checksumsDigest: string;
  readonly secretReferenceCount: number;
  readonly commercialStateCount: number;
};

export type SecretReference = {
  readonly referenceId: string;
  readonly kind: string;
  readonly owner: 'organization' | 'user' | 'installation';
  readonly requiredBy: readonly string[];
  readonly resupplyMethod: string;
  readonly requiredBefore: string;
};

export type CommercialStateDescriptor = {
  readonly capabilityId: string;
  readonly owningModule: string;
  readonly exportPath: string | null;
  readonly portableFormatVersion: string;
  readonly nonPortableMetadata: readonly string[];
};

export type CompatibilityDeclaration = {
  readonly supportedFormatVersions: readonly string[];
  readonly supportedCoreVersions: readonly string[];
  readonly targetCoreVersion: string;
  readonly targetSchemaVersion: string;
  readonly allowDowngradeFrom?: readonly string[];
  readonly requiredPreservedState?: readonly string[];
};

export type ArchiveSignature = {
  readonly algorithm: 'hmac-sha256';
  readonly keyId: string;
  readonly signature: string;
};

export type ArchiveRecord = {
  readonly model: string;
  readonly id: string;
  readonly organizationId?: string;
  readonly orgId?: string;
  readonly [key: string]: unknown;
};

export type ArchiveBlobEntry = {
  readonly digest: string;
  readonly bytes: number;
  readonly contentBase64: string;
};

export type PortableArchiveBundle = {
  readonly manifest: ArchiveManifest;
  readonly recordSets: Readonly<Record<string, readonly ArchiveRecord[]>>;
  readonly blobs: Readonly<Record<string, ArchiveBlobEntry>>;
  readonly secretReferences: readonly SecretReference[];
  readonly commercialState: readonly CommercialStateDescriptor[];
  readonly checksums: Readonly<Record<string, string>>;
  readonly signature?: ArchiveSignature;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const FORMAT_VERSION_RE = /^\d+\.\d+\.\d+$/;
const RECORD_SET_PATH_RE = /^records\/[a-z0-9][a-z0-9-]*\.jsonl$/;
const SHA256_PREF_RE = /^sha256:[0-9a-f]{64}$/;
const ARCHIVE_MODES = new Set<string>(['self_hosted', 'managed_dedicated', 'managed_shared']);

const MANIFEST_KEYS = new Set([
  'apiVersion',
  'archiveId',
  'organization',
  'source',
  'createdAt',
  'formatVersion',
  'recordSets',
  'blobCount',
  'blobBytes',
  'checksumsDigest',
  'secretReferenceCount',
  'commercialStateCount',
]);
const ORG_KEYS = new Set(['id', 'slug', 'name']);
const SOURCE_KEYS = new Set(['installationId', 'mode', 'coreVersion', 'schemaVersion']);
const RECORD_SET_KEYS = new Set(['path', 'count', 'sha256']);

const FORBIDDEN_SECRET_KEYS = new Set([
  'password',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'apikey',
  'privatekey',
  'clientsecret',
  'secret',
  'secretvalue',
  'secretencrypted',
  'headersencrypted',
  'token',
  'tokenhash',
  'stripesecretkey',
  'authorization',
  'bearer',
  'credentialvalue',
  'backupcodes',
]);

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\bsk_(?:live|test)_[0-9A-Za-z]{16,}\b/,
  /\bgh[pousr]_[0-9A-Za-z]{20,}\b/,
  /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
];

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function sha256Prefixed(data: string | Uint8Array): string {
  return `sha256:${sha256Hex(data)}`;
}

export function serializeRecordSetJsonl(records: readonly ArchiveRecord[]): string {
  const sorted = [...records].sort((a, b) => {
    const modelCmp = a.model.localeCompare(b.model);
    if (modelCmp !== 0) return modelCmp;
    return a.id.localeCompare(b.id);
  });
  if (sorted.length === 0) return '';
  return `${sorted.map((record) => canonicalizeJson(record)).join('\n')}\n`;
}

export function computeChecksums(
  recordSets: Readonly<Record<string, readonly ArchiveRecord[]>>,
  blobs: Readonly<Record<string, ArchiveBlobEntry>>,
  secretReferences: readonly SecretReference[],
  commercialState: readonly CommercialStateDescriptor[],
): Record<string, string> {
  const checksums: Record<string, string> = {};

  for (const path of Object.keys(recordSets).sort()) {
    const jsonl = serializeRecordSetJsonl(recordSets[path] ?? []);
    checksums[path] = sha256Prefixed(jsonl);
  }
  for (const digest of Object.keys(blobs).sort()) {
    const entry = blobs[digest];
    const raw = Buffer.from(entry.contentBase64, 'base64');
    checksums[`blobs/sha256/${digest}`] = sha256Prefixed(raw);
  }
  checksums['secret-references.json'] = sha256Prefixed(canonicalizeJson(secretReferences));
  checksums['commercial-state.json'] = sha256Prefixed(canonicalizeJson(commercialState));

  return checksums;
}

export function computeChecksumsDigest(checksums: Readonly<Record<string, string>>): string {
  const lines = Object.keys(checksums)
    .sort()
    .map((key) => `${checksums[key]}  ${key}`);
  return sha256Prefixed(`${lines.join('\n')}\n`);
}

export function buildManifest(params: {
  archiveId: string;
  organization: ArchiveOrganization;
  source: ArchiveSource;
  createdAt: string;
  formatVersion?: string;
  recordSets: Readonly<Record<string, readonly ArchiveRecord[]>>;
  blobs: Readonly<Record<string, ArchiveBlobEntry>>;
  secretReferences: readonly SecretReference[];
  commercialState: readonly CommercialStateDescriptor[];
  checksums: Readonly<Record<string, string>>;
}): ArchiveManifest {
  const formatVersion = params.formatVersion ?? DEFAULT_ARCHIVE_FORMAT_VERSION;
  const recordSetEntries: ArchiveRecordSet[] = Object.keys(params.recordSets)
    .sort()
    .map((path) => {
      const records = params.recordSets[path] ?? [];
      return {
        path,
        count: records.length,
        sha256: params.checksums[path] ?? sha256Prefixed(serializeRecordSetJsonl(records)),
      };
    });

  const blobKeys = Object.keys(params.blobs);
  let blobBytes = 0;
  for (const key of blobKeys) {
    blobBytes += params.blobs[key].bytes;
  }

  return {
    apiVersion: ARCHIVE_API_VERSION,
    archiveId: params.archiveId,
    organization: {
      id: params.organization.id,
      slug: params.organization.slug,
      name: params.organization.name,
    },
    source: {
      installationId: params.source.installationId,
      mode: params.source.mode,
      coreVersion: params.source.coreVersion,
      schemaVersion: params.source.schemaVersion,
    },
    createdAt: params.createdAt,
    formatVersion,
    recordSets: recordSetEntries,
    blobCount: blobKeys.length,
    blobBytes,
    checksumsDigest: computeChecksumsDigest(params.checksums),
    secretReferenceCount: params.secretReferences.length,
    commercialStateCount: params.commercialState.length,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
  errors: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(`${prefix}: unexpected property "${key}"`);
    }
  }
}

export function validateManifest(manifest: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!isPlainObject(manifest)) {
    return { ok: false, errors: ['manifest must be an object'] };
  }

  checkAllowedKeys(manifest, MANIFEST_KEYS, 'manifest', errors);
  for (const required of MANIFEST_KEYS) {
    if (!(required in manifest)) {
      errors.push(`manifest: missing required property "${required}"`);
    }
  }

  if (manifest.apiVersion !== ARCHIVE_API_VERSION) {
    errors.push(`manifest.apiVersion must equal "${ARCHIVE_API_VERSION}"`);
  }
  if (typeof manifest.archiveId !== 'string' || !UUID_RE.test(manifest.archiveId)) {
    errors.push('manifest.archiveId must be a valid UUID');
  }

  if (isPlainObject(manifest.organization)) {
    checkAllowedKeys(manifest.organization, ORG_KEYS, 'manifest.organization', errors);
    if (typeof manifest.organization.id !== 'string' || !UUID_RE.test(manifest.organization.id)) {
      errors.push('manifest.organization.id must be a valid UUID');
    }
    if (
      typeof manifest.organization.slug !== 'string' ||
      !SLUG_RE.test(manifest.organization.slug)
    ) {
      errors.push('manifest.organization.slug must match ^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$');
    }
    if (typeof manifest.organization.name !== 'string' || manifest.organization.name.length < 1) {
      errors.push('manifest.organization.name must be a non-empty string');
    }
  } else {
    errors.push('manifest.organization must be an object');
  }

  if (isPlainObject(manifest.source)) {
    checkAllowedKeys(manifest.source, SOURCE_KEYS, 'manifest.source', errors);
    if (
      typeof manifest.source.installationId !== 'string' ||
      !UUID_RE.test(manifest.source.installationId)
    ) {
      errors.push('manifest.source.installationId must be a valid UUID');
    }
    if (typeof manifest.source.mode !== 'string' || !ARCHIVE_MODES.has(manifest.source.mode)) {
      errors.push(
        'manifest.source.mode must be one of self_hosted, managed_dedicated, managed_shared',
      );
    }
    if (
      typeof manifest.source.coreVersion !== 'string' ||
      !SEMVER_RE.test(manifest.source.coreVersion)
    ) {
      errors.push('manifest.source.coreVersion must be a valid semver string');
    }
    if (
      typeof manifest.source.schemaVersion !== 'string' ||
      manifest.source.schemaVersion.length < 1
    ) {
      errors.push('manifest.source.schemaVersion must be a non-empty string');
    }
  } else {
    errors.push('manifest.source must be an object');
  }

  if (typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt))) {
    errors.push('manifest.createdAt must be a valid ISO date-time string');
  }
  if (
    typeof manifest.formatVersion !== 'string' ||
    !FORMAT_VERSION_RE.test(manifest.formatVersion)
  ) {
    errors.push('manifest.formatVersion must match ^\\d+\\.\\d+\\.\\d+$');
  }

  if (!Array.isArray(manifest.recordSets) || manifest.recordSets.length < 1) {
    errors.push('manifest.recordSets must be a non-empty array');
  } else {
    const seenPaths = new Set<string>();
    manifest.recordSets.forEach((entry, index) => {
      const prefix = `manifest.recordSets[${index}]`;
      if (!isPlainObject(entry)) {
        errors.push(`${prefix} must be an object`);
        return;
      }
      checkAllowedKeys(entry, RECORD_SET_KEYS, prefix, errors);
      if (typeof entry.path !== 'string' || !RECORD_SET_PATH_RE.test(entry.path)) {
        errors.push(`${prefix}.path must match ^records/[a-z0-9][a-z0-9-]*\\.jsonl$`);
      } else if (seenPaths.has(entry.path)) {
        errors.push(`${prefix}.path duplicates "${entry.path}"`);
      } else {
        seenPaths.add(entry.path);
      }
      if (!isNonNegativeInt(entry.count)) {
        errors.push(`${prefix}.count must be a non-negative integer`);
      }
      if (typeof entry.sha256 !== 'string' || !SHA256_PREF_RE.test(entry.sha256)) {
        errors.push(`${prefix}.sha256 must match ^sha256:[0-9a-f]{64}$`);
      }
    });
  }

  if (!isNonNegativeInt(manifest.blobCount)) {
    errors.push('manifest.blobCount must be a non-negative integer');
  }
  if (!isNonNegativeInt(manifest.blobBytes)) {
    errors.push('manifest.blobBytes must be a non-negative integer');
  }
  if (
    typeof manifest.checksumsDigest !== 'string' ||
    !SHA256_PREF_RE.test(manifest.checksumsDigest)
  ) {
    errors.push('manifest.checksumsDigest must match ^sha256:[0-9a-f]{64}$');
  }
  if (!isNonNegativeInt(manifest.secretReferenceCount)) {
    errors.push('manifest.secretReferenceCount must be a non-negative integer');
  }
  if (!isNonNegativeInt(manifest.commercialStateCount)) {
    errors.push('manifest.commercialStateCount must be a non-negative integer');
  }

  return { ok: errors.length === 0, errors };
}

export function signManifest(
  manifest: ArchiveManifest,
  signingKey: string,
  keyId = 'default',
): ArchiveSignature {
  const digest = createHmac('sha256', signingKey)
    .update(canonicalizeJson(manifest))
    .digest('hex');
  return {
    algorithm: 'hmac-sha256',
    keyId,
    signature: `sha256:${digest}`,
  };
}

export function verifyManifestSignature(
  manifest: ArchiveManifest,
  signature: ArchiveSignature | undefined,
  signingKey: string,
): boolean {
  if (!signature || signature.algorithm !== 'hmac-sha256') return false;
  const expected = signManifest(manifest, signingKey, signature.keyId).signature;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.signature, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function detectRawSecretValues(
  value: unknown,
  path = 'root',
  findings: string[] = [],
): string[] {
  if (typeof value === 'string') {
    for (const pattern of SECRET_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        findings.push(`${path}: matches raw secret pattern`);
        break;
      }
    }
    return findings;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => detectRawSecretValues(item, `${path}[${index}]`, findings));
    return findings;
  }
  if (isPlainObject(value)) {
    for (const [key, entryValue] of Object.entries(value)) {
      const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
      if (
        FORBIDDEN_SECRET_KEYS.has(normalized) &&
        entryValue !== null &&
        entryValue !== undefined &&
        entryValue !== ''
      ) {
        findings.push(`${path}.${key}: forbidden secret field contains a value`);
      } else {
        detectRawSecretValues(entryValue, `${path}.${key}`, findings);
      }
    }
  }
  return findings;
}

export function validateSecretReferences(refs: readonly SecretReference[]): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const [index, ref] of refs.entries()) {
    const prefix = `secretReferences[${index}]`;
    if (!ref.referenceId || typeof ref.referenceId !== 'string') {
      errors.push(`${prefix}.referenceId must be a non-empty string`);
    } else if (seen.has(ref.referenceId)) {
      errors.push(`${prefix}.referenceId duplicates "${ref.referenceId}"`);
    } else {
      seen.add(ref.referenceId);
    }
    if (!ref.kind || !ref.resupplyMethod || !ref.requiredBefore) {
      errors.push(`${prefix} must include kind, resupplyMethod, and requiredBefore`);
    }
    const secretFindings = detectRawSecretValues(ref, prefix);
    errors.push(...secretFindings);
  }
  return { ok: errors.length === 0, errors };
}
