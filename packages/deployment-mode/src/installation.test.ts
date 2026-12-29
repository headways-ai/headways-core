import { readFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, test } from 'vitest';
import {
  assertInstallationModeImmutable,
  InstallationModeError,
  loadInstallationMode,
} from './installation';
import {
  loadInstallationManifest,
  parseInstallationManifest,
  type InstallationMode,
} from './manifest';

type FixtureManifest = {
  apiVersion: string;
  kind: string;
  metadata: { name: string };
  spec: {
    mode: InstallationMode;
    release: { version: string; manifestDigest: string };
    organization?: { id: string; slug: string; name: string };
    identity: {
      localAccounts: boolean;
      oidc: { issuer: string; clientIdSecretRef: string };
    };
    domains: { app: string; api: string };
    storage: {
      region: string;
      postgresSecretRef: string;
      objectBucket: string;
      encryptionKeyRef: string;
    };
    network: { vpc: string; outboundPolicy: string };
    providers: {
      modelCredentialSecretRefs: string[];
      connectorCredentialSecretRefs: string[];
      emailSecretRef: string;
    };
    observability: { otlpEndpoint: string; authSecretRef: string };
    backup: { bucket: string; schedule: string };
    controlPlane: Record<string, string> | null;
  };
};

function manifest(): FixtureManifest {
  return {
    apiVersion: 'deployment.headways.dev/v1',
    kind: 'HeadwaysInstallation',
    metadata: { name: 'acme-headways' },
    spec: {
      mode: 'self_hosted',
      release: {
        version: '1.0.0',
        manifestDigest: `sha256:${'a'.repeat(64)}`,
      },
      organization: {
        id: '39d44312-2caf-4d17-aaf2-a83b41444cee',
        slug: 'acme',
        name: 'Acme',
      },
      identity: {
        localAccounts: true,
        oidc: { issuer: 'https://id.example.com', clientIdSecretRef: 'oidc-client' },
      },
      domains: { app: 'headways.example.com', api: 'api.headways.example.com' },
      storage: {
        region: 'us-central1',
        postgresSecretRef: 'headways-postgres',
        objectBucket: 'acme-headways-files',
        encryptionKeyRef: 'projects/example/locations/us/keyRings/headways/cryptoKeys/data',
      },
      network: {
        vpc: 'projects/example/global/networks/headways',
        outboundPolicy: 'deny-by-default',
      },
      providers: {
        modelCredentialSecretRefs: [],
        connectorCredentialSecretRefs: [],
        emailSecretRef: 'smtp',
      },
      observability: {
        otlpEndpoint: 'https://otel.example.com',
        authSecretRef: 'otel-auth',
      },
      backup: { bucket: 'acme-headways-backups', schedule: '0 3 * * *' },
      controlPlane: null,
    },
  };
}

test('loads and validates a self-hosted installation manifest from YAML or an object', () => {
  const parsed = loadInstallationManifest(stringify(manifest()));
  expect(parsed.spec.mode).toBe('self_hosted');
  expect(parseInstallationManifest(manifest()).spec.organization?.slug).toBe('acme');
});

test('requires one organization for single-organization modes and a control plane only for managed_shared', () => {
  const shared = manifest();
  shared.spec.mode = 'managed_shared';
  delete (shared.spec as Partial<typeof shared.spec>).organization;
  shared.spec.controlPlane = {
    contractVersion: '1.0.0',
    workloadIdentity:
      'principal://iam.googleapis.com/projects/example/locations/global/workloadIdentityPools/headways/subject/control-plane',
    managementAudience: 'https://management.example.test',
  };
  expect(parseInstallationManifest(shared).spec.controlPlane).not.toBeNull();

  const withoutOrganization = manifest();
  delete (withoutOrganization.spec as Partial<typeof withoutOrganization.spec>).organization;
  expect(() => parseInstallationManifest(withoutOrganization)).toThrow();
  expect(() => parseInstallationManifest(shared)).not.toThrow();

  const sharedWithOrganization = structuredClone(shared);
  sharedWithOrganization.spec.organization = manifest().spec.organization;
  expect(() => parseInstallationManifest(sharedWithOrganization)).toThrow();

  const sharedWithoutControlPlane = structuredClone(shared);
  sharedWithoutControlPlane.spec.controlPlane = null;
  expect(() => parseInstallationManifest(sharedWithoutControlPlane)).toThrow();

  const singleWithControlPlane = manifest();
  singleWithControlPlane.spec.controlPlane = shared.spec.controlPlane;
  expect(() => parseInstallationManifest(singleWithControlPlane)).toThrow();
});

test('rejects unknown fields, wrong API versions, wrong outbound policy, and malformed references', () => {
  const unknown = manifest();
  Object.assign(unknown.spec, { extra: true });
  expect(() => parseInstallationManifest(unknown)).toThrow();

  expect(() =>
    parseInstallationManifest({ ...manifest(), apiVersion: 'deployment.headways.dev/v2' }),
  ).toThrow();

  const openNetwork = manifest();
  openNetwork.spec.network.outboundPolicy = 'allow-all';
  expect(() => parseInstallationManifest(openNetwork)).toThrow();

  const badDigest = manifest();
  badDigest.spec.release.manifestDigest = 'latest';
  expect(() => parseInstallationManifest(badDigest)).toThrow();

  const badOidc = manifest();
  badOidc.spec.identity.oidc.issuer = 'not-a-url';
  expect(() => parseInstallationManifest(badOidc)).toThrow();
});

test('loads the immutable mode from the installation row and rejects a changed manifest mode', () => {
  const fromManifest = loadInstallationMode({ storedMode: null, manifest: manifest() });
  expect(fromManifest.mode).toBe('self_hosted');
  expect(fromManifest.initialized).toBe(true);

  const fromStored = loadInstallationMode({ storedMode: 'self_hosted', manifest: manifest() });
  expect(fromStored.mode).toBe('self_hosted');
  expect(fromStored.initialized).toBe(false);

  expect(() =>
    loadInstallationMode({ storedMode: 'managed_shared', manifest: manifest() }),
  ).toThrow(InstallationModeError);

  try {
    loadInstallationMode({ storedMode: 'managed_shared', manifest: manifest() });
  } catch (error) {
    expect((error as InstallationModeError).code).toBe('MODE_IMMUTABLE');
  }

  expect(assertInstallationModeImmutable(null, 'self_hosted')).toBe('self_hosted');
  expect(assertInstallationModeImmutable('self_hosted', 'self_hosted')).toBe('self_hosted');
  expect(() => assertInstallationModeImmutable('self_hosted', 'managed_shared')).toThrow(
    InstallationModeError,
  );
});

test('ships the explicit-mode Installation/BootstrapClaim migration in the fresh Core baseline', () => {
  const root = new URL('../../db/prisma/', import.meta.url);
  const schema = readFileSync(new URL('schema.prisma', root), 'utf8');
  const migration = readFileSync(
    new URL('migrations/20261226090000_installation_bootstrap_claims/migration.sql', root),
    'utf8',
  );
  const baseline = readFileSync(
    new URL('migrations/20261225000000_core_database_baseline/migration.sql', root),
    'utf8',
  );

  expect(schema).toContain('model Installation {');
  expect(schema).toContain('model BootstrapClaim {');
  expect(schema).toContain('@@map("installations")');
  expect(schema).toContain('@@map("bootstrap_claims")');
  expect(schema).toMatch(/model Installation \{[\s\S]*?mode\s+InstallationMode\s+@map\("mode"\)/);

  expect(migration).toContain('CREATE TABLE "installations"');
  expect(migration).toContain('CREATE TABLE "bootstrap_claims"');
  expect(migration).not.toContain('INSERT INTO "installations"');
  expect(migration).not.toContain('WHERE EXISTS (SELECT 1 FROM "organizations")');
  expect(baseline).toContain('CREATE TABLE "organizations"');
  expect(baseline).not.toContain('CREATE TABLE "installations"');
});
