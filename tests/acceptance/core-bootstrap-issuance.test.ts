import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes, randomUUID, scrypt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PrismaClient,
  type PrismaClient as CorePrismaClient,
  claimBootstrapOwner,
  issueBootstrapClaim,
  recoverBootstrapClaim,
} from '../../packages/db/src/index.js';
import {
  hashBootstrapToken,
  type BootstrapClaimObserver,
  type BootstrapClaimSignal,
} from '../../packages/deployment-mode/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apiRoot = resolve(repoRoot, 'apps/api');
const webRoot = resolve(repoRoot, 'apps/web');
const webEntry = resolve(webRoot, 'server/index.js');
const apiArtifactEntry = resolve(apiRoot, 'dist/index.js');

const databaseUrl = process.env.CORE_BOOTSTRAP_ISSUANCE_DATABASE_URL;
const strictRun = process.env.CORE_BOOTSTRAP_ISSUANCE_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error(
    'CORE_BOOTSTRAP_ISSUANCE_DATABASE_URL is required when CORE_BOOTSTRAP_ISSUANCE_ACCEPTANCE=1',
  );
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_bootstrap_issuance')
  ) {
    throw new Error(
      'CORE_BOOTSTRAP_ISSUANCE_DATABASE_URL must name an isolated loopback headways_core_bootstrap_issuance database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;
const runtimeSuite =
  'bootstrap issuance and recovery over real Web sessions and disposable PostgreSQL';

const authSecret = 'core-bootstrap-issuance-acceptance-secret-0123456789abcdef';
const password = 'core-bootstrap-issuance-acceptance-password';
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function source(path: string): string {
  return readFileSync(resolve(repoRoot, path), 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256')
    .update(readFileSync(resolve(repoRoot, path)))
    .digest('hex');
}

describe('Core bootstrap issuance boundary', () => {
  it('keeps issuance and recovery deployment-local, locking claim rows and hashing tokens only', () => {
    const issue = source('packages/db/src/bootstrap-issue.ts');
    expect(issue).toContain('$transaction');
    expect(issue).toContain('FOR UPDATE');
    expect(issue).toContain("randomBytes(32).toString('base64url')");
    expect(issue).toContain('hashBootstrapToken');
    expect(issue).toContain('createBootstrapClaim');
    expect(issue).toContain('revokeBootstrapClaim');
    expect(issue).toContain('tokenHash');
    expect(issue).toMatch(/FROM "installations"[\s\S]*FOR UPDATE/);
    expect(issue).toMatch(/FROM "organizations"[\s\S]*FOR UPDATE/);
    expect(issue).toMatch(/FROM "bootstrap_claims"[\s\S]*FOR UPDATE/);
    expect(issue).not.toMatch(/console\.(?:log|info|warn|error|debug)/);
    expect(issue).not.toMatch(/\/v1\/bootstrap|createServer|fetch\(|process\.env/);
    expect(issue).not.toContain('orgMember');
    expect(issue).not.toContain('organization.create');
    expect(issue).not.toContain('claimBootstrapOwner');
    expect(sha256('packages/db/src/bootstrap-issue.ts')).toMatch(/^[0-9a-f]{64}$/);

    const index = source('packages/db/src/index.ts');
    expect(index).toMatch(/issueBootstrapClaim[\s\S]*from '\.\/bootstrap-issue\.js'/);
    expect(index).toMatch(/recoverBootstrapClaim[\s\S]*from '\.\/bootstrap-issue\.js'/);

    const schema = source('packages/db/prisma/schema.prisma');
    const model = /model BootstrapClaim \{([\s\S]*?)\n\}/.exec(schema)?.[1];
    expect(model).toBeDefined();
    expect(model).toMatch(/\btokenHash\s+Bytes/);
    expect(model).not.toMatch(/\btoken\s+String/);
    expect(model).toContain('@@map("bootstrap_claims")');
  });

  it('adds no operator, issuance, recovery, or alternate-writer HTTP route', () => {
    const apiSources = [
      'apps/api/src/app.ts',
      'apps/api/src/bootstrap/claim.ts',
      'apps/api/src/bootstrap/config.ts',
      'apps/api/src/index.ts',
    ]
      .map((path) => source(path).toLowerCase())
      .join('\n');
    for (const forbidden of [
      '/v1/bootstrap/issue',
      '/v1/bootstrap/recover',
      '/v1/bootstrap/revoke',
      '/v1/bootstrap/admin',
      '/v1/bootstrap/provision',
      '/v1/bootstrap/mint',
      '/v1/bootstrap/reset',
    ]) {
      expect(apiSources).not.toContain(forbidden);
    }
    expect(apiSources).not.toMatch(/api[-_ ]?key|machine credential|\bbearer\b/i);

    const claimRoute = source('apps/api/src/bootstrap/claim.ts');
    expect(claimRoute).toContain('createLocalAuth');
    expect(claimRoute).toContain('claimBootstrapOwner');
    expect(claimRoute).toMatch(/routes\.post\('\/claim'/);
  });

  it('ships an operator runbook covering issuance, expiry, revocation, single use, and closure', () => {
    const doc = source('docs/operator-bootstrap-recovery.md');
    for (const required of [
      'issueBootstrapClaim',
      'recoverBootstrapClaim',
      'ALREADY_CLAIMED',
      'PENDING_CLAIM_EXISTS',
      'ORGANIZATION_LIMIT_REACHED',
      'TOKEN_CONFLICT',
      'revokedClaimIds',
      'single-use',
      'tokenHash',
      'FOR UPDATE',
      'managed_shared',
      'adds no HTTP route',
      'plaintext token',
    ]) {
      expect(doc, `missing runbook content: ${required}`).toContain(required);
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

async function startApi(options: { webUrl: string }): Promise<ChildServer> {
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

function createHoldGate(): {
  held: Promise<void>;
  wait: Promise<void>;
  markHeld: () => void;
  release: () => void;
} {
  let markHeld: () => void = () => {};
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    markHeld = resolve;
  });
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, wait, markHeld, release };
}

runtimeDescribe(runtimeSuite, () => {
  let prisma: CorePrismaClient;
  let web: ChildServer;
  let api: ChildServer;
  let webPort: number;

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

  async function seedUser(email = `bootstrap-issuance-${randomUUID()}@example.test`) {
    const user = await prisma.user.create({
      data: { email, name: 'Bootstrap Issuance Synthetic', emailVerified: true },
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
    options: { body: unknown; cookie: string; headers?: Record<string, string> },
  ): Promise<HttpResult> {
    return httpRequest(`${apiUrl}/v1/bootstrap/claim`, {
      method: 'POST',
      headers: { cookie: options.cookie, ...(options.headers ?? {}) },
      body: options.body,
    });
  }

  async function blockedSessionCount(): Promise<number> {
    const rows = await prisma.$queryRaw<Array<{ blocked: number }>>`
      SELECT count(*)::int AS "blocked"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND cardinality(pg_blocking_pids(pid)) > 0
    `;
    return rows[0]?.blocked ?? 0;
  }

  async function waitForBlockedSessions(
    count: number,
    description: string,
    timeoutMs = 10_000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await blockedSessionCount()) >= count) return;
      await delay(20);
    }
    throw new Error(`timed out waiting for ${description}`);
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

  it('issues a deployment-authorized claim that redeems once through a stock Web session and then closes bootstrap', async () => {
    const installation = await createInstallation('self_hosted');
    const owner = await seedUser();
    const organization = await prisma.organization.create({
      data: { ownerId: owner.id, slug: `issuance-${randomUUID()}`, name: 'Bootstrap Issuance Org' },
    });
    const events: BootstrapClaimSignal[] = [];
    const observer: BootstrapClaimObserver = (signal) => events.push(signal);

    const issued = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-issuance-acceptance',
      observer,
    });
    if (!issued.ok) throw new Error(`issuance failed: ${issued.code}`);
    expect(Object.keys(issued).sort()).toEqual([
      'claimId',
      'expiresAt',
      'installationId',
      'ok',
      'organizationId',
      'token',
    ]);
    expect(issued.claimId).toMatch(UUID_V4_PATTERN);
    expect(issued.token).toMatch(TOKEN_PATTERN);
    expect(issued.installationId).toBe(installation.id);
    expect(issued.organizationId).toBe(organization.id);
    const expiresAtMs = Date.parse(issued.expiresAt);
    expect(Number.isFinite(expiresAtMs)).toBe(true);
    expect(expiresAtMs).toBeGreaterThan(Date.now());
    expect(expiresAtMs).toBeLessThanOrEqual(Date.now() + 15 * 60 * 1000 + 5_000);

    const stored = await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: issued.claimId } });
    expect(stored).toMatchObject({
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-issuance-acceptance',
      status: 'pending',
      claimedAt: null,
      claimedByUserId: null,
    });
    expect(stored.expiresAt.toISOString()).toBe(issued.expiresAt);
    const storedHash = Buffer.from(stored.tokenHash);
    expect(storedHash).toHaveLength(32);
    expect(storedHash.equals(createHash('sha256').update(issued.token, 'utf8').digest())).toBe(
      true,
    );
    expect(storedHash.toString('hex')).toBe(
      hashBootstrapToken(issued.token).slice('sha256:'.length),
    );

    const columns = await prisma.$queryRawUnsafe<Array<{ column_name: string }>>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bootstrap_claims' ORDER BY ordinal_position",
    );
    expect(columns.map((column) => column.column_name)).toEqual([
      'id',
      'installation_id',
      'organization_id',
      'token_hash',
      'expires_at',
      'claimed_at',
      'claimed_by_user_id',
      'authorized_by',
      'status',
      'created_at',
      'updated_at',
    ]);
    expect(columns.map((column) => column.column_name)).not.toContain('token');

    expect(events.map((event) => `${event.kind}:${event.event}`)).toEqual([
      'audit:bootstrap.claim.created',
      'log:bootstrap.claim.created',
      'metric:bootstrap.claim.created',
    ]);
    expect(events.every((event) => event.redacted && event.outcome === 'success')).toBe(true);
    expect(events.every((event) => event.claimId === issued.claimId)).toBe(true);
    expect(JSON.stringify(events)).not.toContain(issued.token);
    expect(JSON.stringify(stored)).not.toContain(issued.token);

    const duplicateIssue = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-issuance-acceptance',
    });
    expect(duplicateIssue).toEqual({ ok: false, code: 'PENDING_CLAIM_EXISTS' });
    expect(await prisma.bootstrapClaim.count()).toBe(1);
    expect(await prisma.orgMember.count()).toBe(0);

    const cookie = await signIn(owner.email);
    expect(cookie).toContain('better-auth.session_token=');
    expect(await prisma.session.count()).toBe(1);

    const redeemed = await postClaim(api.url, {
      body: { claimId: issued.claimId, token: issued.token },
      cookie,
      headers: { origin: web.url },
    });
    expect(redeemed.status, redeemed.text).toBe(200);
    expect(redeemed.json).toEqual({
      ok: true,
      claimId: issued.claimId,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: false,
    });
    const claimedRow = await prisma.bootstrapClaim.findUniqueOrThrow({
      where: { id: issued.claimId },
    });
    expect(claimedRow).toMatchObject({
      status: 'claimed',
      claimedByUserId: owner.id,
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-issuance-acceptance',
    });
    expect(claimedRow.claimedAt).toBeInstanceOf(Date);
    expect(Buffer.from(claimedRow.tokenHash).equals(storedHash)).toBe(true);
    const membership = await prisma.orgMember.findMany({
      where: { organizationId: organization.id },
    });
    expect(membership).toEqual([
      expect.objectContaining({
        userId: owner.id,
        role: 'owner',
        identityState: 'active',
        deletedAt: null,
      }),
    ]);

    const replay = await postClaim(api.url, {
      body: { claimId: issued.claimId, token: issued.token },
      cookie,
      headers: { origin: web.url },
    });
    expect(replay.status, replay.text).toBe(200);
    expect(replay.json).toEqual({
      ok: true,
      claimId: issued.claimId,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: true,
    });
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: issued.claimId } }),
    ).toEqual(claimedRow);
    expect(await prisma.orgMember.findMany({ where: { organizationId: organization.id } })).toEqual(
      membership,
    );

    const other = await seedUser();
    const otherCookie = await signIn(other.email);
    const otherAttempt = await postClaim(api.url, {
      body: { claimId: issued.claimId, token: issued.token },
      cookie: otherCookie,
      headers: { origin: web.url },
    });
    expect(otherAttempt.status, otherAttempt.text).toBe(409);
    expect(otherAttempt.json).toEqual({ error: { code: 'CLAIMED_BY_OTHER_USER' } });
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: other.id },
      }),
    ).toBe(0);
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: issued.claimId } }),
    ).toEqual(claimedRow);

    const postClaimIssue = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-issuance-acceptance',
    });
    expect(postClaimIssue).toEqual({ ok: false, code: 'ALREADY_CLAIMED' });
    const postClaimRecover = await recoverBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:post-claim-recovery-attempt',
    });
    expect(postClaimRecover).toEqual({ ok: false, code: 'ALREADY_CLAIMED' });
    expect(await prisma.bootstrapClaim.count()).toBe(1);
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: issued.claimId } }),
    ).toEqual(claimedRow);
    expect(await prisma.orgMember.findMany({ where: { organizationId: organization.id } })).toEqual(
      membership,
    );
  }, 60_000);

  it('recovers a pending claim atomically, revokes every old token, and redeems only the replacement', async () => {
    const installation = await createInstallation('self_hosted');
    const owner = await seedUser();
    const organization = await prisma.organization.create({
      data: { ownerId: owner.id, slug: `recovery-${randomUUID()}`, name: 'Bootstrap Recovery Org' },
    });
    const expiredClock = new Date(Date.now() - 60 * 60 * 1000);
    const first = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-recovery-acceptance',
      now: expiredClock,
      ttlMs: 5 * 60 * 1000,
    });
    if (!first.ok) throw new Error(`first issuance failed: ${first.code}`);
    const firstRow = await prisma.bootstrapClaim.findUniqueOrThrow({
      where: { id: first.claimId },
    });
    expect(firstRow.status).toBe('pending');
    expect(firstRow.expiresAt.getTime()).toBeLessThan(Date.now());

    const second = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-recovery-acceptance',
    });
    if (!second.ok) {
      throw new Error(`expected an expired pending claim to allow issuance, got ${second.code}`);
    }
    expect(second.token).not.toBe(first.token);
    expect(await prisma.bootstrapClaim.count()).toBe(2);
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: second.claimId } }),
    ).toMatchObject({ status: 'pending' });

    const collided = await recoverBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-recovery-acceptance',
      token: first.token,
    });
    expect(collided).toEqual({ ok: false, code: 'TOKEN_CONFLICT' });
    expect(await prisma.bootstrapClaim.count()).toBe(2);
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: first.claimId } }),
    ).toMatchObject({ status: 'pending' });
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: second.claimId } }),
    ).toMatchObject({ status: 'pending' });

    const events: BootstrapClaimSignal[] = [];
    const recovered = await recoverBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-recovery-acceptance',
      observer: (signal) => events.push(signal),
    });
    if (!recovered.ok) throw new Error(`recovery failed: ${recovered.code}`);
    expect(Object.keys(recovered).sort()).toEqual([
      'claimId',
      'expiresAt',
      'installationId',
      'ok',
      'organizationId',
      'revokedClaimIds',
      'token',
    ]);
    expect(recovered.revokedClaimIds).toEqual([first.claimId, second.claimId]);
    expect(recovered.token).toMatch(TOKEN_PATTERN);
    expect(recovered.token).not.toBe(first.token);
    expect(recovered.token).not.toBe(second.token);
    expect(recovered.installationId).toBe(installation.id);
    expect(recovered.organizationId).toBe(organization.id);

    const rows = await prisma.bootstrapClaim.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.id === first.claimId)).toMatchObject({ status: 'revoked' });
    expect(rows.find((row) => row.id === second.claimId)).toMatchObject({ status: 'revoked' });
    const replacement = rows.find((row) => row.id === recovered.claimId);
    expect(replacement).toMatchObject({
      status: 'pending',
      installationId: installation.id,
      organizationId: organization.id,
      claimedAt: null,
      claimedByUserId: null,
    });
    expect(replacement?.expiresAt.toISOString()).toBe(recovered.expiresAt);
    expect(
      Buffer.from(replacement?.tokenHash ?? new Uint8Array()).equals(
        createHash('sha256').update(recovered.token, 'utf8').digest(),
      ),
    ).toBe(true);

    expect(events.map((event) => `${event.kind}:${event.event}:${event.claimId}`)).toEqual([
      `audit:bootstrap.claim.revoked:${first.claimId}`,
      `log:bootstrap.claim.revoked:${first.claimId}`,
      `metric:bootstrap.claim.revoked:${first.claimId}`,
      `audit:bootstrap.claim.revoked:${second.claimId}`,
      `log:bootstrap.claim.revoked:${second.claimId}`,
      `metric:bootstrap.claim.revoked:${second.claimId}`,
      `audit:bootstrap.claim.created:${recovered.claimId}`,
      `log:bootstrap.claim.created:${recovered.claimId}`,
      `metric:bootstrap.claim.created:${recovered.claimId}`,
    ]);
    expect(events.every((event) => event.redacted)).toBe(true);
    const serializedEvents = JSON.stringify(events);
    expect(serializedEvents).not.toContain(first.token);
    expect(serializedEvents).not.toContain(second.token);
    expect(serializedEvents).not.toContain(recovered.token);

    const postRecoveryIssue = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-recovery-acceptance',
    });
    expect(postRecoveryIssue).toEqual({ ok: false, code: 'PENDING_CLAIM_EXISTS' });

    const cookie = await signIn(owner.email);
    for (const [label, old] of [
      ['expired-and-revoked', first],
      ['unexpired-but-revoked', second],
    ] as const) {
      const attempt = await postClaim(api.url, {
        body: { claimId: old.claimId, token: old.token },
        cookie,
        headers: { origin: web.url },
      });
      expect(attempt.status, `${label}: ${attempt.text}`).toBe(410);
      expect(attempt.json).toEqual({ error: { code: 'REVOKED' } });
    }
    expect(await prisma.orgMember.count()).toBe(0);
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: recovered.claimId } }),
    ).toMatchObject({ status: 'pending' });

    const redeemed = await postClaim(api.url, {
      body: { claimId: recovered.claimId, token: recovered.token },
      cookie,
      headers: { origin: web.url },
    });
    expect(redeemed.status, redeemed.text).toBe(200);
    expect(redeemed.json).toEqual({
      ok: true,
      claimId: recovered.claimId,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: false,
    });
    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: recovered.claimId } }),
    ).toMatchObject({ status: 'claimed', claimedByUserId: owner.id });
    expect(await prisma.bootstrapClaim.findMany({ where: { status: 'pending' } })).toHaveLength(0);
    expect(await prisma.orgMember.findMany({ where: { organizationId: organization.id } })).toEqual(
      [
        expect.objectContaining({
          userId: owner.id,
          role: 'owner',
          identityState: 'active',
          deletedAt: null,
        }),
      ],
    );

    const postRecoveryRecover = await recoverBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:bootstrap-recovery-acceptance',
    });
    expect(postRecoveryRecover).toEqual({ ok: false, code: 'ALREADY_CLAIMED' });
    expect(await prisma.bootstrapClaim.count()).toBe(3);
  }, 60_000);

  it('refuses a second organization in self-hosted mode at the database guard and the issuance seam', async () => {
    const installation = await createInstallation('self_hosted');
    const owner = await seedUser();
    const secondOwner = await seedUser();
    const organization = await prisma.organization.create({
      data: { ownerId: owner.id, slug: `primary-${randomUUID()}`, name: 'Primary Org' },
    });

    await expect(
      prisma.organization.create({
        data: { ownerId: secondOwner.id, slug: `second-${randomUUID()}`, name: 'Second Org' },
      }),
    ).rejects.toThrow(/single-organization mode/);
    expect(await prisma.organization.count()).toBe(1);

    const secondOrganization = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'");
      return tx.organization.create({
        data: {
          ownerId: secondOwner.id,
          slug: `synthetic-second-${randomUUID()}`,
          name: 'Synthetic Second Org',
        },
      });
    });
    expect(secondOrganization.id).not.toBe(organization.id);
    expect(await prisma.organization.count()).toBe(2);

    for (const target of [organization, secondOrganization]) {
      await expect(
        issueBootstrapClaim(prisma, {
          installationId: installation.id,
          organizationId: target.id,
          authorizedBy: 'operator:second-org-probe',
        }),
      ).resolves.toEqual({ ok: false, code: 'ORGANIZATION_LIMIT_REACHED' });
      await expect(
        recoverBootstrapClaim(prisma, {
          installationId: installation.id,
          organizationId: target.id,
          authorizedBy: 'operator:second-org-probe',
        }),
      ).resolves.toEqual({ ok: false, code: 'ORGANIZATION_LIMIT_REACHED' });
    }
    expect(await prisma.bootstrapClaim.count()).toBe(0);
    expect(await prisma.orgMember.count()).toBe(0);
    expect(await prisma.organization.count()).toBe(2);
  }, 60_000);

  it('keeps managed shared first-owner bootstrap independent per organization', async () => {
    const installation = await createInstallation('managed_shared');
    const ownerA = await seedUser();
    const ownerB = await seedUser();
    const organizationA = await createProvisionedOrganization(ownerA.id, 'Shared Tenant A');
    const organizationB = await createProvisionedOrganization(ownerB.id, 'Shared Tenant B');

    const issuedA = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organizationA.id,
      authorizedBy: 'control-plane:shared-provisioning',
    });
    if (!issuedA.ok) throw new Error(`shared tenant A issuance failed: ${issuedA.code}`);
    const cookieA = await signIn(ownerA.email);
    const claimedA = await postClaim(api.url, {
      body: { claimId: issuedA.claimId, token: issuedA.token },
      cookie: cookieA,
      headers: { origin: web.url },
    });
    expect(claimedA.status, claimedA.text).toBe(200);
    expect(claimedA.json).toMatchObject({
      ok: true,
      organizationId: organizationA.id,
      alreadyClaimed: false,
    });

    const issuedB = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organizationB.id,
      authorizedBy: 'control-plane:shared-provisioning',
    });
    if (!issuedB.ok) throw new Error(`shared tenant B issuance failed: ${issuedB.code}`);
    expect(issuedB.claimId).not.toBe(issuedA.claimId);
    expect(issuedB.token).not.toBe(issuedA.token);
    await expect(
      issueBootstrapClaim(prisma, {
        installationId: installation.id,
        organizationId: organizationA.id,
        authorizedBy: 'control-plane:shared-provisioning',
      }),
    ).resolves.toEqual({ ok: false, code: 'ALREADY_CLAIMED' });

    const cookieB = await signIn(ownerB.email);
    const claimedB = await postClaim(api.url, {
      body: { claimId: issuedB.claimId, token: issuedB.token },
      cookie: cookieB,
      headers: { origin: web.url },
    });
    expect(claimedB.status, claimedB.text).toBe(200);
    expect(claimedB.json).toMatchObject({
      ok: true,
      organizationId: organizationB.id,
      alreadyClaimed: false,
    });

    expect(
      await prisma.orgMember.findMany({ where: { organizationId: organizationA.id } }),
    ).toEqual([
      expect.objectContaining({
        userId: ownerA.id,
        role: 'owner',
        identityState: 'active',
        deletedAt: null,
      }),
    ]);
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
    expect(await prisma.bootstrapClaim.findMany({ where: { status: 'claimed' } })).toHaveLength(2);
    await expect(
      recoverBootstrapClaim(prisma, {
        installationId: installation.id,
        organizationId: organizationB.id,
        authorizedBy: 'control-plane:shared-provisioning',
      }),
    ).resolves.toEqual({ ok: false, code: 'ALREADY_CLAIMED' });
  }, 60_000);

  it('serializes an in-flight first redemption against recovery without a lock-order deadlock', async () => {
    const installation = await createInstallation('self_hosted');
    const owner = await seedUser();
    const organization = await prisma.organization.create({
      data: { ownerId: owner.id, slug: `recovery-race-${randomUUID()}`, name: 'Recovery Race Org' },
    });
    const issued = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:recovery-race',
    });
    if (!issued.ok) throw new Error(`issuance failed: ${issued.code}`);

    const gate = createHoldGate();
    const hold = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${organization.id} FOR UPDATE`;
        gate.markHeld();
        await gate.wait;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    await gate.held;

    const recoveryPromise = recoverBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:recovery-race',
    });
    let redemptionPromise: ReturnType<typeof claimBootstrapOwner> | undefined;
    try {
      await waitForBlockedSessions(1, 'recovery organization lock');
      redemptionPromise = claimBootstrapOwner(prisma, {
        claimId: issued.claimId,
        token: issued.token,
        userId: owner.id,
      });
      await waitForBlockedSessions(2, 'redemption lock wait');
      gate.release();
      await hold;
      const [recoveryResult, redemptionResult] = await Promise.all([
        recoveryPromise,
        redemptionPromise,
      ]);
      expect(recoveryResult).toMatchObject({
        ok: true,
        revokedClaimIds: [issued.claimId],
      });
      expect(redemptionResult).toEqual({ ok: false, code: 'REVOKED' });
    } finally {
      gate.release();
      await hold.catch(() => undefined);
      const pending: Array<Promise<unknown>> = [recoveryPromise];
      if (redemptionPromise) pending.push(redemptionPromise);
      await Promise.allSettled(pending);
    }

    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: issued.claimId } }),
    ).toMatchObject({ status: 'revoked', claimedByUserId: null });
    const pendingRows = await prisma.bootstrapClaim.findMany({ where: { status: 'pending' } });
    expect(pendingRows).toHaveLength(1);
    expect(pendingRows[0]?.id).not.toBe(issued.claimId);
    expect(await prisma.orgMember.count()).toBe(0);
  }, 60_000);

  it('serializes an in-flight first redemption against issuance without a lock-order deadlock', async () => {
    const installation = await createInstallation('self_hosted');
    const owner = await seedUser();
    const organization = await prisma.organization.create({
      data: { ownerId: owner.id, slug: `issue-race-${randomUUID()}`, name: 'Issuance Race Org' },
    });
    const issued = await issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:issue-race',
    });
    if (!issued.ok) throw new Error(`issuance failed: ${issued.code}`);

    const gate = createHoldGate();
    const hold = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${organization.id} FOR UPDATE`;
        gate.markHeld();
        await gate.wait;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    await gate.held;

    const issuePromise = issueBootstrapClaim(prisma, {
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: 'operator:issue-race',
    });
    let redemptionPromise: ReturnType<typeof claimBootstrapOwner> | undefined;
    try {
      await waitForBlockedSessions(1, 'issuance organization lock');
      redemptionPromise = claimBootstrapOwner(prisma, {
        claimId: issued.claimId,
        token: issued.token,
        userId: owner.id,
      });
      await waitForBlockedSessions(2, 'redemption lock wait');
      gate.release();
      await hold;
      const [issueResult, redemptionResult] = await Promise.all([issuePromise, redemptionPromise]);
      expect(issueResult).toEqual({ ok: false, code: 'PENDING_CLAIM_EXISTS' });
      expect(redemptionResult).toEqual({
        ok: true,
        claimId: issued.claimId,
        organizationId: organization.id,
        status: 'claimed',
        alreadyClaimed: false,
      });
    } finally {
      gate.release();
      await hold.catch(() => undefined);
      const pending: Array<Promise<unknown>> = [issuePromise];
      if (redemptionPromise) pending.push(redemptionPromise);
      await Promise.allSettled(pending);
    }

    expect(
      await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: issued.claimId } }),
    ).toMatchObject({ status: 'claimed', claimedByUserId: owner.id });
    expect(await prisma.bootstrapClaim.findMany({ where: { status: 'pending' } })).toHaveLength(0);
    expect(await prisma.orgMember.findMany({ where: { organizationId: organization.id } })).toEqual(
      [
        expect.objectContaining({
          userId: owner.id,
          role: 'owner',
          identityState: 'active',
          deletedAt: null,
        }),
      ],
    );
  }, 60_000);
});
