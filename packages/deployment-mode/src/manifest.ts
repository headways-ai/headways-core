import { parse } from 'yaml';

export const INSTALLATION_API_VERSION = 'deployment.headways.dev/v1' as const;
export const INSTALLATION_KIND = 'HeadwaysInstallation' as const;

export type InstallationMode = 'self_hosted' | 'managed_dedicated' | 'managed_shared';

export type InstallationManifest = {
  apiVersion: typeof INSTALLATION_API_VERSION;
  kind: typeof INSTALLATION_KIND;
  metadata: { name: string };
  spec: {
    mode: InstallationMode;
    release: { version: string; manifestDigest: string };
    organization?: { id: string; slug: string; name: string };
    identity: {
      localAccounts: boolean;
      oidc?: { issuer: string; clientIdSecretRef: string };
    };
    domains: { app: string; api: string };
    storage: {
      region: string;
      postgresSecretRef: string;
      objectBucket: string;
      encryptionKeyRef: string;
    };
    network: { vpc: string; outboundPolicy: 'deny-by-default' };
    providers: {
      modelCredentialSecretRefs: string[];
      connectorCredentialSecretRefs: string[];
      emailSecretRef: string;
    };
    observability: { otlpEndpoint: string; authSecretRef: string };
    backup: { bucket: string; schedule: string };
    controlPlane: {
      contractVersion: string;
      workloadIdentity: string;
      managementAudience: string;
    } | null;
  };
};

export type InstallationManifestErrorCode =
  | 'INVALID_TYPE'
  | 'MISSING_FIELD'
  | 'UNKNOWN_FIELD'
  | 'INVALID_VALUE'
  | 'INVALID_MODE_CONFIGURATION'
  | 'INVALID_YAML';

export class InstallationManifestError extends Error {
  readonly code: InstallationManifestErrorCode;
  readonly path: string;

  constructor(code: InstallationManifestErrorCode, path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'InstallationManifestError';
    this.code = code;
    this.path = path;
  }
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const DNS_LABEL = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HOSTNAME =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/i;

type ObjectValue = Record<string, unknown>;

function invalid(
  path: string,
  message: string,
  code: InstallationManifestErrorCode = 'INVALID_VALUE',
): never {
  throw new InstallationManifestError(code, path, message);
}

function object(value: unknown, path: string): ObjectValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalid(path, 'expected an object', 'INVALID_TYPE');
  }
  return value as ObjectValue;
}

function keys(value: ObjectValue, path: string, allowed: readonly string[]) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) invalid(`${path}.${key}`, 'unknown field', 'UNKNOWN_FIELD');
  }
}

function required(value: ObjectValue, key: string, path: string): unknown {
  if (!Object.hasOwn(value, key)) invalid(`${path}.${key}`, 'field is required', 'MISSING_FIELD');
  return value[key];
}

function string(value: unknown, path: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || value.length === 0) {
    invalid(path, 'expected a non-empty string', 'INVALID_TYPE');
  }
  if (pattern && !pattern.test(value)) invalid(path, 'value does not match the required format');
  return value;
}

function httpUrl(value: unknown, path: string): string {
  const result = string(value, path);
  try {
    const url = new URL(result);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('scheme');
  } catch {
    invalid(path, 'expected an http(s) URL');
  }
  return result;
}

function stringArray(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) invalid(path, 'expected an array', 'INVALID_TYPE');
  return value.map((entry, index) => string(entry, `${path}[${index}]`));
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') invalid(path, 'expected a boolean', 'INVALID_TYPE');
  return value;
}

function validateOrganization(value: unknown): void {
  const organization = object(value, '$.spec.organization');
  keys(organization, '$.spec.organization', ['id', 'slug', 'name']);
  string(required(organization, 'id', '$.spec.organization'), '$.spec.organization.id', UUID);
  string(
    required(organization, 'slug', '$.spec.organization'),
    '$.spec.organization.slug',
    DNS_LABEL,
  );
  string(required(organization, 'name', '$.spec.organization'), '$.spec.organization.name');
}

function validateControlPlane(value: unknown): void {
  const controlPlane = object(value, '$.spec.controlPlane');
  keys(controlPlane, '$.spec.controlPlane', [
    'contractVersion',
    'workloadIdentity',
    'managementAudience',
  ]);
  string(
    required(controlPlane, 'contractVersion', '$.spec.controlPlane'),
    '$.spec.controlPlane.contractVersion',
    SEMVER,
  );
  const identity = string(
    required(controlPlane, 'workloadIdentity', '$.spec.controlPlane'),
    '$.spec.controlPlane.workloadIdentity',
  );
  if (!identity.startsWith('principal://')) {
    invalid('$.spec.controlPlane.workloadIdentity', 'expected a principal:// workload identity');
  }
  httpUrl(
    required(controlPlane, 'managementAudience', '$.spec.controlPlane'),
    '$.spec.controlPlane.managementAudience',
  );
}

function validateSpec(value: unknown): void {
  const spec = object(value, '$.spec');
  keys(spec, '$.spec', [
    'mode',
    'release',
    'organization',
    'identity',
    'domains',
    'storage',
    'network',
    'providers',
    'observability',
    'backup',
    'controlPlane',
  ]);

  const mode = required(spec, 'mode', '$.spec');
  if (mode !== 'self_hosted' && mode !== 'managed_dedicated' && mode !== 'managed_shared') {
    invalid('$.spec.mode', 'expected self_hosted, managed_dedicated, or managed_shared');
  }

  const release = object(required(spec, 'release', '$.spec'), '$.spec.release');
  keys(release, '$.spec.release', ['version', 'manifestDigest']);
  string(required(release, 'version', '$.spec.release'), '$.spec.release.version', SEMVER);
  string(
    required(release, 'manifestDigest', '$.spec.release'),
    '$.spec.release.manifestDigest',
    DIGEST,
  );

  const identity = object(required(spec, 'identity', '$.spec'), '$.spec.identity');
  keys(identity, '$.spec.identity', ['localAccounts', 'oidc']);
  boolean(required(identity, 'localAccounts', '$.spec.identity'), '$.spec.identity.localAccounts');
  if (identity.oidc !== undefined) {
    const oidc = object(identity.oidc, '$.spec.identity.oidc');
    keys(oidc, '$.spec.identity.oidc', ['issuer', 'clientIdSecretRef']);
    httpUrl(required(oidc, 'issuer', '$.spec.identity.oidc'), '$.spec.identity.oidc.issuer');
    string(
      required(oidc, 'clientIdSecretRef', '$.spec.identity.oidc'),
      '$.spec.identity.oidc.clientIdSecretRef',
    );
  }

  const domains = object(required(spec, 'domains', '$.spec'), '$.spec.domains');
  keys(domains, '$.spec.domains', ['app', 'api']);
  string(required(domains, 'app', '$.spec.domains'), '$.spec.domains.app', HOSTNAME);
  string(required(domains, 'api', '$.spec.domains'), '$.spec.domains.api', HOSTNAME);

  const storage = object(required(spec, 'storage', '$.spec'), '$.spec.storage');
  keys(storage, '$.spec.storage', [
    'region',
    'postgresSecretRef',
    'objectBucket',
    'encryptionKeyRef',
  ]);
  string(required(storage, 'region', '$.spec.storage'), '$.spec.storage.region');
  string(
    required(storage, 'postgresSecretRef', '$.spec.storage'),
    '$.spec.storage.postgresSecretRef',
  );
  string(required(storage, 'objectBucket', '$.spec.storage'), '$.spec.storage.objectBucket');
  string(
    required(storage, 'encryptionKeyRef', '$.spec.storage'),
    '$.spec.storage.encryptionKeyRef',
  );

  const network = object(required(spec, 'network', '$.spec'), '$.spec.network');
  keys(network, '$.spec.network', ['vpc', 'outboundPolicy']);
  string(required(network, 'vpc', '$.spec.network'), '$.spec.network.vpc');
  if (required(network, 'outboundPolicy', '$.spec.network') !== 'deny-by-default') {
    invalid('$.spec.network.outboundPolicy', 'expected deny-by-default');
  }

  const providers = object(required(spec, 'providers', '$.spec'), '$.spec.providers');
  keys(providers, '$.spec.providers', [
    'modelCredentialSecretRefs',
    'connectorCredentialSecretRefs',
    'emailSecretRef',
  ]);
  stringArray(
    required(providers, 'modelCredentialSecretRefs', '$.spec.providers'),
    '$.spec.providers.modelCredentialSecretRefs',
  );
  stringArray(
    required(providers, 'connectorCredentialSecretRefs', '$.spec.providers'),
    '$.spec.providers.connectorCredentialSecretRefs',
  );
  string(
    required(providers, 'emailSecretRef', '$.spec.providers'),
    '$.spec.providers.emailSecretRef',
  );

  const observability = object(required(spec, 'observability', '$.spec'), '$.spec.observability');
  keys(observability, '$.spec.observability', ['otlpEndpoint', 'authSecretRef']);
  httpUrl(
    required(observability, 'otlpEndpoint', '$.spec.observability'),
    '$.spec.observability.otlpEndpoint',
  );
  string(
    required(observability, 'authSecretRef', '$.spec.observability'),
    '$.spec.observability.authSecretRef',
  );

  const backup = object(required(spec, 'backup', '$.spec'), '$.spec.backup');
  keys(backup, '$.spec.backup', ['bucket', 'schedule']);
  string(required(backup, 'bucket', '$.spec.backup'), '$.spec.backup.bucket');
  string(required(backup, 'schedule', '$.spec.backup'), '$.spec.backup.schedule');

  const controlPlane = required(spec, 'controlPlane', '$.spec');
  if (mode === 'managed_shared') {
    if (Object.hasOwn(spec, 'organization')) {
      invalid(
        '$.spec.organization',
        'managed_shared installations must not declare a local organization',
        'INVALID_MODE_CONFIGURATION',
      );
    }
    validateControlPlane(controlPlane);
  } else {
    if (!Object.hasOwn(spec, 'organization')) {
      invalid(
        '$.spec.organization',
        `${mode} installations require one organization`,
        'INVALID_MODE_CONFIGURATION',
      );
    }
    validateOrganization(spec.organization);
    if (controlPlane !== null) {
      invalid(
        '$.spec.controlPlane',
        `${mode} installations must not configure a control plane`,
        'INVALID_MODE_CONFIGURATION',
      );
    }
  }
}

export function parseInstallationManifest(value: unknown): InstallationManifest {
  const root = object(value, '$');
  keys(root, '$', ['apiVersion', 'kind', 'metadata', 'spec']);
  if (required(root, 'apiVersion', '$') !== INSTALLATION_API_VERSION) {
    invalid('$.apiVersion', `expected ${INSTALLATION_API_VERSION}`);
  }
  if (required(root, 'kind', '$') !== INSTALLATION_KIND) {
    invalid('$.kind', `expected ${INSTALLATION_KIND}`);
  }
  const metadata = object(required(root, 'metadata', '$'), '$.metadata');
  keys(metadata, '$.metadata', ['name']);
  string(required(metadata, 'name', '$.metadata'), '$.metadata.name', DNS_LABEL);
  validateSpec(root.spec);
  return value as InstallationManifest;
}

export function loadInstallationManifest(text: string): InstallationManifest {
  try {
    return parseInstallationManifest(parse(text));
  } catch (error) {
    if (error instanceof InstallationManifestError) throw error;
    throw new InstallationManifestError(
      'INVALID_YAML',
      '$',
      error instanceof Error ? error.message : 'invalid installation manifest YAML',
    );
  }
}
