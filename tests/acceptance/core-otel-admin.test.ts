import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createOtelAdminRoutes,
  OTEL_ADMIN_CAPABILITY,
} from '../../apps/api/src/otel/routes.js';
import {
  ORG_ADMIN_ACTOR_KEY,
  type OrgAdminActor,
  type OrgAdminGuard,
} from '../../apps/api/src/middleware/org-admin.js';
import type { CapabilityGateConfig } from '../../apps/api/src/capability-gate.js';
import {
  decryptWebhookEndpointSecret,
  PrismaClient,
  type PrismaClient as CorePrismaClient,
} from '../../packages/db/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apiRoot = resolve(repoRoot, 'apps/api');

const databaseUrl = process.env.CORE_OTEL_ADMIN_URL;
const strictRun = process.env.CORE_OTEL_ADMIN_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error('CORE_OTEL_ADMIN_URL is required when CORE_OTEL_ADMIN_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_otel_admin')
  ) {
    throw new Error(
      'CORE_OTEL_ADMIN_URL must name an isolated loopback headways_core_otel_admin database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;
const runtimeSuite = 'Core OTel admin API over disposable PostgreSQL';

const SAFE_URL_A = 'https://93.184.216.34/v1/traces';
const SAFE_URL_B = 'https://93.184.216.34/org-b/v1/traces';
const TEST_KEY = 'd'.repeat(64);
const authSecret = 'core-otel-admin-acceptance-secret-0123456789abcdef';

describe('Core OTel admin API boundary', () => {
  it('keeps Core OTel admin routes free of commercial entitlement logic', () => {
    const routes = readFileSync(resolve(apiRoot, 'src/otel/routes.ts'), 'utf8');
    expect(routes).not.toMatch(/isEnterprise|stripe|billing|OTEL_PLAN_REQUIRED/i);
    expect(routes).not.toMatch(/headways-cloud|@headways\/cloud|enterprise-services/i);
    expect(routes).toContain("from '@headways/db'");
    expect(routes).toContain("from '@headways/url-guard'");
    expect(routes).toContain('assertSafeUrl');
    expect(routes).toContain("OTEL_ADMIN_BASE_PATH = '/v1/workspace/otel'");
    expect(routes).toContain("OTEL_ADMIN_CAPABILITY = 'otel.admin'");
    expect(routes).toContain('createCapabilityGateMiddleware');
    expect(routes).toContain('createOrgAdminGuard');
  });
});

function actorGuard(actor: OrgAdminActor): OrgAdminGuard {
  return async (c, next) => {
    c.set(ORG_ADMIN_ACTOR_KEY, actor);
    await next();
  };
}

type RouteApp = ReturnType<typeof createOtelAdminRoutes>;

function mountApp(
  prisma: CorePrismaClient,
  orgAdmin: OrgAdminGuard,
  capabilityGate?: CapabilityGateConfig,
): RouteApp {
  return createOtelAdminRoutes({
    prisma,
    config: { orgAdmin, capabilityGate },
  });
}

async function callJson(
  app: RouteApp,
  options: { method?: string; body?: unknown } = {},
) {
  const headers = new Headers();
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const response = await app.request('/', {
    method: options.method ?? 'GET',
    headers,
    body,
  });
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: response.status, text, json };
}

runtimeDescribe(runtimeSuite, () => {
  let prisma: CorePrismaClient;
  let originalKey: string | undefined;
  let gateServer: Server | undefined;

  beforeAll(async () => {
    originalKey = process.env.CREDENTIAL_ENCRYPTION_KEY;
    process.env.CREDENTIAL_ENCRYPTION_KEY = TEST_KEY;
    prisma = new PrismaClient({ datasources: { db: { url: disposableUrl! } } });
    await prisma.$connect();
    await prisma.installation.create({
      data: {
        mode: 'managed_shared',
        releaseVersion: '0.0.0-test',
        schemaVersion: '20261231060000',
        deploymentContractVersion: '1',
        archiveFormatVersion: '1',
      },
    });
  });

  afterEach(async () => {
    if (gateServer) {
      await new Promise<void>((res) => gateServer!.close(() => res()));
      gateServer = undefined;
    }
  });

  afterAll(async () => {
    if (originalKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = originalKey;
    await prisma?.$disconnect();
  });

  async function seedOrg(label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await prisma.user.create({
      data: { email: `otel-${label}-${suffix}@example.com`, name: `OTel ${label}` },
    });
    const org = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: {
          name: `OTel Org ${label}`,
          slug: `otel-org-${label}-${suffix}`,
          ownerId: user.id,
        },
      });
    });
    await prisma.orgMember.create({
      data: { organizationId: org.id, userId: user.id, role: 'owner', identityState: 'active' },
    });
    return { user, org, actor: { userId: user.id, orgId: org.id, role: 'owner' } as OrgAdminActor };
  }

  it('rejects unauthenticated requests with 401 via real createOrgAdminGuard', async () => {
    const app = createOtelAdminRoutes({
      prisma,
      config: { baseURL: 'https://app.example.com', secret: authSecret },
    });
    const res = await callJson(app);
    expect(res.status).toBe(401);
  });

  it('enforces OSS org-admin CRUD, encrypted headers, URL validation, tenant isolation, and FK cascade', async () => {
    const orgA = await seedOrg('a');
    const orgB = await seedOrg('b');
    const appA = mountApp(prisma, actorGuard(orgA.actor));
    const appB = mountApp(prisma, actorGuard(orgB.actor));

    expect((await callJson(appA)).json).toEqual({ config: null });

    const badUrl = await callJson(appA, {
      method: 'PUT',
      body: { endpointUrl: 'http://127.0.0.1:4318/v1/traces' },
    });
    expect(badUrl.status).toBe(400);

    const created = await callJson(appA, {
      method: 'PUT',
      body: {
        endpointUrl: SAFE_URL_A,
        headers: {
          Authorization: 'Bearer secret-token-a',
          'X-Custom-Tenant': 'secret-tenant-a',
        },
        enabled: true,
        sampleRate: 0.4,
      },
    });
    expect(created.status).toBe(200);
    expect(created.text).not.toContain('secret-token-a');
    expect(created.text).not.toContain('secret-tenant-a');
    expect(created.json).toMatchObject({
      config: {
        organizationId: orgA.org.id,
        endpointUrl: SAFE_URL_A,
        enabled: true,
        sampleRate: 0.4,
        hasHeaders: true,
        headerKeys: ['Authorization', 'X-Custom-Tenant'],
      },
    });

    const dbRow = await prisma.otelExportConfig.findUnique({
      where: { organizationId: orgA.org.id },
    });
    expect(dbRow?.headersEncrypted).toBeTruthy();
    expect(dbRow?.headersEncrypted).not.toContain('secret-token-a');
    expect(JSON.parse(decryptWebhookEndpointSecret(dbRow!.headersEncrypted!))).toEqual({
      Authorization: 'Bearer secret-token-a',
      'X-Custom-Tenant': 'secret-tenant-a',
    });

    // Updating without headers preserves encrypted headers.
    const updated = await callJson(appA, {
      method: 'PUT',
      body: { endpointUrl: SAFE_URL_A, enabled: false },
    });
    expect(updated.status).toBe(200);
    expect(updated.json).toMatchObject({
      config: {
        enabled: false,
        hasHeaders: true,
        headerKeys: ['Authorization', 'X-Custom-Tenant'],
      },
    });

    // Tenant isolation: Org B cannot read or delete Org A's config.
    expect((await callJson(appB)).json).toEqual({ config: null });
    expect((await callJson(appB, { method: 'DELETE' })).status).toBe(404);

    // Org B stores its own config.
    const createdB = await callJson(appB, {
      method: 'PUT',
      body: { endpointUrl: SAFE_URL_B },
    });
    expect(createdB.status).toBe(200);

    // Delete Org A returns 204, second delete returns 404, Org B intact.
    expect((await callJson(appA, { method: 'DELETE' })).status).toBe(204);
    expect((await callJson(appA, { method: 'DELETE' })).status).toBe(404);
    expect((await callJson(appB)).json).toMatchObject({
      config: { organizationId: orgB.org.id, endpointUrl: SAFE_URL_B },
    });

    // Deleting Org B cascades to otel_export_configs.
    await prisma.organization.delete({ where: { id: orgB.org.id } });
    expect(
      await prisma.otelExportConfig.findUnique({ where: { organizationId: orgB.org.id } }),
    ).toBeNull();
  });

  it('enforces Option B capability gate allow, deny (403 OTEL_PLAN_REQUIRED), and outage (503)', async () => {
    const org = await seedOrg('gate');
    const seen: Array<{ auth: string | undefined; body: unknown }> = [];
    let mode: 'allow' | 'deny' | 'outage' = 'allow';

    gateServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      seen.push({
        auth: req.headers.authorization,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      });
      if (mode === 'outage') {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'boom' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (mode === 'allow') {
        res.end(JSON.stringify({ allow: true }));
      } else {
        res.end(
          JSON.stringify({
            allow: false,
            code: 'OTEL_PLAN_REQUIRED',
            message: 'Enterprise plan required',
          }),
        );
      }
    });
    await new Promise<void>((res) => gateServer!.listen(0, '127.0.0.1', () => res()));
    const { port } = gateServer.address() as AddressInfo;

    const app = mountApp(prisma, actorGuard(org.actor), {
      enabled: true,
      endpointUrl: `http://127.0.0.1:${port}/check`,
      bearerToken: 'gate-secret',
    });

    mode = 'allow';
    const allowRes = await callJson(app);
    expect(allowRes.status).toBe(200);
    expect(seen[0]).toEqual({
      auth: 'Bearer gate-secret',
      body: { orgId: org.org.id, capability: OTEL_ADMIN_CAPABILITY },
    });

    mode = 'deny';
    const denyRes = await callJson(app, {
      method: 'PUT',
      body: { endpointUrl: SAFE_URL_A },
    });
    expect(denyRes.status).toBe(403);
    expect(denyRes.json).toEqual({
      error: { code: 'OTEL_PLAN_REQUIRED', message: 'Enterprise plan required' },
    });

    mode = 'outage';
    const outageRes = await callJson(app);
    expect(outageRes.status).toBe(503);
    expect(outageRes.json).toMatchObject({ error: { code: 'CAPABILITY_GATE_UNAVAILABLE' } });
  });
});
