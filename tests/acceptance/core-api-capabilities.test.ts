import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCoreApiApp, startCoreApiServer } from '../../apps/api/src/app.js';
import { loadControlPlaneApiConfig } from '../../apps/api/src/config.js';
import { PrismaClient } from '../../packages/db/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const databaseUrl = process.env.CORE_API_CAPABILITIES_URL;
const strictRun = process.env.CORE_API_CAPABILITIES_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error('CORE_API_CAPABILITIES_URL is required when CORE_API_CAPABILITIES_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_api_capabilities')
  ) {
    throw new Error(
      'CORE_API_CAPABILITIES_URL must name an isolated loopback headways_core_api_capabilities database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;

const controlPlaneAudience = 'https://core-api.example.test/internal/control-plane/v1';
const controlPlaneSubject = 'synthetic-core-api-control-plane-provisioner';
const controlPlaneEmail = 'core-api-control-plane-provisioner@example.test';
const controlPlaneToken = 'synthetic-control-plane-id-token';
const hostedIdentityToken = 'synthetic-hosted-identity-id-token';
const unrelatedVerifiedEmailToken = 'synthetic-unrelated-verified-email-id-token';
const unverifiedEmailToken = 'synthetic-unverified-email-id-token';
const capabilitiesPath = '/internal/control-plane/v1/capabilities';
const runtimeSuite = 'read-only Core API capabilities over loopback HTTP and disposable PostgreSQL';

type SyntheticVerifierInput = { idToken: string; audience: string };

async function syntheticVerifier(input: SyntheticVerifierInput) {
  if (input.audience !== controlPlaneAudience) return null;
  const verifiedEmail = { email: controlPlaneEmail, emailVerified: true };
  if (input.idToken === controlPlaneToken) {
    return { subject: controlPlaneSubject, ...verifiedEmail };
  }
  if (input.idToken === hostedIdentityToken) {
    return { subject: 'synthetic-hosted-identity-sender', ...verifiedEmail };
  }
  if (input.idToken === unrelatedVerifiedEmailToken) {
    return { subject: 'synthetic-unrelated-subject', ...verifiedEmail };
  }
  if (input.idToken === unverifiedEmailToken) {
    return { subject: controlPlaneSubject, email: controlPlaneEmail, emailVerified: false };
  }
  return null;
}

const controlPlaneConfig = loadControlPlaneApiConfig({
  CONTROL_PLANE_API_ENABLED: 'true',
  CONTROL_PLANE_MANAGEMENT_AUDIENCE: controlPlaneAudience,
  CONTROL_PLANE_WORKLOAD_IDENTITY: controlPlaneSubject,
  CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL: controlPlaneEmail,
  CONTROL_PLANE_ORGANIZATION_LIMIT: '2',
});

async function waitForAddress(server: { address(): AddressInfo | string | null }) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const address = server.address();
    if (address && typeof address === 'object' && address.port > 0) return address;
    await new Promise((resolveWait) => setTimeout(resolveWait, 5));
  }
  throw new Error('Core API server did not expose a loopback address');
}

describe('Core API capabilities source boundary', () => {
  it('registers only the two health routes and the single read-only capabilities route', async () => {
    const fakePrisma = {
      $queryRaw: async () => [],
      installation: { findFirst: async () => null },
      organization: { count: async () => 0 },
    } as unknown as PrismaClient;
    const enabled = createCoreApiApp({
      prisma: fakePrisma,
      controlPlane: {
        enabled: true,
        organizationLimit: 100,
        audience: controlPlaneAudience,
        sender: { subject: controlPlaneSubject },
      },
      verifyWorkloadIdentity: async () => null,
    });
    const routes = enabled.routes
      .filter((route) => route.method !== 'ALL')
      .map((route) => `${route.method} ${route.path}`)
      .sort();
    expect(routes).toEqual([
      'GET /health',
      'GET /health/ready',
      'GET /internal/control-plane/v1/capabilities',
    ]);

    const disabled = createCoreApiApp({
      prisma: fakePrisma,
      controlPlane: { enabled: false, organizationLimit: 100 },
    });
    expect(
      disabled.routes.filter(
        (route) => route.method !== 'ALL' && route.path.startsWith('/internal/'),
      ),
    ).toEqual([]);
    const disabledResponse = await disabled.request('/internal/control-plane/v1/capabilities');
    expect(disabledResponse.status).toBe(404);
    expect(await disabledResponse.json()).toMatchObject({
      error: { code: 'CONTROL_PLANE_API_DISABLED', retryable: false },
    });
  });

  it('contains no write operation, shared-token read, hosted-identity import, or provisioning path', () => {
    const sourceDirectory = resolve(repoRoot, 'apps/api/src');
    const files = readdirSync(sourceDirectory).filter((file) => file.endsWith('.ts'));
    const sources = files.map((file) => readFileSync(resolve(sourceDirectory, file), 'utf8'));
    const combined = sources.join('\n');
    const sharedTokenEnv = ['CONTROL_PLANE', 'SERVICE', 'TOKEN'].join('_');
    expect(combined).not.toContain(sharedTokenEnv);
    expect(combined).not.toMatch(
      /\.(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/,
    );
    expect(combined).not.toMatch(/\$executeRaw|\$transaction/);
    expect(combined).not.toMatch(/\.(?:put|post|delete|patch)\s*\(/);
    expect(combined).not.toMatch(/@headways\/auth|identity-adapter|identityAdapter/);
    expect(combined).not.toMatch(/['"`]\/(?:organizations|operations|configuration)/);
  });
});

runtimeDescribe(runtimeSuite, () => {
  let prisma: PrismaClient;
  let server: ReturnType<typeof startCoreApiServer>['server'];
  let baseUrl: string;

  const installationData = {
    mode: 'managed_shared' as const,
    releaseVersion: '1.0.0',
    schemaVersion: '2026.09.0',
    deploymentContractVersion: '1.0.0',
    controlPlaneContractVersion: '1.0.0',
    archiveFormatVersion: '1.0.0',
  };

  const validHeaders = {
    'x-request-id': 'req-capabilities-runtime',
    'x-headways-contract-version': '1.0.0',
    authorization: `Bearer ${controlPlaneToken}`,
  };

  function headersWith(overrides: Record<string, string | undefined> = {}) {
    const result: Record<string, string> = { ...validHeaders };
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete result[key];
      else result[key] = value;
    }
    return result;
  }

  async function request(path: string, init: RequestInit = {}) {
    const response = await fetch(`${baseUrl}${path}`, init);
    const text = await response.text();
    let json: unknown;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    return { status: response.status, text, json: json as any };
  }

  async function cleanDatabase() {
    await prisma.organization.deleteMany();
    await prisma.user.deleteMany();
    await prisma.installation.deleteMany();
  }

  async function createProvisionedOrganization(ownerId: string, name: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId, slug: `synthetic-${randomUUID()}`, name },
      });
    });
  }

  async function seedManagedShared(activeOrganizations = 2) {
    const installation = await prisma.installation.create({ data: installationData });
    const owner = await prisma.user.create({
      data: { email: `owner-${randomUUID()}@example.test`, name: 'Synthetic Owner' },
    });
    const active = [];
    for (let index = 0; index < activeOrganizations; index += 1) {
      active.push(
        await createProvisionedOrganization(owner.id, `content-sentinel-active-${index}`),
      );
    }
    const deleted = await createProvisionedOrganization(owner.id, 'content-sentinel-deleted');
    await prisma.organization.update({
      where: { id: deleted.id },
      data: { deletedAt: new Date() },
    });
    return { installation, owner, active, deleted };
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
    const started = startCoreApiServer({
      prisma,
      controlPlane: controlPlaneConfig,
      verifyWorkloadIdentity: syntheticVerifier,
      port: 0,
      hostname: '127.0.0.1',
    });
    server = started.server;
    const address = await waitForAddress(server);
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => {
      if (!server.listening) {
        resolveClose();
        return;
      }
      server.close(() => resolveClose());
    });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanDatabase();
  });

  it('serves liveness and scoped PostgreSQL readiness over real HTTP', async () => {
    const live = await request('/health');
    expect(live.status).toBe(200);
    expect(live.json).toEqual({ status: 'ok' });

    const ready = await request('/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.json).toEqual({
      status: 'ready',
      scope: 'core-api-capabilities',
      database: 'ok',
    });
    expect(Object.keys(ready.json).sort()).toEqual(['database', 'scope', 'status']);
    expect(ready.text).not.toMatch(/runtime|worker|release|object.?storage/i);
  });

  it('returns real installation metadata, the non-deleted organization count, and capacity over HTTP', async () => {
    const seeded = await seedManagedShared(2);
    const res = await request(capabilitiesPath, { headers: headersWith() });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      installationId: seeded.installation.id,
      mode: 'managed_shared',
      coreVersion: '1.0.0',
      schemaVersion: '2026.09.0',
      contractVersions: ['1.0.0'],
      archiveFormatVersions: ['1.0.0'],
      capacity: { organizationLimit: 2, organizationCount: 2, acceptingPlacements: false },
      health: 'ready',
    });
    expect(res.text).not.toContain('content-sentinel');
    expect(res.text).not.toContain(seeded.owner.email);

    await prisma.organization.delete({ where: { id: seeded.active[0]!.id } });
    const afterRemoval = await request(capabilitiesPath, { headers: headersWith() });
    expect(afterRemoval.status).toBe(200);
    expect(afterRemoval.json.capacity).toEqual({
      organizationLimit: 2,
      organizationCount: 1,
      acceptingPlacements: true,
    });
  });

  it('enforces request id, contract version, and verified control-plane identity over HTTP', async () => {
    await seedManagedShared();

    const missingRequestId = await request(capabilitiesPath, {
      headers: headersWith({ 'x-request-id': undefined }),
    });
    expect(missingRequestId.status).toBe(400);
    expect(missingRequestId.json.error).toMatchObject({
      code: 'REQUEST_ID_REQUIRED',
      retryable: false,
    });
    expect(typeof missingRequestId.json.error.requestId).toBe('string');

    const unsupported = await request(capabilitiesPath, {
      headers: headersWith({ 'x-headways-contract-version': '2.0.0' }),
    });
    expect(unsupported.status).toBe(400);
    expect(unsupported.json.error).toEqual({
      code: 'CONTRACT_VERSION_UNSUPPORTED',
      message: 'control-plane contract 2.0.0 is not supported',
      requestId: 'req-capabilities-runtime',
      retryable: false,
      compatibleVersions: ['1.0.0'],
    });

    for (const authorization of [undefined, 'Bearer ', 'Basic synthetic']) {
      const res = await request(capabilitiesPath, {
        headers: headersWith({ authorization }),
      });
      expect(res.status).toBe(401);
      expect(res.json.error.code).toBe('UNAUTHORIZED');
    }

    for (const token of [
      hostedIdentityToken,
      unrelatedVerifiedEmailToken,
      unverifiedEmailToken,
      'synthetic-unknown-token',
    ]) {
      const res = await request(capabilitiesPath, {
        headers: headersWith({ authorization: `Bearer ${token}` }),
      });
      expect(res.status).toBe(401);
      expect(res.text).not.toContain(token);
      expect(res.json.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('serves only managed_shared installations and fails closed on missing installation state', async () => {
    const seeded = await seedManagedShared();
    await prisma.installation.update({
      where: { id: seeded.installation.id },
      data: { mode: 'self_hosted' },
    });
    const selfHosted = await request(capabilitiesPath, { headers: headersWith() });
    expect(selfHosted.status).toBe(403);
    expect(selfHosted.json.error.code).toBe('INSTALLATION_MODE_FORBIDDEN');

    await prisma.installation.update({
      where: { id: seeded.installation.id },
      data: { mode: 'managed_dedicated' },
    });
    const dedicated = await request(capabilitiesPath, { headers: headersWith() });
    expect(dedicated.status).toBe(403);
    expect(dedicated.json.error.code).toBe('INSTALLATION_MODE_FORBIDDEN');

    await prisma.installation.update({
      where: { id: seeded.installation.id },
      data: { mode: 'managed_shared' },
    });
    const restored = await request(capabilitiesPath, { headers: headersWith() });
    expect(restored.status).toBe(200);

    await prisma.installation.deleteMany();
    const missing = await request(capabilitiesPath, { headers: headersWith() });
    expect(missing.status).toBe(503);
    expect(missing.json.error.code).toBe('INSTALLATION_MODE_UNAVAILABLE');
  });

  it('exposes no provisioning, configuration, or other write route and leaves database state unchanged', async () => {
    const seeded = await seedManagedShared();
    const snapshot = async () =>
      JSON.stringify({
        installations: await prisma.installation.findMany({ orderBy: { id: 'asc' } }),
        organizations: await prisma.organization.findMany({ orderBy: { id: 'asc' } }),
        users: await prisma.user.findMany({ orderBy: { id: 'asc' } }),
        members: await prisma.orgMember.findMany({ orderBy: { id: 'asc' } }),
        claims: await prisma.bootstrapClaim.findMany({ orderBy: { id: 'asc' } }),
        sessions: await prisma.session.findMany({ orderBy: { id: 'asc' } }),
        invitations: await prisma.invitation.findMany({ orderBy: { id: 'asc' } }),
      });
    const before = await snapshot();
    const organizationId = seeded.active[0]!.id;
    const operationId = randomUUID();

    async function absent(method: string, path: string, body?: unknown) {
      const res = await request(path, {
        method,
        headers: headersWith(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      expect(res.status).toBe(404);
    }

    await absent('GET', `/internal/control-plane/v1/organizations/${organizationId}`);
    await absent('POST', `/internal/control-plane/v1/organizations/${organizationId}`);
    await absent('PUT', `/internal/control-plane/v1/organizations/${randomUUID()}`, {
      operationId,
      organizationId: randomUUID(),
      slug: 'synthetic-absent',
      name: 'Synthetic Absent',
      bootstrap: {
        claimExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        authorizedOwnerEmail: 'owner@example.test',
      },
      expected: { coreVersion: '1.0.0', schemaVersion: '2026.09.0' },
    });
    await absent('GET', `/internal/control-plane/v1/operations/${operationId}`);
    await absent('POST', `/internal/control-plane/v1/operations/${operationId}/reconcile`, {
      operationId,
      desiredState: 'ready',
    });
    await absent(
      'DELETE',
      `/internal/control-plane/v1/organizations/${organizationId}?operationId=${operationId}`,
    );
    await absent(
      'PUT',
      `/internal/control-plane/v1/organizations/${organizationId}/configuration/feature`,
      {
        operationId,
        rolloutId: randomUUID(),
        audienceDigest: 'sha256:00',
        value: true,
        effectiveAt: new Date().toISOString(),
      },
    );
    await absent('POST', capabilitiesPath);
    await absent('GET', '/v1/me');
    await absent('POST', '/v1/bootstrap');
    await absent('GET', '/api/auth/session');

    expect(await snapshot()).toBe(before);
  });

  it('serves capabilities through a SELECT-only PostgreSQL role', async () => {
    const seeded = await seedManagedShared();
    const url = new URL(disposableUrl!);
    const role = `headways_core_api_ro_${randomBytes(4).toString('hex')}`;
    const password = randomBytes(16).toString('hex');
    await prisma.$executeRawUnsafe(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}'`);
    await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await prisma.$executeRawUnsafe(`GRANT SELECT ON "installations", "organizations" TO "${role}"`);
    const readOnlyUrl = `postgresql://${role}:${password}@${url.host}${url.pathname}`;
    const readOnlyPrisma = new PrismaClient({ datasourceUrl: readOnlyUrl });
    try {
      const privileges = await readOnlyPrisma.$queryRaw`
        SELECT has_table_privilege(current_user, 'organizations', 'SELECT') AS can_select,
               has_table_privilege(current_user, 'organizations', 'INSERT') AS can_insert,
               has_table_privilege(current_user, 'installations', 'UPDATE') AS can_update`;
      expect(privileges).toEqual([{ can_select: true, can_insert: false, can_update: false }]);

      const readOnlyServer = startCoreApiServer({
        prisma: readOnlyPrisma,
        controlPlane: controlPlaneConfig,
        verifyWorkloadIdentity: syntheticVerifier,
        port: 0,
        hostname: '127.0.0.1',
      });
      try {
        const address = await waitForAddress(readOnlyServer.server);
        const response = await fetch(`http://127.0.0.1:${address.port}${capabilitiesPath}`, {
          headers: headersWith(),
        });
        expect(response.status).toBe(200);
        expect((await response.json()).installationId).toBe(seeded.installation.id);
      } finally {
        await new Promise<void>((resolveClose) => {
          if (!readOnlyServer.server.listening) {
            resolveClose();
            return;
          }
          readOnlyServer.server.close(() => resolveClose());
        });
      }
    } finally {
      await readOnlyPrisma.$disconnect();
    }
  });

  it('fails closed when the required PostgreSQL database is unreachable', async () => {
    const unreachablePrisma = new PrismaClient({
      datasourceUrl:
        'postgresql://synthetic:synthetic@127.0.0.1:1/headways_core_api_capabilities?connect_timeout=1',
    });
    const unreachable = startCoreApiServer({
      prisma: unreachablePrisma,
      controlPlane: controlPlaneConfig,
      verifyWorkloadIdentity: syntheticVerifier,
      port: 0,
      hostname: '127.0.0.1',
    });
    try {
      const address = await waitForAddress(unreachable.server);
      const unreachableBase = `http://127.0.0.1:${address.port}`;
      const live = await fetch(`${unreachableBase}/health`);
      expect(live.status).toBe(200);
      const ready = await fetch(`${unreachableBase}/health/ready`);
      expect(ready.status).toBe(503);
      expect(await ready.json()).toEqual({
        status: 'unready',
        scope: 'core-api-capabilities',
        database: 'down',
      });
      const capabilities = await fetch(`${unreachableBase}${capabilitiesPath}`, {
        headers: headersWith(),
      });
      expect(capabilities.status).toBe(503);
      const text = await capabilities.text();
      expect(text).not.toContain('synthetic:synthetic');
      expect(JSON.parse(text).error.code).toBe('INSTALLATION_MODE_UNAVAILABLE');
    } finally {
      await new Promise<void>((resolveClose) => {
        if (!unreachable.server.listening) {
          resolveClose();
          return;
        }
        unreachable.server.close(() => resolveClose());
      });
      await unreachablePrisma.$disconnect().catch(() => undefined);
    }
  });

  const cloudEntry = process.env.CORE_API_CAPABILITIES_CLOUD_ENTRY;
  if (cloudEntry) {
    type CloudControlPlaneClientModule = {
      createControlPlaneClient(options: {
        baseUrl: string;
        workloadIdentityToken: () => string | Promise<string>;
        fetch?: (input: string, init?: RequestInit) => Promise<Response>;
        requestId?: () => string;
      }): { getCapabilities(): Promise<unknown> };
    };

    describe('Cloud control-plane-client interoperability', () => {
      it('accepts the live server response with the real Cloud client and rejects a non-control-plane token', async () => {
        const seeded = await seedManagedShared();
        const cloud = (await import(
          pathToFileURL(cloudEntry).href
        )) as unknown as CloudControlPlaneClientModule;
        const cloudBaseUrl = 'https://core-api.example.test';
        const bridgeToLoopback = async (input: string, init?: RequestInit): Promise<Response> => {
          const target = new URL(input);
          if (target.origin !== cloudBaseUrl) throw new Error('unexpected Cloud client URL');
          const upstream = await fetch(`${baseUrl}${target.pathname}${target.search}`, init);
          const proxied = new Response(await upstream.arrayBuffer(), {
            status: upstream.status,
            statusText: upstream.statusText,
            headers: upstream.headers,
          });
          Object.defineProperty(proxied, 'url', { value: input });
          return proxied;
        };
        const client = cloud.createControlPlaneClient({
          baseUrl: cloudBaseUrl,
          workloadIdentityToken: async () => controlPlaneToken,
          fetch: bridgeToLoopback,
          requestId: () => 'req-cloud-client-1',
        });
        const capabilities = await client.getCapabilities();
        expect(capabilities).toEqual({
          installationId: seeded.installation.id,
          mode: 'managed_shared',
          coreVersion: '1.0.0',
          schemaVersion: '2026.09.0',
          contractVersions: ['1.0.0'],
          archiveFormatVersions: ['1.0.0'],
          capacity: { organizationLimit: 2, organizationCount: 2, acceptingPlacements: false },
          health: 'ready',
        });

        const denied = cloud.createControlPlaneClient({
          baseUrl: cloudBaseUrl,
          workloadIdentityToken: async () => hostedIdentityToken,
          fetch: bridgeToLoopback,
          requestId: () => 'req-cloud-client-denied',
        });
        await expect(denied.getCapabilities()).rejects.toMatchObject({
          name: 'ControlPlaneHttpError',
          status: 401,
          code: 'UNAUTHORIZED',
        });
      });
    });
  }
});
