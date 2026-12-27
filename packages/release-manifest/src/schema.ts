import { createHash } from 'node:crypto';

export const RELEASE_MANIFEST_API_VERSION = 'release.headways.dev/v1' as const;
export const ROLLOUT_STAGES = [
  'preflight',
  'backup',
  'infrastructure',
  'schema-expand',
  'control-plane',
  'data-plane',
  'schema-contract',
  'verify',
] as const;

export type RolloutStage = (typeof ROLLOUT_STAGES)[number];
export type MigrationPhase = 'expand' | 'contract';

export type ReleaseReference = {
  version: string;
  tag: string;
  sourceCommit: string;
  authorizedAt: string;
  strategyCommit: string;
  strategyDigest: string;
};

export type ReleaseContracts = {
  schema: string;
  deployment: string;
  controlPlane: string;
  extensionApi: string;
  archive: string;
};

export type ComponentReuse = {
  releaseTag: string;
  sourceCommit: string;
  manifestDigest: string;
};

export type ReleaseComponent = {
  name: string;
  changed: boolean;
  image: string;
  sourcePath: string;
  sbom: string;
  provenance: string;
  reusedFrom?: ComponentReuse;
};

export type ReleaseMigration = {
  id: string;
  phase: MigrationPhase;
};

export type ReleaseInfrastructure = {
  name: string;
  moduleDigest: string;
};

export type ReleaseRecovery = {
  guide: string;
  rollbackCompatible: string[];
};

export type ReleaseManifest = {
  apiVersion: typeof RELEASE_MANIFEST_API_VERSION;
  release: ReleaseReference;
  contracts: ReleaseContracts;
  components: ReleaseComponent[];
  migrations: ReleaseMigration[];
  infrastructure: ReleaseInfrastructure[];
  rollout: RolloutStage[];
  recovery: ReleaseRecovery;
};

export type ReleaseSignature = {
  algorithm: 'ed25519';
  keyId: string;
  value: string;
};

export type SignedReleaseManifest = {
  manifest: ReleaseManifest;
  digest: string;
  signature: ReleaseSignature;
};

export type ReleaseManifestErrorCode =
  | 'INVALID_TYPE'
  | 'INVALID_VALUE'
  | 'UNKNOWN_FIELD'
  | 'UNEXPECTED_COMPONENT_CHANGE'
  | 'UNCHANGED_COMPONENT_DIFFERS'
  | 'UNCHANGED_COMPONENT_PROVENANCE_REQUIRED'
  | 'ROLLOUT_ORDER_INVALID'
  | 'DIGEST_MISMATCH'
  | 'SIGNATURE_INVALID'
  | 'SIGNATURE_ALGORITHM_UNSUPPORTED'
  | 'UNTRUSTED_SIGNING_KEY'
  | 'CONTRACT_MAJOR_MISMATCH'
  | 'CONTRACT_VERSION_INCOMPATIBLE'
  | 'CURRENT_RELEASE_NOT_ROLLBACK_COMPATIBLE';

export class ReleaseManifestError extends Error {
  readonly code: ReleaseManifestErrorCode;
  readonly path: string;

  constructor(code: ReleaseManifestErrorCode, path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'ReleaseManifestError';
    this.code = code;
    this.path = path;
  }
}

const COMMIT = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const TAG = /^v\d+\.\d+\.\d+(?:-hotfix\.\d+)?$/;
const VERSION = /^\d+\.\d+\.\d+(?:-hotfix\.\d+)?$/;
const CONTRACT_VERSION = /^\d+(?:\.\d+){1,2}(?:-[0-9A-Za-z.-]+)?$/;
const IMAGE_DIGEST = /@sha256:[0-9a-f]{64}$/;

function invalid(
  path: string,
  message: string,
  code: ReleaseManifestErrorCode = 'INVALID_VALUE',
): never {
  throw new ReleaseManifestError(code, path, message);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(path, 'expected an object', 'INVALID_TYPE');
  }
  return value as Record<string, unknown>;
}

function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(path, 'expected an array', 'INVALID_TYPE');
  return value;
}

function keys(value: Record<string, unknown>, path: string, allowed: readonly string[]) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) invalid(`${path}.${key}`, 'unknown field', 'UNKNOWN_FIELD');
  }
}

function text(value: unknown, path: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || value.length === 0) {
    invalid(path, 'expected a non-empty string', 'INVALID_TYPE');
  }
  if (pattern && !pattern.test(value)) invalid(path, 'value does not match the required format');
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') invalid(path, 'expected a boolean', 'INVALID_TYPE');
  return value;
}

function stringArray(value: unknown, path: string, pattern?: RegExp): string[] {
  return array(value, path).map((entry, index) => text(entry, `${path}[${index}]`, pattern));
}

function validateRelease(value: unknown, path: string): void {
  const release = record(value, path);
  keys(release, path, [
    'version',
    'tag',
    'sourceCommit',
    'authorizedAt',
    'strategyCommit',
    'strategyDigest',
  ]);
  const version = text(release.version, `${path}.version`, VERSION);
  const tag = text(release.tag, `${path}.tag`, TAG);
  if (tag.slice(1) !== version) invalid(`${path}.tag`, 'tag must name the release version');
  text(release.sourceCommit, `${path}.sourceCommit`, COMMIT);
  text(release.strategyCommit, `${path}.strategyCommit`, COMMIT);
  text(release.strategyDigest, `${path}.strategyDigest`, DIGEST);
  const authorizedAt = text(release.authorizedAt, `${path}.authorizedAt`);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(authorizedAt) ||
    Number.isNaN(Date.parse(authorizedAt))
  ) {
    invalid(`${path}.authorizedAt`, 'expected an ISO-8601 UTC timestamp');
  }
}

function validateContracts(value: unknown, path: string): void {
  const contract = record(value, path);
  const names = ['schema', 'deployment', 'controlPlane', 'extensionApi', 'archive'] as const;
  keys(contract, path, names);
  for (const name of names) {
    text(contract[name], `${path}.${name}`, CONTRACT_VERSION);
  }
}

function validateComponents(value: unknown, path: string): void {
  const components = array(value, path);
  if (components.length === 0) invalid(path, 'at least one component is required');
  const names = new Set<string>();
  for (const [index, raw] of components.entries()) {
    const componentPath = `${path}[${index}]`;
    const component = record(raw, componentPath);
    keys(component, componentPath, [
      'name',
      'changed',
      'image',
      'sourcePath',
      'sbom',
      'provenance',
      'reusedFrom',
    ]);
    const name = text(component.name, `${componentPath}.name`);
    if (names.has(name)) invalid(`${componentPath}.name`, `duplicate component: ${name}`);
    names.add(name);
    const changed = boolean(component.changed, `${componentPath}.changed`);
    text(component.image, `${componentPath}.image`, IMAGE_DIGEST);
    const sourcePath = text(component.sourcePath, `${componentPath}.sourcePath`);
    if (sourcePath.startsWith('/') || sourcePath.split('/').includes('..')) {
      invalid(`${componentPath}.sourcePath`, 'sourcePath must be repository-relative');
    }
    text(component.sbom, `${componentPath}.sbom`);
    text(component.provenance, `${componentPath}.provenance`);
    if (component.reusedFrom !== undefined) {
      const reusePath = `${componentPath}.reusedFrom`;
      const reuse = record(component.reusedFrom, reusePath);
      keys(reuse, reusePath, ['releaseTag', 'sourceCommit', 'manifestDigest']);
      text(reuse.releaseTag, `${reusePath}.releaseTag`, TAG);
      text(reuse.sourceCommit, `${reusePath}.sourceCommit`, COMMIT);
      text(reuse.manifestDigest, `${reusePath}.manifestDigest`, DIGEST);
    }
    if (changed && component.reusedFrom !== undefined) {
      invalid(
        `${componentPath}.reusedFrom`,
        'a changed component cannot claim reuse of a prior artifact',
        'UNEXPECTED_COMPONENT_CHANGE',
      );
    }
    if (!changed && component.reusedFrom === undefined) {
      invalid(
        `${componentPath}.reusedFrom`,
        'an unchanged component must name its prior release provenance',
        'UNCHANGED_COMPONENT_PROVENANCE_REQUIRED',
      );
    }
  }
}

function validateMigrations(value: unknown, path: string): void {
  const ids = new Set<string>();
  for (const [index, raw] of array(value, path).entries()) {
    const migrationPath = `${path}[${index}]`;
    const migration = record(raw, migrationPath);
    keys(migration, migrationPath, ['id', 'phase']);
    const id = text(migration.id, `${migrationPath}.id`);
    if (ids.has(id)) invalid(`${migrationPath}.id`, `duplicate migration: ${id}`);
    ids.add(id);
    if (migration.phase !== 'expand' && migration.phase !== 'contract') {
      invalid(`${migrationPath}.phase`, 'expected expand or contract');
    }
  }
}

function validateInfrastructure(value: unknown, path: string): void {
  const names = new Set<string>();
  for (const [index, raw] of array(value, path).entries()) {
    const infrastructurePath = `${path}[${index}]`;
    const infrastructure = record(raw, infrastructurePath);
    keys(infrastructure, infrastructurePath, ['name', 'moduleDigest']);
    const name = text(infrastructure.name, `${infrastructurePath}.name`);
    if (names.has(name)) invalid(`${infrastructurePath}.name`, `duplicate infrastructure: ${name}`);
    names.add(name);
    text(infrastructure.moduleDigest, `${infrastructurePath}.moduleDigest`, DIGEST);
  }
}

export function assertRolloutOrder(rollout: readonly string[]): asserts rollout is RolloutStage[] {
  if (rollout.length === 0)
    invalid('rollout', 'at least one rollout stage is required', 'ROLLOUT_ORDER_INVALID');
  const seen = new Set<string>();
  let lastIndex = -1;
  for (const [index, stage] of rollout.entries()) {
    const stageIndex = ROLLOUT_STAGES.indexOf(stage as RolloutStage);
    if (stageIndex === -1 || seen.has(stage)) {
      invalid(`rollout[${index}]`, `invalid or repeated stage: ${stage}`, 'ROLLOUT_ORDER_INVALID');
    }
    if (stageIndex <= lastIndex) {
      invalid(`rollout[${index}]`, `stage ${stage} is out of order`, 'ROLLOUT_ORDER_INVALID');
    }
    seen.add(stage);
    lastIndex = stageIndex;
  }
}

function validateRecovery(value: unknown, path: string): void {
  const recovery = record(value, path);
  keys(recovery, path, ['guide', 'rollbackCompatible']);
  text(recovery.guide, `${path}.guide`);
  const versions = stringArray(recovery.rollbackCompatible, `${path}.rollbackCompatible`, VERSION);
  if (new Set(versions).size !== versions.length) {
    invalid(`${path}.rollbackCompatible`, 'rollback-compatible versions must be unique');
  }
}

export function parseReleaseManifest(value: unknown): ReleaseManifest {
  const manifest = record(value, '$');
  keys(manifest, '$', [
    'apiVersion',
    'release',
    'contracts',
    'components',
    'migrations',
    'infrastructure',
    'rollout',
    'recovery',
  ]);
  if (manifest.apiVersion !== RELEASE_MANIFEST_API_VERSION) {
    invalid('$.apiVersion', `expected ${RELEASE_MANIFEST_API_VERSION}`);
  }
  validateRelease(manifest.release, '$.release');
  validateContracts(manifest.contracts, '$.contracts');
  validateComponents(manifest.components, '$.components');
  validateMigrations(manifest.migrations, '$.migrations');
  validateInfrastructure(manifest.infrastructure, '$.infrastructure');
  if (!Array.isArray(manifest.rollout)) invalid('$.rollout', 'expected an array', 'INVALID_TYPE');
  assertRolloutOrder(manifest.rollout as string[]);
  validateRecovery(manifest.recovery, '$.recovery');
  return value as ReleaseManifest;
}

function canonicalValue(value: unknown, path: string): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid(path, 'non-finite numbers are not canonical JSON');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry, index) => canonicalValue(entry, `${path}[${index}]`)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalValue(entry, `${path}.${key}`)}`)
      .join(',')}}`;
  }
  invalid(path, 'value is not JSON');
}

export function canonicalJson(value: unknown): string {
  return canonicalValue(value, '$');
}

export function digestManifest(manifest: ReleaseManifest): string {
  return `sha256:${createHash('sha256').update(canonicalJson(manifest)).digest('hex')}`;
}

export function releaseManifestSignaturePayload(
  manifest: ReleaseManifest,
  digest = digestManifest(manifest),
) {
  return Buffer.from(
    `${RELEASE_MANIFEST_API_VERSION}\n${digest}\n${canonicalJson(manifest)}`,
    'utf8',
  );
}
