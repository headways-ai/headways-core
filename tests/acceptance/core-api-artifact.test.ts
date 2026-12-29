import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../packages/db/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apiRoot = resolve(repoRoot, 'apps/api');
const artifactEntry = resolve(apiRoot, 'dist/index.js');
const artifactMap = resolve(apiRoot, 'dist/index.js.map');
const syntheticProviderHook = resolve(
  repoRoot,
  'tests/acceptance/core-api-artifact-synthetic-google.mjs',
);

const packageJson = JSON.parse(readFileSync(resolve(apiRoot, 'package.json'), 'utf8')) as {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const chartValues = parseYaml(
  readFileSync(resolve(repoRoot, 'deploy/helm/headways/charts/api/values.yaml'), 'utf8'),
) as { service?: { port?: number; targetPort?: number } };
const chartDeployment = readFileSync(
  resolve(repoRoot, 'deploy/helm/headways/charts/api/templates/deployment.yaml'),
  'utf8',
);

describe('compiled Core API artifact', () => {
  it('builds a real bundle and starts it with node instead of tsx or source', () => {
    expect(packageJson.scripts?.build).toMatch(/\btsup\b/);
    expect(packageJson.scripts?.build).not.toMatch(/\b(?:echo|noop)\b/);
    expect(packageJson.scripts?.start).toMatch(/^node\b/);
    expect(packageJson.scripts?.start).toContain('dist/index.js');
    expect(packageJson.scripts?.start).not.toMatch(/tsx|\bsrc\//);
    expect(packageJson.dependencies?.tsx).toBeUndefined();
    expect(packageJson.devDependencies?.tsx).toBeDefined();
    expect(packageJson.devDependencies?.tsup).toBeDefined();
    expect(existsSync(resolve(apiRoot, 'tsup.config.ts'))).toBe(true);
  });

  it('emits dist/index.js from a clean build while keeping the generated Prisma client external', () => {
    rmSync(resolve(apiRoot, 'dist'), { recursive: true, force: true });
    expect(existsSync(artifactEntry)).toBe(false);
    const build = spawnSync('pnpm', ['--filter', '@headways/api', 'build'], {
      cwd: repoRoot,
      env: process.env,
      encoding: 'utf8',
      timeout: 300_000,
    });
    expect(build.error).toBeUndefined();
    expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);
    expect(existsSync(artifactEntry)).toBe(true);
    expect(statSync(artifactEntry).size).toBeGreaterThan(1024);
    expect(existsSync(artifactMap)).toBe(true);
    const built = readFileSync(artifactEntry, 'utf8');
    expect(built).toMatch(/["']@headways\/db(?:\/schema)?["']/);
    expect(built).not.toMatch(/libquery_engine|query_engine_bg|generated\/prisma/);
    expect(built).not.toMatch(/\btsx\b/);
  }, 300_000);

  it('keeps the portable chart target port and probe paths aligned with the artifact', () => {
    expect(chartValues.service?.port).toBe(80);
    expect(chartValues.service?.targetPort).toBe(8080);
    expect(chartDeployment).toContain('containerPort: {{ .Values.service.targetPort }}');
    const readiness = chartDeployment.slice(
      chartDeployment.indexOf('readinessProbe:'),
      chartDeployment.indexOf('livenessProbe:'),
    );
    expect(readiness).toContain('path: /health/ready');
    expect(readiness).toContain('port: {{ .Values.service.targetPort }}');
    const liveness = chartDeployment.slice(chartDeployment.indexOf('livenessProbe:'));
    expect(liveness).toContain('path: /health');
    expect(liveness).toContain('port: {{ .Values.service.targetPort }}');
  });
});

const databaseUrl = process.env.CORE_API_ARTIFACT_URL;
const strictRun = process.env.CORE_API_ARTIFACT_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error('CORE_API_ARTIFACT_URL is required when CORE_API_ARTIFACT_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_api_artifact')
  ) {
    throw new Error(
      'CORE_API_ARTIFACT_URL must name an isolated loopback headways_core_api_artifact database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;
const runtimeSuite = 'compiled Core API artifact over loopback HTTP and disposable PostgreSQL';

const capabilitiesPath = '/internal/control-plane/v1/capabilities';
const controlPlaneAudience = 'https://core-api.example.test/internal/control-plane/v1';
const controlPlaneSubject = 'synthetic-core-api-artifact-sender';
const controlPlaneEmail = 'core-api-artifact-sender@example.test';
const syntheticToken = 'synthetic-core-api-artifact-id-token';

const inheritedArtifactEnvironment =
  /^(?:DATABASE_URL|DIRECT_URL|PORT|PG[A-Z0-9_]*|CONTROL_PLANE_[A-Z0-9_]*|GOOGLE_[A-Z0-9_]*|GCP_[A-Z0-9_]*|CLOUDSDK_[A-Z0-9_]*|NODE_OPTIONS)$/;

function delay(ms: number) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

async function freeLoopbackPort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        probe.close();
        reject(new Error('loopback port probe returned no address'));
        return;
      }
      const port = address.port;
      probe.close(() => resolvePort(port));
    });
  });
}

function artifactEnv(overrides: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (inheritedArtifactEnvironment.test(key)) delete env[key];
  }
  return { ...env, NODE_ENV: 'production', ...overrides };
}

type ArtifactServer = {
  baseUrl: string;
  output: () => string;
  stop: () => Promise<void>;
};

async function startArtifactServer(
  port: number,
  overrides: Record<string, string>,
  options: { useDefaultPort?: boolean } = {},
): Promise<ArtifactServer> {
  const child: ChildProcess = spawn('pnpm', ['--filter', '@headways/api', 'start'], {
    cwd: repoRoot,
    env: artifactEnv({
      ...(options.useDefaultPort ? {} : { PORT: String(port) }),
      ...overrides,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let output = '';
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    output += chunk;
  });
  child.stderr?.on('data', (chunk: string) => {
    output += chunk;
  });
  let exited = false;
  child.once('exit', () => {
    exited = true;
  });

  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>((resolveStop) => {
      const force = setTimeout(() => {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
        resolveStop();
      }, 5000);
      force.unref();
      child.once('exit', () => {
        clearTimeout(force);
        resolveStop();
      });
      try {
        process.kill(-child.pid!, 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
    });
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 45_000;
  let live = false;
  while (Date.now() < deadline && !exited) {
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.status === 200) {
        live = true;
        break;
      }
    } catch {
      // The child is still starting.
    }
    await delay(100);
  }
  if (!live) {
    await stop();
    throw new Error(`Core API artifact did not become live on ${baseUrl}:\n${output}`);
  }
  return { baseUrl, output: () => output, stop };
}

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch(path, init);
  const text = await response.text();
  let json: any;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  return { status: response.status, text, json: json as any };
}

runtimeDescribe(runtimeSuite, () => {
  let prisma: PrismaClient;
  const servers: ArtifactServer[] = [];

  beforeAll(async () => {
    const db = await import('../../packages/db/src/index.js');
    prisma = new db.PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  afterEach(async () => {
    while (servers.length > 0) await servers.pop()!.stop();
  });

  beforeEach(async () => {
    await prisma.organization.deleteMany();
    await prisma.user.deleteMany();
    await prisma.installation.deleteMany();
  });

  async function start(
    port: number,
    overrides: Record<string, string>,
    options: { useDefaultPort?: boolean } = {},
  ) {
    const server = await startArtifactServer(port, overrides, options);
    servers.push(server);
    return server;
  }

  const installationData = {
    mode: 'managed_shared' as const,
    releaseVersion: '1.0.0',
    schemaVersion: '2026.09.0',
    deploymentContractVersion: '1.0.0',
    controlPlaneContractVersion: '1.0.0',
    archiveFormatVersion: '1.0.0',
  };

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

  it('boots the shipping start entrypoint against fresh PostgreSQL and closes capabilities by default', async () => {
    const port = await freeLoopbackPort();
    const server = await start(port, { DATABASE_URL: disposableUrl! });
    const password = decodeURIComponent(new URL(disposableUrl!).password);

    const health = await request(`${server.baseUrl}/health`);
    expect(health.status).toBe(200);
    expect(health.json).toEqual({ status: 'ok' });

    const ready = await request(`${server.baseUrl}/health/ready`);
    expect(ready.status).toBe(200);
    expect(ready.json).toEqual({
      status: 'ready',
      scope: 'core-api-capabilities',
      database: 'ok',
    });

    const capabilities = await request(`${server.baseUrl}${capabilitiesPath}`);
    expect(capabilities.status).toBe(404);
    expect(capabilities.json?.error).toMatchObject({
      code: 'CONTROL_PLANE_API_DISABLED',
      retryable: false,
    });

    const unrelated = await request(`${server.baseUrl}/v1/me`);
    expect(unrelated.status).toBe(404);
    expect(unrelated.json).toBeUndefined();

    const post = await request(`${server.baseUrl}${capabilitiesPath}`, { method: 'POST' });
    expect(post.status).toBe(404);

    for (const body of [health.text, ready.text, capabilities.text, unrelated.text]) {
      expect(body).not.toContain(password);
    }
  });

  it('registers the compiled capabilities route and rejects unauthenticated callers before verification', async () => {
    const port = await freeLoopbackPort();
    const server = await start(port, {
      DATABASE_URL: disposableUrl!,
      CONTROL_PLANE_API_ENABLED: 'true',
      CONTROL_PLANE_MANAGEMENT_AUDIENCE: controlPlaneAudience,
      CONTROL_PLANE_WORKLOAD_IDENTITY: controlPlaneSubject,
    });

    const missingRequestId = await request(`${server.baseUrl}${capabilitiesPath}`, {
      headers: { 'x-headways-contract-version': '1.0.0' },
    });
    expect(missingRequestId.status).toBe(400);
    expect(missingRequestId.json?.error?.code).toBe('REQUEST_ID_REQUIRED');

    const unsupported = await request(`${server.baseUrl}${capabilitiesPath}`, {
      headers: {
        'x-request-id': 'req-artifact-unsupported',
        'x-headways-contract-version': '2.0.0',
      },
    });
    expect(unsupported.status).toBe(400);
    expect(unsupported.json?.error).toEqual({
      code: 'CONTRACT_VERSION_UNSUPPORTED',
      message: 'control-plane contract 2.0.0 is not supported',
      requestId: 'req-artifact-unsupported',
      retryable: false,
      compatibleVersions: ['1.0.0'],
    });

    for (const authorization of [undefined, 'Basic synthetic', 'Bearer']) {
      const unauthenticated = await request(`${server.baseUrl}${capabilitiesPath}`, {
        headers: {
          'x-request-id': 'req-artifact-unauthenticated',
          'x-headways-contract-version': '1.0.0',
          ...(authorization === undefined ? {} : { authorization }),
        },
      });
      expect(unauthenticated.status).toBe(401);
      expect(unauthenticated.json?.error?.code).toBe('UNAUTHORIZED');
    }

    const absent = await request(`${server.baseUrl}/v1/bootstrap`, { method: 'POST' });
    expect(absent.status).toBe(404);
  });

  it('serves the exact compiled capabilities contract from real Prisma records through a synthetic verifier', async () => {
    const seeded = await seedManagedShared(2);
    const port = await freeLoopbackPort();
    const server = await start(port, {
      DATABASE_URL: disposableUrl!,
      NODE_OPTIONS: `--import=${pathToFileURL(syntheticProviderHook).href}`,
      CORE_API_ARTIFACT_SYNTHETIC_GOOGLE: '1',
      CONTROL_PLANE_API_ENABLED: 'true',
      CONTROL_PLANE_MANAGEMENT_AUDIENCE: controlPlaneAudience,
      CONTROL_PLANE_WORKLOAD_IDENTITY: controlPlaneSubject,
      CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL: controlPlaneEmail,
      CONTROL_PLANE_ORGANIZATION_LIMIT: '2',
    });
    const headers = {
      'x-request-id': 'req-artifact-compiled',
      'x-headways-contract-version': '1.0.0',
      authorization: `Bearer ${syntheticToken}`,
    };

    const response = await request(`${server.baseUrl}${capabilitiesPath}`, { headers });
    expect(response.status).toBe(200);
    expect(response.json).toEqual({
      installationId: seeded.installation.id,
      mode: 'managed_shared',
      coreVersion: '1.0.0',
      schemaVersion: '2026.09.0',
      contractVersions: ['1.0.0'],
      archiveFormatVersions: ['1.0.0'],
      capacity: { organizationLimit: 2, organizationCount: 2, acceptingPlacements: false },
      health: 'ready',
    });
    expect(response.text).not.toContain('content-sentinel');
    expect(response.text).not.toContain(seeded.owner.email);

    await prisma.organization.delete({ where: { id: seeded.active[0]!.id } });
    const afterRemoval = await request(`${server.baseUrl}${capabilitiesPath}`, { headers });
    expect(afterRemoval.status).toBe(200);
    expect(afterRemoval.json.capacity).toEqual({
      organizationLimit: 2,
      organizationCount: 1,
      acceptingPlacements: true,
    });

    await prisma.installation.update({
      where: { id: seeded.installation.id },
      data: { mode: 'self_hosted' },
    });
    const forbidden = await request(`${server.baseUrl}${capabilitiesPath}`, { headers });
    expect(forbidden.status).toBe(403);
    expect(forbidden.json?.error?.code).toBe('INSTALLATION_MODE_FORBIDDEN');

    await prisma.installation.update({
      where: { id: seeded.installation.id },
      data: { mode: 'managed_shared' },
    });
    await prisma.installation.deleteMany();
    const missing = await request(`${server.baseUrl}${capabilitiesPath}`, { headers });
    expect(missing.status).toBe(503);
    expect(missing.json?.error?.code).toBe('INSTALLATION_MODE_UNAVAILABLE');
  });

  it('keeps liveness live and reports scoped 503 readiness when PostgreSQL is unreachable', async () => {
    const port = await freeLoopbackPort();
    const unreachableUrl =
      'postgresql://artifact:synthetic-artifact-secret@127.0.0.1:1/headways_core_api_artifact?connect_timeout=1';
    const server = await start(port, { DATABASE_URL: unreachableUrl });

    const health = await request(`${server.baseUrl}/health`);
    expect(health.status).toBe(200);
    expect(health.json).toEqual({ status: 'ok' });

    const ready = await request(`${server.baseUrl}/health/ready`);
    expect(ready.status).toBe(503);
    expect(ready.json).toEqual({
      status: 'unready',
      scope: 'core-api-capabilities',
      database: 'down',
    });
    expect(ready.text).not.toContain('synthetic-artifact-secret');
    expect(ready.text).not.toContain('127.0.0.1:1');

    const capabilities = await request(`${server.baseUrl}${capabilitiesPath}`);
    expect(capabilities.status).toBe(404);
    expect(capabilities.json?.error?.code).toBe('CONTROL_PLANE_API_DISABLED');
  });

  it('listens on the chart port 8080 by default and honors an explicit PORT override', async () => {
    const defaultServer = await start(
      8080,
      { DATABASE_URL: disposableUrl! },
      { useDefaultPort: true },
    );
    const health = await request(`${defaultServer.baseUrl}/health`);
    expect(health.status).toBe(200);
    const ready = await request(`${defaultServer.baseUrl}/health/ready`);
    expect(ready.status).toBe(200);
    expect(ready.json?.scope).toBe('core-api-capabilities');

    const explicitPort = await freeLoopbackPort();
    const explicitServer = await start(explicitPort, { DATABASE_URL: disposableUrl! });
    const explicitHealth = await request(`${explicitServer.baseUrl}/health`);
    expect(explicitHealth.status).toBe(200);
  });
});
