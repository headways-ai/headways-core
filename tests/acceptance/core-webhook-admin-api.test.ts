import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID, scrypt } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import {
  createServer as createNetServer,
  type AddressInfo,
  type Socket,
} from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCoreApiApp } from '../../apps/api/src/app.js';
import {
  PrismaClient,
  decryptWebhookEndpointSecret,
  type PrismaClient as CorePrismaClient,
} from '../../packages/db/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apiRoot = resolve(repoRoot, 'apps/api');
const apiArtifactEntry = resolve(apiRoot, 'dist/index.js');
const webRoot = resolve(repoRoot, 'apps/web');
const webEntry = resolve(webRoot, 'server/index.js');

const databaseUrl = process.env.CORE_WEBHOOK_ADMIN_API_URL;
const strictRun = process.env.CORE_WEBHOOK_ADMIN_API_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error(
    'CORE_WEBHOOK_ADMIN_API_URL is required when CORE_WEBHOOK_ADMIN_API_ACCEPTANCE=1',
  );
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_webhook_admin_api')
  ) {
    throw new Error(
      'CORE_WEBHOOK_ADMIN_API_URL must name an isolated loopback headways_core_webhook_admin_api database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;
const runtimeSuite =
  'Core webhook admin API over real Web sessions, compiled API, and disposable PostgreSQL';

const authSecret = 'core-webhook-admin-api-acceptance-secret-0123456789abcdef';
const password = 'core-webhook-admin-api-acceptance-password';
const SAFE_URL = 'https://93.184.216.34/hook';
const publicEndpointKeys = [
  'createdAt',
  'enabled',
  'eventTypes',
  'id',
  'name',
  'originFilters',
  'secretLastRotatedAt',
  'url',
].sort();
const deliveryKeys = [
  'attempts',
  'createdAt',
  'eventId',
  'eventType',
  'id',
  'responseBody',
  'responseStatus',
  'status',
].sort();

function apiSource(path: string): string {
  return readFileSync(resolve(apiRoot, 'src', path), 'utf8');
}

const envKeys = [
  'WEBHOOK_ADMIN_API_ENABLED',
  'CAPABILITY_GATE_ENABLED',
  'CAPABILITY_GATE_URL',
  'CAPABILITY_GATE_BEARER_TOKEN',
  'CAPABILITY_GATE_TIMEOUT_MS',
  'APP_URL',
  'HOST',
  'BETTER_AUTH_SECRET',
];

describe('Core webhook admin API boundary', () => {
  it('keeps Core free of commercial entitlement logic and wires the approved local seams', () => {
    const files = [
      'capability-gate.ts',
      'app.ts',
      'config.ts',
      'middleware/org-admin.ts',
      'webhooks/routes.ts',
    ];
    const combined = files.map(apiSource).join('\n');
    expect(combined).not.toMatch(/isEnterprise|stripe|billing|WEBHOOK_PLAN_REQUIRED/i);
    expect(combined).not.toMatch(/headways-cloud|@headways\/cloud|enterprise-services/i);

    const routes = apiSource('webhooks/routes.ts');
    for (const primitive of [
      'createWebhookEndpoint',
      'listWebhookEndpoints',
      'getWebhookEndpoint',
      'updateWebhookEndpoint',
      'rotateWebhookEndpointSecret',
      'deleteWebhookEndpoint',
      'listDeliveriesForEndpoint',
      'resetDeliveryForRedelivery',
      'enqueueTestDelivery',
      'getDeliveryForRedelivery',
    ]) {
      expect(routes, primitive).toContain(primitive);
    }
    expect(routes).toContain("from '@headways/db'");
    expect(routes).toContain("from '@headways/url-guard'");
    expect(routes).toContain('assertSafeUrl');
    expect(routes).toContain('WEBHOOK_EVENT_TYPES');
    expect(routes).toContain("WEBHOOK_ADMIN_BASE_PATH = '/v1/workspace/webhooks'");
    expect(routes).toContain("WEBHOOK_ADMIN_CAPABILITY = 'webhooks.admin'");
    expect(routes).toContain('createCapabilityGateMiddleware');
    expect(routes).not.toMatch(/isEnterprise|WEBHOOK_PLAN_REQUIRED/);

    const orgAdmin = apiSource('middleware/org-admin.ts');
    expect(orgAdmin).toContain("from '@headways/auth/local-auth'");
    expect(orgAdmin).toContain('createLocalAuth');
    expect(orgAdmin).toContain('appName: \'Headways\'');
    expect(orgAdmin).toContain('emailPasswordLoginEnabled: false');
    expect(orgAdmin).toContain('.api.getSession(');
    expect(orgAdmin).toContain('activeOrganizationId');
    expect(orgAdmin).toContain('deletedAt');
    expect(orgAdmin).toContain('isServiceAccount');
    expect(orgAdmin).not.toMatch(/authorization|api[-_]?key|\bbearer\b|x-user-id/i);

    const gate = apiSource('capability-gate.ts');
    expect(gate).toContain('AbortSignal.timeout');
    expect(gate).toContain("redirect: 'error'");
    expect(gate).toContain("method: 'POST'");
    expect(gate).toContain('CAPABILITY_GATE_UNAVAILABLE');
    expect(gate).toContain('orgId');
    expect(gate).toContain('capability');
    expect(gate).not.toMatch(/isEnterprise|WEBHOOK_PLAN_REQUIRED/);

    const appSource = apiSource('app.ts');
    expect(appSource).toContain('webhookAdmin');
    expect(appSource).toContain('loadWebhookAdminApiConfig(process.env)');
    expect(appSource).toContain('WEBHOOK_ADMIN_BASE_PATH');
    expect(appSource).toContain('createOrgAdminGuard');

    const config = apiSource('config.ts');
    for (const key of [
      'WEBHOOK_ADMIN_API_ENABLED',
      'CAPABILITY_GATE_ENABLED',
      'CAPABILITY_GATE_URL',
      'CAPABILITY_GATE_BEARER_TOKEN',
      'CAPABILITY_GATE_TIMEOUT_MS',
      'APP_URL',
      'BETTER_AUTH_SECRET',
    ]) {
      expect(config, key).toContain(key);
    }

    const tsup = readFileSync(resolve(apiRoot, 'tsup.config.ts'), 'utf8');
    expect(tsup).toContain('@headways/db/schema');
    expect(tsup).toContain('external: true');
    expect(tsup).toContain('packages/db/src/webhook-endpoints.ts');
    expect(tsup).toContain('packages/webhook-emitter/src/catalog.ts');
    expect(tsup).toContain('@headways/url-guard');
  });

  it('keeps /v1/workspace/webhooks unmounted and 404 by default', async () => {
    const saved: Record<string, string | undefined> = {};
    for (const key of envKeys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    try {
      const app = createCoreApiApp({
        prisma: {} as unknown as CorePrismaClient,
        controlPlane: { enabled: false, organizationLimit: 100 },
      });
      expect(
        app.routes
          .filter((route) => route.method !== 'ALL')
          .map((route) => `${route.method} ${route.path}`)
          .sort(),
      ).toEqual(['GET /health', 'GET /health/ready']);
      expect((await app.request('/v1/workspace/webhooks')).status).toBe(404);
      expect(
        (await app.request('/v1/workspace/webhooks', { method: 'POST', body: '{}' })).status,
      ).toBe(404);
    } finally {
      for (const key of envKeys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });
});

type ChildServer = {
  url: string;
  child: ChildProcess;
  output: () => string;
  stop: () => Promise<void>;
};

const liveChildren = new Set<ChildProcess>();
let sharedChildren = new Set<ChildProcess>();

function signalChildGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  try {
    child.kill(signal);
  } catch {
    // The process already exited.
  }
}

function childGroupExists(child: ChildProcess): boolean {
  if (process.platform === 'win32' || !child.pid) return false;
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stillRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

async function waitForExit(child: ChildProcess, ms: number): Promise<void> {
  await Promise.race([
    once(child, 'exit'),
    new Promise((resolvePromise) => setTimeout(resolvePromise, ms)),
  ]);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (stillRunning(child)) {
    signalChildGroup(child, 'SIGTERM');
    await waitForExit(child, 5_000);
  }
  if (childGroupExists(child)) {
    signalChildGroup(child, 'SIGKILL');
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  } else if (stillRunning(child)) {
    signalChildGroup(child, 'SIGKILL');
    await waitForExit(child, 2_000);
  }
  liveChildren.delete(child);
}

process.once('exit', () => {
  for (const child of liveChildren) {
    if (process.platform !== 'win32' && child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // The process group already exited.
      }
    } else {
      try {
        child.kill('SIGKILL');
      } catch {
        // The process already exited.
      }
    }
  }
});

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createNetServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('could not read an ephemeral loopback port'));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

function childEnvironment(extra: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    LANG: 'en_US.UTF-8',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    ...extra,
  };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete env[key];
  }
  return env;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForMarker(
  child: ChildProcess,
  output: () => string,
  marker: string,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (output().includes(marker)) return;
    if (!stillRunning(child)) {
      throw new Error(
        `process exited before marker "${marker}" (code=${child.exitCode} signal=${child.signalCode}):\n${output()}`,
      );
    }
    await delay(25);
  }
  throw new Error(`process did not emit marker "${marker}" in time:\n${output()}`);
}

async function startWeb(port: number): Promise<ChildServer> {
  if (!existsSync(webEntry)) {
    throw new Error('apps/web/build/server/index.js is absent; run the real React Router build');
  }
  const url = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, [webEntry], {
    cwd: webRoot,
    env: childEnvironment({
      PORT: String(port),
      APP_URL: url,
      BETTER_AUTH_SECRET: authSecret,
      DATABASE_URL: disposableUrl,
      EMAIL_LOGIN_ENABLED: 'true',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  liveChildren.add(child);
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  await waitForMarker(child, () => output, `[headways/web] listening on ${url}`);
  return { url, child, output: () => output, stop: () => stopChild(child) };
}

async function startApi(overrides: Record<string, string | undefined>): Promise<ChildServer> {
  if (!existsSync(apiArtifactEntry)) {
    throw new Error('apps/api/dist/index.js is absent; run the compiled API build');
  }
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, [apiArtifactEntry], {
    cwd: apiRoot,
    env: childEnvironment({
      PORT: String(port),
      DATABASE_URL: disposableUrl,
      ...overrides,
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  liveChildren.add(child);
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString('utf8');
  });
  await waitForMarker(child, () => output, `[headways/api] listening on http://localhost:${port}`);
  return { url, child, output: () => output, stop: () => stopChild(child) };
}

type HttpResult = {
  status: number;
  text: string;
  json: any;
  setCookie: string[];
};

async function httpRequest(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Promise<HttpResult> {
  const headers = new Headers(options.headers);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const response = await fetch(url, {
    method: options.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    body,
    redirect: 'manual',
  });
  const text = await response.text();
  let json: unknown;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  return { status: response.status, text, json, setCookie: response.headers.getSetCookie() };
}

function mergeCookies(previous: string, response: HttpResult): string {
  const jar = new Map<string, string>();
  for (const pair of previous.split(';')) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf('=');
    jar.set(trimmed.slice(0, index), trimmed.slice(index + 1));
  }
  for (const setCookie of response.setCookie) {
    const [pair = '', ...attributes] = setCookie.split(';');
    const index = pair.indexOf('=');
    const name = pair.slice(0, index);
    const value = pair.slice(index + 1);
    if (attributes.some((attribute) => /^\s*max-age=0\s*$/i.test(attribute)) || value === '') {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
}

async function apiRequest(
  apiUrl: string,
  path: string,
  options: {
    method?: string;
    cookie?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Promise<HttpResult> {
  return httpRequest(`${apiUrl}${path}`, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.headers ?? {}),
    },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

const SCRYPT = { N: 16384, r: 16, p: 1, dkLen: 64 };

function hashPassword(value: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return new Promise((resolveHash, rejectHash) => {
    scrypt(
      value.normalize('NFKC'),
      salt,
      SCRYPT.dkLen,
      { ...SCRYPT, maxmem: 128 * SCRYPT.N * SCRYPT.r * 2 },
      (error, key) => {
        if (error) rejectHash(error);
        else resolveHash(`${salt}:${key.toString('hex')}`);
      },
    );
  });
}

type GateMode = 'policy' | 'error' | 'malformed' | 'hang';

type GateRequest = {
  method: string;
  path: string;
  body: Record<string, unknown>;
  orgId: string | undefined;
  capability: string | undefined;
  authorization: string | undefined;
};

runtimeDescribe(runtimeSuite, () => {
  const credentialKey = process.env.CREDENTIAL_ENCRYPTION_KEY ?? '';
  const gateToken = 'synthetic-capability-gate-token';

  let prisma: CorePrismaClient;
  let web: ChildServer;
  let webPort: number;
  let defaultOffApi: ChildServer;
  let ossApi: ChildServer;
  let optionBApi: ChildServer;
  let gateServer: HttpServer;
  let gateUrl: string;
  let gateMode: GateMode = 'policy';
  let allowedOrgId: string | null = null;
  let gateRequests: GateRequest[] = [];
  const gateSockets = new Set<Socket>();

  async function clean() {
    await prisma.webhookDelivery.deleteMany();
    await prisma.webhookEndpoint.deleteMany();
    await prisma.session.deleteMany();
    await prisma.account.deleteMany();
    await prisma.twoFactor.deleteMany();
    await prisma.passkey.deleteMany();
    await prisma.verification.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.orgMember.deleteMany();
    await prisma.identityDirectorySubject.deleteMany();
    await prisma.identityAdapterAudit.deleteMany();
    await prisma.identityAdapterReplay.deleteMany();
    await prisma.bootstrapClaim.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.installation.deleteMany();
    await prisma.user.deleteMany();
  }

  async function createInstallation() {
    return prisma.installation.create({
      data: {
        mode: 'managed_shared',
        releaseVersion: '0.0.0',
        schemaVersion: '2026.12.0',
        deploymentContractVersion: '1.0.0',
        controlPlaneContractVersion: '1.0.0',
        archiveFormatVersion: '1.0.0',
      },
    });
  }

  async function seedUser(label: string) {
    const user = await prisma.user.create({
      data: {
        email: `webhook-admin-${label}-${randomUUID()}@example.test`,
        name: `Webhook Admin ${label}`,
        emailVerified: true,
      },
    });
    await prisma.account.create({
      data: {
        userId: user.id,
        providerId: 'credential',
        accountId: user.id,
        password: await hashPassword(password),
      },
    });
    return user;
  }

  async function seedOrganization(ownerId: string, name: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId, slug: `synthetic-${randomUUID()}`, name },
      });
    });
  }

  async function seedMembership(
    organizationId: string,
    userId: string,
    role: 'owner' | 'admin' | 'member',
  ) {
    return prisma.orgMember.create({
      data: { organizationId, userId, role, identityState: 'active' },
    });
  }

  async function seedOwner(label: string) {
    const user = await seedUser(label);
    const organization = await seedOrganization(user.id, `${label} organization`);
    await seedMembership(organization.id, user.id, 'owner');
    return { user, organization };
  }

  async function seedDelivery(input: {
    orgId: string;
    endpointId: string;
    eventId: string;
    eventType?: string;
    status?: 'PENDING' | 'DELIVERING' | 'DELIVERED' | 'FAILED';
    attempts?: number;
    responseStatus?: number | null;
    responseBody?: string | null;
    createdAt?: Date;
  }) {
    return prisma.webhookDelivery.create({
      data: {
        orgId: input.orgId,
        endpointId: input.endpointId,
        eventId: input.eventId,
        eventType: input.eventType ?? 'run.completed',
        payload: {
          type: input.eventType ?? 'run.completed',
          timestamp: new Date('2026-12-30T04:00:00.000Z').toISOString(),
          data: { org_id: input.orgId, run_id: 'run-synthetic' },
        },
        status: input.status ?? 'PENDING',
        attempts: input.attempts ?? 0,
        responseStatus: input.responseStatus ?? null,
        responseBody: input.responseBody ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      },
    });
  }

  async function signIn(email: string): Promise<string> {
    const response = await httpRequest(`${web.url}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { origin: web.url },
      body: { email, password },
    });
    expect(response.status, response.text).toBe(200);
    return mergeCookies('', response);
  }

  async function signInWithActiveOrganization(
    user: { id: string; email: string },
    organizationId: string | null,
  ): Promise<string> {
    const cookie = await signIn(user.email);
    const session = await prisma.session.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    if (organizationId !== null) {
      await prisma.session.update({
        where: { id: session.id },
        data: { activeOrganizationId: organizationId },
      });
    }
    return cookie;
  }

  async function createEndpointViaApi(
    apiUrl: string,
    cookie: string,
    input: { name: string; url?: string; eventTypes?: string[]; originFilters?: string[] },
  ) {
    return apiRequest(apiUrl, '/v1/workspace/webhooks', {
      method: 'POST',
      cookie,
      body: {
        name: input.name,
        url: input.url ?? SAFE_URL,
        eventTypes: input.eventTypes ?? ['run.completed'],
        ...(input.originFilters ? { originFilters: input.originFilters } : {}),
      },
    });
  }

  beforeAll(async () => {
    if (!/^[0-9a-f]{64}$/i.test(credentialKey)) {
      throw new Error('CREDENTIAL_ENCRYPTION_KEY must be a 64-character hex string');
    }
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();

    gateServer = createHttpServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        let parsed: unknown = {};
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          parsed = {};
        }
        const body =
          typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
        const orgId = typeof body.orgId === 'string' ? body.orgId : undefined;
        const capability = typeof body.capability === 'string' ? body.capability : undefined;
        gateRequests.push({
          method: request.method ?? '',
          path: request.url ?? '',
          body,
          orgId,
          capability,
          authorization: request.headers.authorization,
        });
        if (request.method !== 'POST' || request.url !== '/v1/capability-check') {
          response.writeHead(404, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: 'not found' }));
          return;
        }
        if (gateMode === 'hang') return;
        if (gateMode === 'error') {
          response.writeHead(500, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: 'synthetic capability gate outage' }));
          return;
        }
        if (gateMode === 'malformed') {
          response.writeHead(200, { 'content-type': 'text/plain' });
          response.end('not-json');
          return;
        }
        const allow = orgId !== undefined && orgId === allowedOrgId;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify(
            allow
              ? { allow: true }
              : {
                  allow: false,
                  code: 'WEBHOOK_PLAN_REQUIRED',
                  message: 'Enterprise plan required',
                },
          ),
        );
      });
    });
    gateServer.on('connection', (socket) => {
      gateSockets.add(socket);
      socket.on('close', () => gateSockets.delete(socket));
    });
    await new Promise<void>((resolveListen) => gateServer.listen(0, '127.0.0.1', resolveListen));
    const { port: gatePort } = gateServer.address() as AddressInfo;
    gateUrl = `http://127.0.0.1:${gatePort}/v1/capability-check`;

    webPort = await freePort();
    const webUrl = `http://127.0.0.1:${webPort}`;
    defaultOffApi = await startApi({});
    ossApi = await startApi({
      APP_URL: webUrl,
      BETTER_AUTH_SECRET: authSecret,
      CREDENTIAL_ENCRYPTION_KEY: credentialKey,
      WEBHOOK_ADMIN_API_ENABLED: 'true',
    });
    optionBApi = await startApi({
      APP_URL: webUrl,
      BETTER_AUTH_SECRET: authSecret,
      CREDENTIAL_ENCRYPTION_KEY: credentialKey,
      WEBHOOK_ADMIN_API_ENABLED: 'true',
      CAPABILITY_GATE_ENABLED: 'true',
      CAPABILITY_GATE_URL: gateUrl,
      CAPABILITY_GATE_BEARER_TOKEN: gateToken,
      CAPABILITY_GATE_TIMEOUT_MS: '400',
    });
    sharedChildren = new Set([defaultOffApi.child, ossApi.child, optionBApi.child]);
  });

  afterAll(async () => {
    for (const child of [...liveChildren]) await stopChild(child);
    for (const socket of gateSockets) socket.destroy();
    if (gateServer) {
      gateServer.closeAllConnections();
      await new Promise<void>((resolveClose) => gateServer.close(() => resolveClose()));
    }
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    await createInstallation();
    gateMode = 'policy';
    allowedOrgId = null;
    gateRequests = [];
    web = await startWeb(webPort);
  });

  afterEach(async () => {
    for (const child of [...liveChildren]) {
      if (!sharedChildren.has(child)) await stopChild(child);
    }
    await clean();
  });

  it('keeps Prisma external in the compiled artifact and keeps the surface default-off', async () => {
    expect(existsSync(apiArtifactEntry)).toBe(true);
    const built = readFileSync(apiArtifactEntry, 'utf8');
    expect(built).toContain('@headways/db/schema');
    expect(built).not.toMatch(/generated\/prisma|libquery_engine|query_engine_bg/);
    expect(built).not.toMatch(/from ["']undici["']/);
    expect(built).not.toMatch(/isEnterprise|WEBHOOK_PLAN_REQUIRED/);

    expect((await httpRequest(`${defaultOffApi.url}/health`)).status).toBe(200);
    expect((await apiRequest(defaultOffApi.url, '/v1/workspace/webhooks')).status).toBe(404);
    expect(
      (
        await apiRequest(defaultOffApi.url, '/v1/workspace/webhooks', {
          method: 'POST',
          body: { name: 'Off', url: SAFE_URL, eventTypes: ['run.completed'] },
        })
      ).status,
    ).toBe(404);
    expect((await apiRequest(defaultOffApi.url, '/v1/workspace/webhooks/ep-1')).status).toBe(404);
  });

  it('enforces unauthenticated, active-organization, membership, and admin-role boundaries', async () => {
    const owner = await seedOwner('auth-owner');
    const adminUser = await seedUser('auth-admin');
    await seedMembership(owner.organization.id, adminUser.id, 'admin');
    const memberUser = await seedUser('auth-member');
    await seedMembership(owner.organization.id, memberUser.id, 'member');
    const deletedMembershipUser = await seedUser('auth-deleted-membership');
    const deletedMembership = await seedMembership(
      owner.organization.id,
      deletedMembershipUser.id,
      'admin',
    );
    await prisma.orgMember.update({
      where: { id: deletedMembership.id },
      data: { deletedAt: new Date('2026-12-30T00:00:00.000Z') },
    });
    const softDeletedOwner = await seedOwner('auth-soft-deleted');

    const anonymous = await apiRequest(ossApi.url, '/v1/workspace/webhooks');
    expect(anonymous.status).toBe(401);
    expect(anonymous.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });

    for (const headers of [
      { authorization: 'Bearer synthetic-machine-token' },
      { 'x-api-key': 'synthetic-api-key' },
      { authorization: 'Bearer synthetic-machine-token', 'x-user-id': owner.user.id },
      { cookie: 'better-auth.session_token=tampered-session' },
    ]) {
      const response = await apiRequest(ossApi.url, '/v1/workspace/webhooks', { headers });
      expect(response.status, JSON.stringify(headers)).toBe(401);
      expect(response.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });
    }

    const ownerWithoutActiveOrg = await signIn(owner.user.email);
    const missingOrg = await apiRequest(ossApi.url, '/v1/workspace/webhooks', {
      cookie: ownerWithoutActiveOrg,
    });
    expect(missingOrg.status).toBe(403);
    expect(missingOrg.json).toMatchObject({ error: { code: 'ACTIVE_ORGANIZATION_REQUIRED' } });

    const ownerCookie = await signInWithActiveOrganization(owner.user, owner.organization.id);
    const ownerList = await apiRequest(ossApi.url, '/v1/workspace/webhooks', { cookie: ownerCookie });
    expect(ownerList.status, ownerList.text).toBe(200);
    expect(ownerList.json).toEqual({ endpoints: [] });

    const adminCookie = await signInWithActiveOrganization(adminUser, owner.organization.id);
    const adminList = await apiRequest(ossApi.url, '/v1/workspace/webhooks', { cookie: adminCookie });
    expect(adminList.status, adminList.text).toBe(200);

    const memberCookie = await signInWithActiveOrganization(memberUser, owner.organization.id);
    const memberList = await apiRequest(ossApi.url, '/v1/workspace/webhooks', { cookie: memberCookie });
    expect(memberList.status).toBe(403);
    expect(memberList.json).toMatchObject({ error: { code: 'ORG_ADMIN_REQUIRED' } });

    const deletedMembershipCookie = await signInWithActiveOrganization(
      deletedMembershipUser,
      owner.organization.id,
    );
    const deletedMembershipList = await apiRequest(ossApi.url, '/v1/workspace/webhooks', {
      cookie: deletedMembershipCookie,
    });
    expect(deletedMembershipList.status).toBe(403);
    expect(deletedMembershipList.json).toMatchObject({ error: { code: 'ORG_ADMIN_REQUIRED' } });

    const softDeletedCookie = await signInWithActiveOrganization(
      softDeletedOwner.user,
      softDeletedOwner.organization.id,
    );
    await prisma.user.update({
      where: { id: softDeletedOwner.user.id },
      data: { deletedAt: new Date('2026-12-30T00:00:00.000Z') },
    });
    const softDeletedResponse = await apiRequest(ossApi.url, '/v1/workspace/webhooks', {
      cookie: softDeletedCookie,
    });
    expect(softDeletedResponse.status).toBe(401);
    expect(softDeletedResponse.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });

    expect(await prisma.webhookEndpoint.count()).toBe(0);
  });

  it('allows an OSS org admin full CRUD with one-time secrets, URL guard, rotation, and tenant isolation', async () => {
    const owner = await seedOwner('crud-owner');
    const other = await seedOwner('crud-other');
    const cookie = await signInWithActiveOrganization(owner.user, owner.organization.id);
    const otherCookie = await signInWithActiveOrganization(other.user, other.organization.id);

    const unsafe = await createEndpointViaApi(ossApi.url, cookie, {
      name: 'Unsafe endpoint',
      url: 'http://127.0.0.1/hook',
    });
    expect(unsafe.status, unsafe.text).toBe(400);
    expect(unsafe.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    expect(await prisma.webhookEndpoint.count()).toBe(0);

    const created = await createEndpointViaApi(ossApi.url, cookie, {
      name: 'Operations endpoint',
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['api_triggered'],
    });
    expect(created.status, created.text).toBe(201);
    const createdBody = created.json as {
      id: string;
      secret: string;
      name: string;
      url: string;
      eventTypes: string[];
      originFilters: string[];
      enabled: boolean;
      secretLastRotatedAt: string | null;
      createdAt: string;
    };
    expect(createdBody.secret).toMatch(/^whsec_[A-Za-z0-9_-]{32}$/);
    expect(Object.keys(createdBody).sort()).toEqual([...publicEndpointKeys, 'secret'].sort());
    expect(createdBody).toMatchObject({
      name: 'Operations endpoint',
      url: SAFE_URL,
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['api_triggered'],
      enabled: true,
      secretLastRotatedAt: null,
    });
    expect(created.text.split(createdBody.secret)).toHaveLength(2);
    expect(created.text).not.toContain('secretEncrypted');

    const stored = await prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: createdBody.id },
    });
    expect(stored.orgId).toBe(owner.organization.id);
    expect(stored.secretEncrypted).not.toBe(createdBody.secret);
    expect(stored.secretEncrypted).not.toContain(createdBody.secret);
    expect(decryptWebhookEndpointSecret(stored.secretEncrypted)).toBe(createdBody.secret);

    const duplicate = await createEndpointViaApi(ossApi.url, cookie, {
      name: 'Operations endpoint',
    });
    expect(duplicate.status, duplicate.text).toBe(409);
    expect(duplicate.json).toMatchObject({ error: { code: 'WEBHOOK_ENDPOINT_NAME_CONFLICT' } });

    const listed = await apiRequest(ossApi.url, '/v1/workspace/webhooks', { cookie });
    expect(listed.status, listed.text).toBe(200);
    const listedBody = listed.json as { endpoints: Array<Record<string, unknown>> };
    expect(listedBody.endpoints).toHaveLength(1);
    expect(Object.keys(listedBody.endpoints[0]!).sort()).toEqual([...publicEndpointKeys].sort());
    expect(listed.text).not.toContain(createdBody.secret);
    expect(listed.text).not.toContain(stored.secretEncrypted);
    expect(listed.text).not.toMatch(/secretEncrypted|"secret"/);
    const trailingSlash = await apiRequest(ossApi.url, '/v1/workspace/webhooks/', {
      cookie,
    });
    expect(trailingSlash.status, trailingSlash.text).toBe(200);
    expect(trailingSlash.json).toEqual(listed.json);

    const fetched = await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, {
      cookie,
    });
    expect(fetched.status, fetched.text).toBe(200);
    expect(Object.keys(fetched.json as object).sort()).toEqual([...publicEndpointKeys].sort());
    expect(fetched.text).not.toContain(createdBody.secret);
    expect(fetched.text).not.toMatch(/secretEncrypted|"secret"/);

    const otherList = await apiRequest(ossApi.url, '/v1/workspace/webhooks', {
      cookie: otherCookie,
    });
    expect(otherList.status).toBe(200);
    expect(otherList.json).toEqual({ endpoints: [] });
    expect((await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, { cookie: otherCookie })).status).toBe(404);
    expect(
      (
        await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, {
          method: 'PATCH',
          cookie: otherCookie,
          body: { name: 'Hijacked' },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}/rotate-secret`, {
          method: 'POST',
          cookie: otherCookie,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, {
          method: 'DELETE',
          cookie: otherCookie,
        })
      ).status,
    ).toBe(404);
    expect(
      await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: createdBody.id } }),
    ).toMatchObject({ name: 'Operations endpoint', url: SAFE_URL, enabled: true });

    const patched = await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, {
      method: 'PATCH',
      cookie,
      body: {
        name: 'Renamed endpoint',
        eventTypes: ['run.started'],
        originFilters: [],
        enabled: false,
      },
    });
    expect(patched.status, patched.text).toBe(200);
    expect(patched.json).toMatchObject({
      id: createdBody.id,
      name: 'Renamed endpoint',
      eventTypes: ['run.started'],
      originFilters: [],
      enabled: false,
    });
    expect(patched.json).not.toHaveProperty('secret');
    expect(patched.text).not.toMatch(/secretEncrypted|"secret"/);
    expect(
      await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: createdBody.id } }),
    ).toMatchObject({
      name: 'Renamed endpoint',
      eventTypes: ['run.started'],
      originFilters: [],
      enabled: false,
    });

    const unsafePatch = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${createdBody.id}`,
      { method: 'PATCH', cookie, body: { url: 'http://127.0.0.1/hook' } },
    );
    expect(unsafePatch.status, unsafePatch.text).toBe(400);
    expect(unsafePatch.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    expect(
      (await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: createdBody.id } })).url,
    ).toBe(SAFE_URL);

    const rotated = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${createdBody.id}/rotate-secret`,
      { method: 'POST', cookie },
    );
    expect(rotated.status, rotated.text).toBe(200);
    const rotatedBody = rotated.json as { secret: string };
    expect(rotatedBody.secret).toMatch(/^whsec_[A-Za-z0-9_-]{32}$/);
    expect(rotatedBody.secret).not.toBe(createdBody.secret);
    expect(rotated.text.split(rotatedBody.secret)).toHaveLength(2);
    expect(rotated.text).not.toContain('secretEncrypted');

    const rotatedRow = await prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: createdBody.id },
    });
    expect(rotatedRow.secretEncrypted).not.toBe(stored.secretEncrypted);
    expect(decryptWebhookEndpointSecret(rotatedRow.secretEncrypted)).toBe(rotatedBody.secret);
    expect(rotatedRow.secretLastRotatedAt).toBeInstanceOf(Date);
    const afterRotate = await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, {
      cookie,
    });
    expect(afterRotate.text).not.toContain(rotatedBody.secret);
    expect(afterRotate.text).not.toMatch(/secretEncrypted|"secret"/);

    const deleted = await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, {
      method: 'DELETE',
      cookie,
    });
    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe('');
    expect(
      (await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, { cookie })).status,
    ).toBe(404);
    expect(
      (
        await apiRequest(ossApi.url, `/v1/workspace/webhooks/${createdBody.id}`, {
          method: 'DELETE',
          cookie,
        })
      ).status,
    ).toBe(404);
    expect(await prisma.webhookEndpoint.count()).toBe(0);
    expect(await prisma.webhookDelivery.count()).toBe(0);
  });

  it('enqueues test deliveries, paginates history, and redelivers only FAILED deliveries in-tenant', async () => {
    const owner = await seedOwner('delivery-owner');
    const other = await seedOwner('delivery-other');
    const cookie = await signInWithActiveOrganization(owner.user, owner.organization.id);
    const otherCookie = await signInWithActiveOrganization(other.user, other.organization.id);

    const createdA = await createEndpointViaApi(ossApi.url, cookie, {
      name: 'Tenant A endpoint',
    });
    expect(createdA.status, createdA.text).toBe(201);
    const createdB = await createEndpointViaApi(ossApi.url, otherCookie, {
      name: 'Tenant B endpoint',
    });
    expect(createdB.status, createdB.text).toBe(201);
    const endpointA = createdA.json as { id: string };
    const endpointB = createdB.json as { id: string };

    const enqueued = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${endpointA.id}/test`,
      { method: 'POST', cookie },
    );
    expect(enqueued.status, enqueued.text).toBe(202);
    const testDeliveryId = (enqueued.json as { deliveryId: string }).deliveryId;
    expect(typeof testDeliveryId).toBe('string');
    const testRow = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: testDeliveryId },
    });
    expect(testRow).toMatchObject({
      orgId: owner.organization.id,
      endpointId: endpointA.id,
      eventType: 'webhook.test',
      status: 'PENDING',
      attempts: 0,
    });
    expect(testRow.eventId).toMatch(/^evt_test_[0-9a-f]{24}$/);
    expect(testRow.payload).toMatchObject({
      type: 'webhook.test',
      data: { org_id: owner.organization.id, message: 'Hello, world!' },
    });

    const now = Date.now();
    const failed = await seedDelivery({
      orgId: owner.organization.id,
      endpointId: endpointA.id,
      eventId: 'evt-older-failed',
      status: 'FAILED',
      attempts: 5,
      responseStatus: 500,
      responseBody: '500 upstream failure',
      createdAt: new Date(now - 60_000),
    });
    const delivered = await seedDelivery({
      orgId: owner.organization.id,
      endpointId: endpointA.id,
      eventId: 'evt-oldest-delivered',
      status: 'DELIVERED',
      attempts: 1,
      responseStatus: 200,
      responseBody: '',
      createdAt: new Date(now - 120_000),
    });
    const otherTenantDelivery = await seedDelivery({
      orgId: other.organization.id,
      endpointId: endpointB.id,
      eventId: 'evt-other-tenant-failed',
      status: 'FAILED',
      attempts: 3,
      createdAt: new Date(now - 30_000),
    });

    const firstPage = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${endpointA.id}/deliveries?limit=2`,
      { cookie },
    );
    expect(firstPage.status, firstPage.text).toBe(200);
    const firstPageBody = firstPage.json as {
      deliveries: Array<Record<string, unknown>>;
      nextCursor: string | null;
    };
    expect(firstPageBody.deliveries.map((row) => row.id)).toEqual([testDeliveryId, failed.id]);
    expect(firstPageBody.nextCursor).toBe(failed.id);
    for (const row of firstPageBody.deliveries) {
      expect(Object.keys(row).sort()).toEqual([...deliveryKeys].sort());
    }
    expect(firstPage.text).not.toMatch(/secretEncrypted|"secret"|payload|claimToken/);

    const secondPage = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${endpointA.id}/deliveries?limit=2&cursor=${failed.id}`,
      { cookie },
    );
    expect(secondPage.status, secondPage.text).toBe(200);
    const secondPageBody = secondPage.json as {
      deliveries: Array<Record<string, unknown>>;
      nextCursor: string | null;
    };
    expect(secondPageBody.deliveries.map((row) => row.id)).toEqual([delivered.id]);
    expect(secondPageBody.nextCursor).toBeNull();

    for (const limit of ['0', '-1', '101', 'abc']) {
      const invalid = await apiRequest(
        ossApi.url,
        `/v1/workspace/webhooks/${endpointA.id}/deliveries?limit=${limit}`,
        { cookie },
      );
      expect(invalid.status, limit).toBe(400);
      expect(invalid.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    }

    const redelivered = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${endpointA.id}/deliveries/${failed.id}/redeliver`,
      { method: 'POST', cookie },
    );
    expect(redelivered.status, redelivered.text).toBe(200);
    expect(redelivered.json).toEqual({ id: failed.id, status: 'PENDING', attempts: 0 });
    const resetRow = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failed.id } });
    expect(resetRow).toMatchObject({
      orgId: owner.organization.id,
      endpointId: endpointA.id,
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: null,
      claimedAt: null,
      claimToken: null,
      responseStatus: null,
      responseBody: null,
    });

    const again = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${endpointA.id}/deliveries/${failed.id}/redeliver`,
      { method: 'POST', cookie },
    );
    expect(again.status).toBe(409);
    expect(again.json).toMatchObject({ error: { code: 'NOT_REDELIVERABLE' } });

    const notFailed = await apiRequest(
      ossApi.url,
      `/v1/workspace/webhooks/${endpointA.id}/deliveries/${delivered.id}/redeliver`,
      { method: 'POST', cookie },
    );
    expect(notFailed.status).toBe(409);
    expect(notFailed.json).toMatchObject({ error: { code: 'NOT_REDELIVERABLE' } });

    expect(
      (
        await apiRequest(
          ossApi.url,
          `/v1/workspace/webhooks/${endpointA.id}/deliveries/not-a-delivery/redeliver`,
          { method: 'POST', cookie },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await apiRequest(ossApi.url, `/v1/workspace/webhooks/${endpointB.id}/deliveries`, {
          cookie,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await apiRequest(
          ossApi.url,
          `/v1/workspace/webhooks/${endpointA.id}/deliveries/${otherTenantDelivery.id}/redeliver`,
          { method: 'POST', cookie },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await apiRequest(
          ossApi.url,
          `/v1/workspace/webhooks/${endpointB.id}/deliveries/${otherTenantDelivery.id}/redeliver`,
          { method: 'POST', cookie },
        )
      ).status,
    ).toBe(404);
    expect(
      (await apiRequest(ossApi.url, `/v1/workspace/webhooks/${endpointB.id}/test`, {
        method: 'POST',
        cookie,
      })).status,
    ).toBe(404);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: otherTenantDelivery.id } }),
    ).toMatchObject({ status: 'FAILED', attempts: 3 });
  });

  it('applies the optional loopback capability gate: allowed org succeeds and Team org gets the adapter code', async () => {
    const enterprise = await seedOwner('enterprise-org');
    const team = await seedOwner('team-org');
    const enterpriseMemberUser = await seedUser('enterprise-member');
    await seedMembership(enterprise.organization.id, enterpriseMemberUser.id, 'member');
    allowedOrgId = enterprise.organization.id;
    gateMode = 'policy';
    gateRequests = [];

    const anonymous = await apiRequest(optionBApi.url, '/v1/workspace/webhooks');
    expect(anonymous.status).toBe(401);
    expect(gateRequests).toHaveLength(0);

    const memberCookie = await signInWithActiveOrganization(
      enterpriseMemberUser,
      enterprise.organization.id,
    );
    const memberResponse = await apiRequest(optionBApi.url, '/v1/workspace/webhooks', {
      cookie: memberCookie,
    });
    expect(memberResponse.status).toBe(403);
    expect(memberResponse.json).toMatchObject({ error: { code: 'ORG_ADMIN_REQUIRED' } });
    expect(gateRequests).toHaveLength(0);

    const enterpriseCookie = await signInWithActiveOrganization(
      enterprise.user,
      enterprise.organization.id,
    );
    const allowed = await apiRequest(optionBApi.url, '/v1/workspace/webhooks', {
      cookie: enterpriseCookie,
    });
    expect(allowed.status, allowed.text).toBe(200);
    expect(allowed.json).toEqual({ endpoints: [] });
    expect(gateRequests).toHaveLength(1);
    expect(gateRequests[0]).toEqual({
      method: 'POST',
      path: '/v1/capability-check',
      body: { orgId: enterprise.organization.id, capability: 'webhooks.admin' },
      orgId: enterprise.organization.id,
      capability: 'webhooks.admin',
      authorization: `Bearer ${gateToken}`,
    });
    expect(Object.keys(gateRequests[0]!.body).sort()).toEqual(['capability', 'orgId']);

    const created = await createEndpointViaApi(optionBApi.url, enterpriseCookie, {
      name: 'Enterprise endpoint',
    });
    expect(created.status, created.text).toBe(201);
    expect(gateRequests).toHaveLength(2);

    const teamCookie = await signInWithActiveOrganization(team.user, team.organization.id);
    const denied = await apiRequest(optionBApi.url, '/v1/workspace/webhooks', {
      cookie: teamCookie,
    });
    expect(denied.status, denied.text).toBe(403);
    expect(denied.json).toEqual({
      error: { code: 'WEBHOOK_PLAN_REQUIRED', message: 'Enterprise plan required' },
    });
    expect(gateRequests).toHaveLength(3);
    expect(gateRequests[2]).toMatchObject({
      body: { orgId: team.organization.id, capability: 'webhooks.admin' },
    });
    expect(await prisma.webhookEndpoint.count({ where: { orgId: team.organization.id } })).toBe(0);

    // The OSS default API has no gate configured and never calls the loopback gate.
    const ossResponse = await apiRequest(ossApi.url, '/v1/workspace/webhooks', {
      cookie: teamCookie,
    });
    expect(ossResponse.status, ossResponse.text).toBe(200);
    expect(ossResponse.json).toEqual({ endpoints: [] });
    expect(gateRequests).toHaveLength(3);
  });

  it('fails closed with 503 for gate error, malformed response, timeout, and unreachable gate while /health stays 200', async () => {
    const enterprise = await seedOwner('gate-outage-org');
    const enterpriseCookie = await signInWithActiveOrganization(
      enterprise.user,
      enterprise.organization.id,
    );

    async function expectUnavailable(expectedGateCalls: number): Promise<HttpResult> {
      const response = await apiRequest(optionBApi.url, '/v1/workspace/webhooks', {
        cookie: enterpriseCookie,
      });
      expect(response.status, response.text).toBe(503);
      expect(response.json).toEqual({
        error: { code: 'CAPABILITY_GATE_UNAVAILABLE', message: 'capability gate unavailable' },
      });
      expect(gateRequests).toHaveLength(expectedGateCalls);
      const health = await httpRequest(`${optionBApi.url}/health`);
      expect(health.status).toBe(200);
      const ready = await httpRequest(`${optionBApi.url}/health/ready`);
      expect(ready.status).toBe(200);
      expect(gateRequests).toHaveLength(expectedGateCalls);
      return response;
    }

    gateMode = 'error';
    gateRequests = [];
    await expectUnavailable(1);

    gateMode = 'malformed';
    gateRequests = [];
    await expectUnavailable(1);

    gateMode = 'hang';
    gateRequests = [];
    const startedAt = Date.now();
    await expectUnavailable(1);
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(2_500);

    gateMode = 'policy';
    allowedOrgId = enterprise.organization.id;
    gateRequests = [];

    const closedPort = await freePort();
    const unreachableApi = await startApi({
      APP_URL: web.url,
      BETTER_AUTH_SECRET: authSecret,
      CREDENTIAL_ENCRYPTION_KEY: credentialKey,
      WEBHOOK_ADMIN_API_ENABLED: 'true',
      CAPABILITY_GATE_ENABLED: 'true',
      CAPABILITY_GATE_URL: `http://127.0.0.1:${closedPort}/v1/capability-check`,
      CAPABILITY_GATE_TIMEOUT_MS: '400',
    });
    try {
      const response = await apiRequest(unreachableApi.url, '/v1/workspace/webhooks', {
        cookie: enterpriseCookie,
      });
      expect(response.status, response.text).toBe(503);
      expect(response.json).toEqual({
        error: { code: 'CAPABILITY_GATE_UNAVAILABLE', message: 'capability gate unavailable' },
      });
      expect((await httpRequest(`${unreachableApi.url}/health`)).status).toBe(200);
      expect((await httpRequest(`${unreachableApi.url}/health/ready`)).status).toBe(200);
    } finally {
      await unreachableApi.stop();
    }
  });
});
