import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCoreApiApp } from '../../apps/api/src/app.js';
import { createLocalAuth } from '../../packages/auth/src/local-auth.js';
import {
  PrismaClient,
  type PrismaClient as CorePrismaClient,
} from '../../packages/db/src/index.js';
import { hashBootstrapToken } from '../../packages/deployment-mode/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apiRoot = resolve(repoRoot, 'apps/api');
const apiSourceRoot = resolve(apiRoot, 'src');
const webRoot = resolve(repoRoot, 'apps/web');
const webEntry = resolve(webRoot, 'server/index.js');
const apiArtifactEntry = resolve(apiRoot, 'dist/index.js');

const databaseUrl = process.env.CORE_BOOTSTRAP_CLAIM_DATABASE_URL;
const strictRun = process.env.CORE_BOOTSTRAP_CLAIM_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error(
    'CORE_BOOTSTRAP_CLAIM_DATABASE_URL is required when CORE_BOOTSTRAP_CLAIM_ACCEPTANCE=1',
  );
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_bootstrap_claim')
  ) {
    throw new Error(
      'CORE_BOOTSTRAP_CLAIM_DATABASE_URL must name an isolated loopback headways_core_bootstrap_claim database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;
const runtimeSuite =
  'bootstrap claim route over real Web-issued sessions and disposable PostgreSQL';

const authSecret = 'core-bootstrap-claim-acceptance-secret-0123456789abcdef';
const password = 'core-bootstrap-claim-acceptance-password';

function source(path: string): string {
  return readFileSync(resolve(apiRoot, path), 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256')
    .update(readFileSync(resolve(repoRoot, path)))
    .digest('hex');
}

describe('Core bootstrap claim route boundary', () => {
  it('mounts only the single authenticated POST claim route when shared Web auth is enabled', async () => {
    const prisma = new PrismaClient({
      datasourceUrl: 'postgresql://synthetic:synthetic@127.0.0.1:1/synthetic_bootstrap_claim',
    });
    try {
      const enabled = createCoreApiApp({
        prisma,
        controlPlane: {
          enabled: true,
          organizationLimit: 100,
          audience: 'https://core-api.example.test/internal/control-plane/v1',
          sender: { subject: 'synthetic-bootstrap-claim-control-plane' },
        },
        verifyWorkloadIdentity: async () => null,
        bootstrapClaim: {
          enabled: true,
          baseURL: 'https://app.example.test',
          secret: authSecret,
        },
      });
      expect(
        enabled.routes
          .filter((route) => route.method !== 'ALL')
          .map((route) => `${route.method} ${route.path}`)
          .sort(),
      ).toEqual([
        'GET /health',
        'GET /health/ready',
        'GET /internal/control-plane/v1/capabilities',
        'POST /v1/bootstrap/claim',
      ]);
      expect(
        enabled.routes.filter(
          (route) => route.method !== 'ALL' && route.path.includes('bootstrap'),
        ),
      ).toEqual([expect.objectContaining({ method: 'POST', path: '/v1/bootstrap/claim' })]);

      const disabled = createCoreApiApp({
        prisma,
        controlPlane: { enabled: false, organizationLimit: 100 },
      });
      expect(
        disabled.routes
          .filter((route) => route.method !== 'ALL')
          .map((route) => `${route.method} ${route.path}`)
          .sort(),
      ).toEqual(['GET /health', 'GET /health/ready']);
      const denied = await disabled.request('/v1/bootstrap/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ claimId: randomUUID(), token: 'synthetic-token' }),
      });
      expect(denied.status).toBe(404);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('uses the accepted local auth composition and claim transaction without a weaker credential path', () => {
    const claim = source('src/bootstrap/claim.ts');
    expect(claim).toContain('createLocalAuth');
    expect(claim).toContain("from '@headways/auth/local-auth'");
    expect(claim).toContain('claimBootstrapOwner');
    expect(claim).toContain("from '@headways/db'");
    expect(claim).toContain('.api.getSession(');
    expect(claim).toContain('isServiceAccount');
    expect(claim).toContain('deletedAt');
    expect(claim).toMatch(/sec-fetch-site/i);
    expect(claim).toMatch(/['"]origin['"]/);
    expect(claim).not.toMatch(/authorization|apiKey|api-key|bearer|x-user-id/i);
    expect(claim).not.toMatch(/trustedOrigins|cookiePrefix/);
    expect(claim).not.toMatch(/Access-Control-Allow/i);

    const config = source('src/bootstrap/config.ts');
    expect(config).toContain('APP_URL');
    expect(config).toContain('BETTER_AUTH_SECRET');
    expect(config).toContain('16');
    expect(config).not.toContain('dev-better-auth-secret');
    expect(config).not.toContain('localhost:5173');

    expect(source('src/app.ts')).toContain('/v1/bootstrap');
    expect(source('src/app.ts')).toContain('bootstrapClaim');
    expect(source('src/index.ts')).toContain('loadBootstrapClaimApiConfig');

    expect(sha256('packages/db/src/bootstrap-claim.ts')).toBe(
      'db1ed8e4cccad3ea3df8a862274eb7fb39da54115350d17896eb5684d5902ddc',
    );
    expect(sha256('packages/auth/src/local-auth.ts')).toBe(
      'c9449a30588ce9413512021923327efde7a9da0fb10a35a8a28d2ef60f88b6d4',
    );
    expect(sha256('packages/db/src/index.ts')).toBe(
      '2f8b738bef67ad5ecad8d47be8b94607459a384fb5787f0b59b6deb864b0a91b',
    );
  });

  it('uses one explicit bind host for the listener and plain-HTTP bootstrap validation', () => {
    const config = source('src/bootstrap/config.ts');
    const index = source('src/index.ts');
    expect(config).toContain('resolveCoreApiBindHost');
    expect(index).toContain('resolveCoreApiBindHost');
    expect(config).not.toContain("?? '127.0.0.1'");
  });

  it('does not add an operator, issuance, recovery, admin, machine, or customer bootstrap route', () => {
    const paths = ['bootstrap/claim.ts', 'bootstrap/config.ts', 'app.ts', 'index.ts'].map((path) =>
      source(`src/${path}`).toLowerCase(),
    );
    const combined = paths.join('\n');
    for (const forbidden of [
      '/v1/bootstrap/issue',
      '/v1/bootstrap/recover',
      '/v1/bootstrap/revoke',
      '/v1/bootstrap/admin',
      '/v1/bootstrap/provision',
      '/v1/bootstrap/mint',
      '/v1/me',
      '/v1/organizations',
    ]) {
      expect(combined).not.toContain(forbidden);
    }
    expect(combined).not.toMatch(/api[-_ ]?key|machine credential|\bbearer\b/i);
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
    const server = createServer();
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

async function startWeb(port?: number): Promise<ChildServer> {
  if (!existsSync(webEntry)) {
    throw new Error('apps/web build/server/index.js is absent; run the real React Router build');
  }
  const actualPort = port ?? (await freePort());
  const url = `http://127.0.0.1:${actualPort}`;
  let output = '';
  const child = spawn(process.execPath, [webEntry], {
    cwd: webRoot,
    env: childEnvironment({
      PORT: String(actualPort),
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

async function startApi(options: {
  webUrl: string;
  overrides?: Record<string, string | undefined>;
}): Promise<ChildServer> {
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
      APP_URL: options.webUrl,
      BETTER_AUTH_SECRET: authSecret,
      DATABASE_URL: disposableUrl,
      ...(options.overrides ?? {}),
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

async function expectApiStartupFailure(
  options: Record<string, string | undefined>,
  baseUrl: string,
  timeoutMs = 20_000,
): Promise<string> {
  const port = await freePort();
  let output = '';
  let listening = false;
  const child = spawn(process.execPath, [apiArtifactEntry], {
    cwd: apiRoot,
    env: childEnvironment({
      PORT: String(port),
      APP_URL: baseUrl,
      BETTER_AUTH_SECRET: authSecret,
      DATABASE_URL: disposableUrl,
      ...options,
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
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (output.includes('[headways/api] listening on')) {
      listening = true;
      break;
    }
    if (child.exitCode !== null || child.signalCode !== null) break;
    await delay(25);
  }
  const exitCode = child.exitCode;
  await stopChild(child);
  if (listening) throw new Error(`API unexpectedly listened:\n${output}`);
  if (exitCode === null) throw new Error(`API did not refuse startup in time:\n${output}`);
  expect(exitCode).not.toBe(0);
  expect(output).not.toContain('[headways/api] listening on');
  return output;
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
    rawBody?: string;
  } = {},
): Promise<HttpResult> {
  const headers = new Headers(options.headers);
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
    body = options.rawBody;
  } else if (options.body !== undefined) {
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
  return {
    status: response.status,
    text,
    json,
    setCookie: response.headers.getSetCookie(),
  };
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

function decodeBase32(value: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = value.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let accumulator = 0;
  const bytes: number[] = [];
  for (const character of clean) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error(`invalid base32 character ${character}`);
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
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

runtimeDescribe(runtimeSuite, () => {
  let prisma: CorePrismaClient;
  let web: ChildServer;
  let api: ChildServer;
  let webPort: number;
  let codeGenerator: ReturnType<typeof createLocalAuth> | undefined;

  async function clean() {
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
    codeGenerator = undefined;
  }

  async function createInstallation(mode: 'self_hosted' | 'managed_shared') {
    return prisma.installation.create({
      data: {
        mode,
        releaseVersion: '0.0.0',
        schemaVersion: '2026.12.0',
        deploymentContractVersion: '1.0.0',
        controlPlaneContractVersion: mode === 'managed_shared' ? '1.0.0' : null,
        archiveFormatVersion: '1.0.0',
      },
    });
  }

  async function seedUser(email = `bootstrap-claim-${randomUUID()}@example.test`) {
    const user = await prisma.user.create({
      data: { email, name: 'Bootstrap Claim Synthetic', emailVerified: true },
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

  async function createProvisionedOrganization(ownerId: string, name: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId, slug: `synthetic-${randomUUID()}`, name },
      });
    });
  }

  async function seedClaim(input: {
    installationId: string;
    organizationId: string;
    token: string;
  }) {
    return prisma.bootstrapClaim.create({
      data: {
        installationId: input.installationId,
        organizationId: input.organizationId,
        tokenHash: Buffer.from(hashBootstrapToken(input.token).slice('sha256:'.length), 'hex'),
        expiresAt: new Date(Date.now() + 3_600_000),
        authorizedBy: 'operator',
      },
    });
  }

  async function seedSelfHosted() {
    const installation = await createInstallation('self_hosted');
    const owner = await seedUser();
    const organization = await prisma.organization.create({
      data: { ownerId: owner.id, slug: `synthetic-${randomUUID()}`, name: 'Synthetic Org' },
    });
    const token = `bootstrap-token-${randomUUID()}`;
    const claim = await seedClaim({
      installationId: installation.id,
      organizationId: organization.id,
      token,
    });
    return { installation, owner, organization, claim, token };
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

  async function postClaim(
    apiUrl: string,
    options: {
      body?: unknown;
      rawBody?: string;
      cookie?: string;
      headers?: Record<string, string>;
    },
  ): Promise<HttpResult> {
    return httpRequest(`${apiUrl}/v1/bootstrap/claim`, {
      method: 'POST',
      headers: {
        ...(options.cookie ? { cookie: options.cookie } : {}),
        ...(options.headers ?? {}),
      },
      ...(options.body === undefined ? {} : { body: options.body }),
      ...(options.rawBody === undefined ? {} : { rawBody: options.rawBody }),
    });
  }

  async function assertPendingWithoutMembership(claimId: string, organizationId: string) {
    expect(await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claimId } })).toMatchObject(
      { status: 'pending', claimedAt: null, claimedByUserId: null },
    );
    expect(await prisma.orgMember.count({ where: { organizationId } })).toBe(0);
  }

  function totpCode(secret: string): Promise<string> {
    codeGenerator ??= createLocalAuth({
      prisma: prisma as never,
      baseURL: 'http://127.0.0.1',
      secret: authSecret,
      emailPasswordLoginEnabled: true,
    });
    return (codeGenerator.api.generateTOTP({ body: { secret } }) as Promise<{ code: string }>).then(
      (result) => result.code,
    );
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
    webPort = await freePort();
    api = await startApi({ webUrl: `http://127.0.0.1:${webPort}` });
    sharedChildren = new Set([api.child]);
  });

  afterAll(async () => {
    for (const child of [...liveChildren]) await stopChild(child);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    web = await startWeb(webPort);
  });

  afterEach(async () => {
    for (const child of [...liveChildren]) {
      if (!sharedChildren.has(child)) await stopChild(child);
    }
    await clean();
  });

  it('denies missing, malformed, bearer-only, and tampered sessions, then redeems through the real Web-issued cookie', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const body = { claimId: claim.id, token };

    const anonymous = await postClaim(api.url, { body });
    expect(anonymous.status).toBe(401);
    expect(anonymous.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });

    const machine = await postClaim(api.url, {
      body,
      headers: {
        authorization: 'Bearer synthetic-machine-credential',
        'x-user-id': owner.id,
      },
    });
    expect(machine.status).toBe(401);
    expect(machine.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });

    const tampered = await postClaim(api.url, {
      body,
      cookie: 'better-auth.session_token=not-a-real-signed-session',
    });
    expect(tampered.status).toBe(401);
    expect(tampered.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });

    await assertPendingWithoutMembership(claim.id, organization.id);

    const cookie = await signIn(owner.email);
    expect(cookie).toContain('better-auth.session_token=');
    const redeemed = await postClaim(api.url, { body, cookie });
    expect(redeemed.status, redeemed.text).toBe(200);
    expect(redeemed.json).toEqual({
      ok: true,
      claimId: claim.id,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: false,
    });
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } }),
    ).toMatchObject({ status: 'claimed', claimedByUserId: owner.id });
    expect(
      await prisma.orgMember.findUniqueOrThrow({
        where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
      }),
    ).toMatchObject({ role: 'owner', identityState: 'active', deletedAt: null });
  });

  it('rejects malformed claim bodies and never takes a user id from the body or a header', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const cookie = await signIn(owner.email);

    const malformed = [
      { body: { claimId: claim.id, token, userId: owner.id } },
      { body: { claimId: 'not-a-uuid', token } },
      { body: { claimId: claim.id, token: '' } },
      { body: { claimId: claim.id } },
      { body: { claimId: claim.id, token, extra: true } },
      { body: [claim.id, token] },
      { rawBody: '{' },
    ];
    for (const entry of malformed) {
      const response = await postClaim(api.url, { ...entry, cookie });
      expect(response.status, response.text).toBe(400);
      expect(response.json).toMatchObject({ error: { code: 'INVALID_CLAIM_REQUEST' } });
    }

    const other = await seedUser();
    const otherCookie = await signIn(other.email);
    const headerAttempt = await postClaim(api.url, {
      body: { claimId: claim.id, token },
      cookie: otherCookie,
      headers: { 'x-user-id': owner.id },
    });
    expect(headerAttempt.status, headerAttempt.text).toBe(403);
    expect(headerAttempt.json).toMatchObject({ error: { code: 'NOT_AUTHORIZED_OWNER' } });

    const anonymousHeader = await postClaim(api.url, {
      body: { claimId: claim.id, token, userId: owner.id },
      headers: { 'x-user-id': owner.id },
    });
    expect(anonymousHeader.status).toBe(401);

    await assertPendingWithoutMembership(claim.id, organization.id);
  });

  it('denies a bad claim token, preserves one-use replay without mutation, and rejects a later different user', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const cookie = await signIn(owner.email);

    const wrongToken = await postClaim(api.url, {
      body: { claimId: claim.id, token: 'wrong-claim-token' },
      cookie,
    });
    expect(wrongToken.status).toBe(403);
    expect(wrongToken.json).toMatchObject({ error: { code: 'INVALID_TOKEN' } });
    await assertPendingWithoutMembership(claim.id, organization.id);

    const first = await postClaim(api.url, { body: { claimId: claim.id, token }, cookie });
    expect(first.status, first.text).toBe(200);
    expect(first.json).toMatchObject({ ok: true, alreadyClaimed: false });

    const claimBeforeRetry = await prisma.bootstrapClaim.findUniqueOrThrow({
      where: { id: claim.id },
    });
    const memberBeforeRetry = await prisma.orgMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
    });

    const replay = await postClaim(api.url, { body: { claimId: claim.id, token }, cookie });
    expect(replay.status, replay.text).toBe(200);
    expect(replay.json).toEqual({
      ok: true,
      claimId: claim.id,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: true,
    });
    expect(await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } })).toEqual(
      claimBeforeRetry,
    );
    expect(
      await prisma.orgMember.findUniqueOrThrow({
        where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
      }),
    ).toEqual(memberBeforeRetry);

    const other = await seedUser();
    const otherCookie = await signIn(other.email);
    const otherAttempt = await postClaim(api.url, {
      body: { claimId: claim.id, token },
      cookie: otherCookie,
    });
    expect(otherAttempt.status).toBe(409);
    expect(otherAttempt.json).toMatchObject({ error: { code: 'CLAIMED_BY_OTHER_USER' } });
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: other.id },
      }),
    ).toBe(0);
    expect(await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } })).toEqual(
      claimBeforeRetry,
    );
  });

  it('denies cross-tenant redemption in managed_shared mode and then allows the owning tenant', async () => {
    const installation = await createInstallation('managed_shared');
    const ownerA = await seedUser();
    const ownerB = await seedUser();
    const organizationA = await createProvisionedOrganization(ownerA.id, 'Tenant A');
    const organizationB = await createProvisionedOrganization(ownerB.id, 'Tenant B');
    const token = `bootstrap-token-${randomUUID()}`;
    const claimB = await seedClaim({
      installationId: installation.id,
      organizationId: organizationB.id,
      token,
    });

    const cookieA = await signIn(ownerA.email);
    const crossTenant = await postClaim(api.url, {
      body: { claimId: claimB.id, token },
      cookie: cookieA,
      headers: { 'x-user-id': ownerB.id },
    });
    expect(crossTenant.status).toBe(403);
    expect(crossTenant.json).toMatchObject({ error: { code: 'NOT_AUTHORIZED_OWNER' } });
    await assertPendingWithoutMembership(claimB.id, organizationB.id);
    expect(await prisma.orgMember.count({ where: { organizationId: organizationA.id } })).toBe(0);

    const cookieB = await signIn(ownerB.email);
    const owningTenant = await postClaim(api.url, {
      body: { claimId: claimB.id, token },
      cookie: cookieB,
    });
    expect(owningTenant.status, owningTenant.text).toBe(200);
    expect(owningTenant.json).toMatchObject({
      ok: true,
      organizationId: organizationB.id,
      alreadyClaimed: false,
    });
    expect(
      await prisma.orgMember.findMany({ where: { organizationId: organizationB.id } }),
    ).toEqual([
      expect.objectContaining({
        userId: ownerB.id,
        role: 'owner',
        identityState: 'active',
        deletedAt: null,
      }),
    ]);
    expect(await prisma.orgMember.count({ where: { organizationId: organizationA.id } })).toBe(0);
  });

  it('preserves the stock Web origin and cross-site fetch boundary without trusting forwarding headers', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const cookie = await signIn(owner.email);
    const body = { claimId: claim.id, token };

    const evilOrigin = await postClaim(api.url, {
      body,
      cookie,
      headers: { origin: 'https://evil.example' },
    });
    expect(evilOrigin.status).toBe(403);
    expect(evilOrigin.text).toBe('Cross-origin request blocked.');

    const nullOrigin = await postClaim(api.url, {
      body,
      cookie,
      headers: { origin: 'null' },
    });
    expect(nullOrigin.status).toBe(403);

    const crossSite = await postClaim(api.url, {
      body,
      cookie,
      headers: {
        'sec-fetch-site': 'cross-site',
        'x-forwarded-host': new URL(web.url).host,
      },
    });
    expect(crossSite.status).toBe(403);

    const sameSite = await postClaim(api.url, {
      body,
      cookie,
      headers: { 'sec-fetch-site': 'same-site' },
    });
    expect(sameSite.status).toBe(403);

    await assertPendingWithoutMembership(claim.id, organization.id);

    const sameOrigin = await postClaim(api.url, {
      body,
      cookie,
      headers: {
        origin: web.url,
        'sec-fetch-site': 'cross-site',
        'x-forwarded-host': 'evil.example',
        'x-forwarded-proto': 'http',
      },
    });
    expect(sameOrigin.status, sameOrigin.text).toBe(200);
    expect(sameOrigin.json).toMatchObject({ ok: true, alreadyClaimed: false });
  });

  it('treats a signed-out Web session as unauthenticated', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const cookie = await signIn(owner.email);
    const signOut = await httpRequest(`${web.url}/api/auth/sign-out`, {
      method: 'POST',
      headers: { origin: web.url, cookie },
      body: {},
    });
    expect(signOut.status, signOut.text).toBe(200);
    expect(await prisma.session.count()).toBe(0);

    const response = await postClaim(api.url, {
      body: { claimId: claim.id, token },
      cookie,
    });
    expect(response.status).toBe(401);
    expect(response.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });
    await assertPendingWithoutMembership(claim.id, organization.id);
  });

  it('denies a live user who is reclassified as a service account or soft-deleted, then accepts once eligible', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const cookie = await signIn(owner.email);
    expect(await prisma.session.count()).toBe(1);

    await prisma.user.update({ where: { id: owner.id }, data: { isServiceAccount: true } });
    const serviceAccount = await postClaim(api.url, {
      body: { claimId: claim.id, token },
      cookie,
    });
    expect(serviceAccount.status).toBe(401);
    expect(serviceAccount.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });
    await assertPendingWithoutMembership(claim.id, organization.id);
    expect(await prisma.session.count()).toBe(1);

    await prisma.user.update({
      where: { id: owner.id },
      data: { isServiceAccount: false, deletedAt: new Date('2026-12-28T12:00:00.000Z') },
    });
    const deleted = await postClaim(api.url, {
      body: { claimId: claim.id, token },
      cookie,
    });
    expect(deleted.status).toBe(401);
    await assertPendingWithoutMembership(claim.id, organization.id);
    expect(await prisma.session.count()).toBe(1);

    await prisma.user.update({
      where: { id: owner.id },
      data: { deletedAt: null },
    });
    const eligible = await postClaim(api.url, { body: { claimId: claim.id, token }, cookie });
    expect(eligible.status, eligible.text).toBe(200);
    expect(eligible.json).toMatchObject({ ok: true, alreadyClaimed: false });
  });

  it('does not let a two-factor challenge cookie authorize the claim, but accepts the completed Web MFA session', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const firstSession = await signIn(owner.email);

    const enable = await httpRequest(`${web.url}/api/auth/two-factor/enable`, {
      method: 'POST',
      headers: { origin: web.url, cookie: firstSession },
      body: { password },
    });
    expect(enable.status, enable.text).toBe(200);
    const enabled = enable.json as { totpURI: string; backupCodes: string[] };
    const encodedSecret = new URL(enabled.totpURI).searchParams.get('secret');
    expect(encodedSecret).toBeTruthy();
    const totpSecret = decodeBase32(encodedSecret!);

    const verifyEnable = await httpRequest(`${web.url}/api/auth/two-factor/verify-totp`, {
      method: 'POST',
      headers: { origin: web.url, cookie: firstSession },
      body: { code: await totpCode(totpSecret) },
    });
    expect(verifyEnable.status, verifyEnable.text).toBe(200);
    expect(
      (await prisma.twoFactor.findFirstOrThrow({ where: { userId: owner.id } })).verified,
    ).toBe(true);

    const signOut = await httpRequest(`${web.url}/api/auth/sign-out`, {
      method: 'POST',
      headers: { origin: web.url, cookie: mergeCookies(firstSession, verifyEnable) },
      body: {},
    });
    expect(signOut.status, signOut.text).toBe(200);
    expect(await prisma.session.count()).toBe(0);

    const challenged = await httpRequest(`${web.url}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { origin: web.url },
      body: { email: owner.email, password },
    });
    expect(challenged.status, challenged.text).toBe(200);
    expect(challenged.json).toMatchObject({ twoFactorRedirect: true });
    expect(await prisma.session.count()).toBe(0);
    const challengeCookie = mergeCookies('', challenged);
    expect(challengeCookie).toContain('.two_factor=');

    const pendingAttempt = await postClaim(api.url, {
      body: { claimId: claim.id, token },
      cookie: challengeCookie,
    });
    expect(pendingAttempt.status).toBe(401);
    expect(pendingAttempt.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });
    await assertPendingWithoutMembership(claim.id, organization.id);

    const verified = await httpRequest(`${web.url}/api/auth/two-factor/verify-totp`, {
      method: 'POST',
      headers: { origin: web.url, cookie: challengeCookie },
      body: { code: await totpCode(totpSecret) },
    });
    expect(verified.status, verified.text).toBe(200);
    const sessionCookie = mergeCookies(challengeCookie, verified);

    const redeemed = await postClaim(api.url, {
      body: { claimId: claim.id, token },
      cookie: sessionCookie,
      headers: { origin: web.url },
    });
    expect(redeemed.status, redeemed.text).toBe(200);
    expect(redeemed.json).toMatchObject({ ok: true, alreadyClaimed: false });
  }, 30_000);

  it('keeps the route disabled for missing or incomplete auth settings and fails closed on invalid supplied config', async () => {
    const { owner, organization, claim, token } = await seedSelfHosted();
    const cookie = await signIn(owner.email);
    const body = { claimId: claim.id, token };

    const missing = await startApi({
      webUrl: web.url,
      overrides: { APP_URL: undefined, BETTER_AUTH_SECRET: undefined },
    });
    const missingResponse = await postClaim(missing.url, { body, cookie });
    expect(missingResponse.status).toBe(404);
    const missingHealth = await httpRequest(`${missing.url}/health`);
    expect(missingHealth.status).toBe(200);
    const missingReady = await httpRequest(`${missing.url}/health/ready`);
    expect(missingReady.status).toBe(200);
    const missingCapabilities = await httpRequest(
      `${missing.url}/internal/control-plane/v1/capabilities`,
    );
    expect(missingCapabilities.status).toBe(404);
    await missing.stop();

    const incomplete = await startApi({
      webUrl: web.url,
      overrides: { APP_URL: undefined },
    });
    const incompleteResponse = await postClaim(incomplete.url, { body, cookie });
    expect(incompleteResponse.status).toBe(404);
    await incomplete.stop();
    await assertPendingWithoutMembership(claim.id, organization.id);

    const shortSecret = await expectApiStartupFailure({ BETTER_AUTH_SECRET: 'too-short' }, web.url);
    expect(shortSecret).toContain('BETTER_AUTH_SECRET');

    const badOrigin = await expectApiStartupFailure({ APP_URL: `${web.url}/path` }, web.url);
    expect(badOrigin).toContain('APP_URL');

    const nonLoopbackHttp = await expectApiStartupFailure(
      { APP_URL: 'http://app.example.test:80', HOST: '127.0.0.1' },
      web.url,
    );
    expect(nonLoopbackHttp).toMatch(/https|loopback/i);

    const badSecretWithMissingOrigin = await startApi({
      webUrl: web.url,
      overrides: { APP_URL: undefined, BETTER_AUTH_SECRET: 'too-short' },
    });
    // Incomplete settings stay disabled even when the remaining supplied value is short.
    const incompleteWithShortSecret = await postClaim(badSecretWithMissingOrigin.url, {
      body,
      cookie,
    });
    expect(incompleteWithShortSecret.status).toBe(404);
    await badSecretWithMissingOrigin.stop();
    await assertPendingWithoutMembership(claim.id, organization.id);
  }, 120_000);

  it('requires an explicit loopback HOST for the plain-HTTP bootstrap exception', async () => {
    const { owner, claim, token } = await seedSelfHosted();
    const cookie = await signIn(owner.email);
    const body = { claimId: claim.id, token };

    const missingHost = await expectApiStartupFailure({ HOST: undefined }, web.url);
    expect(missingHost).toMatch(/HOST|loopback/i);

    const wildcardHost = await expectApiStartupFailure({ HOST: '0.0.0.0' }, web.url);
    expect(wildcardHost).toMatch(/HOST|loopback/i);

    const explicit = await startApi({ webUrl: web.url, overrides: { HOST: '127.0.0.1' } });
    try {
      const redeemed = await postClaim(explicit.url, {
        body,
        cookie,
        headers: { origin: web.url },
      });
      expect(redeemed.status, redeemed.text).toBe(200);
      expect(redeemed.json).toMatchObject({ ok: true, alreadyClaimed: false });
    } finally {
      await explicit.stop();
    }
  }, 60_000);

  it('serves only the claim POST on the enabled route and keeps the earlier API contract surface', async () => {
    const { claim, token } = await seedSelfHosted();
    const health = await httpRequest(`${api.url}/health`);
    expect(health.status).toBe(200);
    expect(health.json).toEqual({ status: 'ok' });
    const ready = await httpRequest(`${api.url}/health/ready`);
    expect(ready.status).toBe(200);
    expect(ready.json).toMatchObject({ status: 'ready', database: 'ok' });
    expect((await httpRequest(`${api.url}/internal/control-plane/v1/capabilities`)).status).toBe(
      404,
    );

    expect((await httpRequest(`${api.url}/v1/bootstrap/claim`)).status).toBe(404);
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      const response = await httpRequest(`${api.url}/v1/bootstrap/claim`, {
        method,
        headers: { origin: web.url },
        body: { claimId: claim.id, token },
      });
      expect(response.status).toBe(404);
    }
    for (const path of [
      '/v1/bootstrap',
      '/v1/bootstrap/issue',
      '/v1/bootstrap/recover',
      '/v1/me',
      '/v1/organizations',
    ]) {
      expect((await httpRequest(`${api.url}${path}`)).status).toBe(404);
    }
  });
});
