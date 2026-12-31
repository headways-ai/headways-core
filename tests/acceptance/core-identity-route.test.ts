import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../packages/db/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apiRoot = resolve(repoRoot, 'apps/api');
const artifactEntry = resolve(apiRoot, 'dist/index.js');

const commandsPath = '/internal/identity/v1/commands';
const audience = 'https://core-identity-route.example.test/internal/identity/v1/commands';
const expectedSender = 'identity-route-sender@example.test';
const expectedSubject = 'identity-route-sender';
const adapterId = 'synthetic-identity-route-adapter';
const issuer = 'https://issuer.example.test';
const apiVersion = 'identity.headways.dev/v1';
const compatibleCore = '^1.0.0';
const directoryDomains = 'example.test';

const validToken = 'synthetic-identity-route-valid-token';
const wrongAudienceToken = 'synthetic-identity-route-wrong-audience-token';
const wrongSubjectToken = 'synthetic-identity-route-wrong-subject-token';
const wrongEmailToken = 'synthetic-identity-route-wrong-email-token';
const unverifiedEmailToken = 'synthetic-identity-route-unverified-email-token';
const missingEmailToken = 'synthetic-identity-route-missing-email-token';

const syntheticTokens: Record<string, Record<string, unknown>> = {
  [validToken]: {
    aud: audience,
    sub: expectedSubject,
    email: expectedSender,
    email_verified: true,
  },
  [wrongAudienceToken]: {
    aud: 'https://other-audience.example.test',
    sub: expectedSubject,
    email: expectedSender,
    email_verified: true,
  },
  [wrongSubjectToken]: {
    aud: audience,
    sub: 'other-subject',
    email: expectedSender,
    email_verified: true,
  },
  [wrongEmailToken]: {
    aud: audience,
    sub: expectedSubject,
    email: 'other-sender@example.test',
    email_verified: true,
  },
  [unverifiedEmailToken]: {
    aud: audience,
    sub: expectedSubject,
    email: expectedSender,
    email_verified: false,
  },
  [missingEmailToken]: { aud: audience, sub: expectedSubject },
};

const syntheticGoogleHookSource = `import { registerHooks } from 'node:module';

const tokens = ${JSON.stringify(syntheticTokens, null, 2)};

export class OAuth2Client {
  async verifyIdToken(input) {
    const claims = tokens[input?.idToken];
    if (!claims || claims.aud !== input?.audience) {
      throw new Error('synthetic identity receiver verifier rejected the token');
    }
    return { getPayload: () => claims };
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'google-auth-library') {
      return { url: import.meta.url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
`;

const identityEnvKeys = [
  'IDENTITY_RECEIVER_API_ENABLED',
  'IDENTITY_RECEIVER_AUDIENCE',
  'IDENTITY_RECEIVER_EXPECTED_SENDER',
  'IDENTITY_RECEIVER_EXPECTED_SUBJECT',
  'IDENTITY_RECEIVER_ADAPTER_ID',
  'IDENTITY_RECEIVER_ORGANIZATION_ID',
  'IDENTITY_RECEIVER_ISSUER',
  'IDENTITY_RECEIVER_COMPATIBLE_CORE',
  'IDENTITY_RECEIVER_DIRECTORY_DOMAINS',
];

describe('Core hosted identity receiver route source boundary', () => {
  it('mounts the opt-in route only from app options or explicit environment configuration', () => {
    const app = readFileSync(resolve(apiRoot, 'src/app.ts'), 'utf8');
    expect(app).toContain('loadIdentityReceiverApiConfig');
    expect(app).toContain('createIdentityReceiverRoutes');
    expect(app).toContain('IDENTITY_RECEIVER_BASE_PATH');
    expect(app).toContain('options.identityReceiver ??');
    const config = readFileSync(resolve(apiRoot, 'src/identity/config.ts'), 'utf8');
    expect(config).toContain("IDENTITY_RECEIVER_API_ENABLED !== 'true'");
    const routes = readFileSync(resolve(apiRoot, 'src/identity/routes.ts'), 'utf8');
    expect(routes).toContain('receiveIdentityAdapterRequestV1');
    expect(routes).toContain('createIdentityAdapterPrismaTransactionPort');
    expect(routes).toContain('validateIdentityAdapterTrustedBindings');
    expect(routes).toContain('verifyGoogleControlPlaneIdToken');
    expect(routes).toContain('IDENTITY_RECEIVER_DISABLED');
    expect(routes).toContain('IDENTITY_RECEIVER_FORBIDDEN');
    expect(routes).toContain('IDENTITY_RECEIVER_UNAUTHORIZED');
  });

  it('keeps the generated Prisma schema entry external in the tsup configuration', () => {
    const tsup = readFileSync(resolve(apiRoot, 'tsup.config.ts'), 'utf8');
    expect(tsup).toContain('filter: /^@headways\\/db\\/schema$/');
    expect(tsup).toContain('/apps/api/src/identity/');
    expect(tsup).toContain("path: '@headways/db/schema'");
    expect(tsup).toContain('external: true');
  });
});

const databaseUrl = process.env.CORE_IDENTITY_ROUTE_URL;
const strictRun = process.env.CORE_IDENTITY_ROUTE_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error('CORE_IDENTITY_ROUTE_URL is required when CORE_IDENTITY_ROUTE_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_identity_route')
  ) {
    throw new Error(
      'CORE_IDENTITY_ROUTE_URL must name an isolated loopback headways_core_identity_route database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;
const runtimeSuite =
  'compiled Core identity receiver route over loopback HTTP and disposable PostgreSQL';

const cloudEntry =
  process.env.CORE_IDENTITY_ROUTE_CLOUD_ENTRY?.trim() ||
  resolve(
    repoRoot,
    '../headways-cloud/enterprise/apps/enterprise-services/dist/enterprise/apps/enterprise-services/src/index.js',
  );

const installationData = {
  mode: 'managed_shared' as const,
  releaseVersion: '0.0.0',
  schemaVersion: '2026.12.0',
  deploymentContractVersion: '1.0.0',
  controlPlaneContractVersion: '1.0.0',
  archiveFormatVersion: '1.0.0',
};

const inheritedApiEnvironment =
  /^(?:DATABASE_URL|DIRECT_URL|PORT|HOST|NODE_ENV|NODE_OPTIONS|PG[A-Z0-9_]*|CONTROL_PLANE_[A-Z0-9_]*|IDENTITY_RECEIVER_[A-Z0-9_]*|CORE_IDENTITY_ROUTE_[A-Z0-9_]*|GOOGLE_[A-Z0-9_]*|GCP_[A-Z0-9_]*|CLOUDSDK_[A-Z0-9_]*|WEBHOOK_ADMIN_[A-Z0-9_]*|CAPABILITY_GATE_[A-Z0-9_]*|APP_URL|BETTER_AUTH_[A-Z0-9_]*|EMAIL_LOGIN_ENABLED|CREDENTIAL_ENCRYPTION_KEY)$/;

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

function apiEnv(overrides: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (inheritedApiEnvironment.test(key)) delete env[key];
  }
  return { ...env, NODE_ENV: 'production', ...overrides };
}

function identityReceiverEnv(organizationId: string): Record<string, string> {
  return {
    IDENTITY_RECEIVER_API_ENABLED: 'true',
    IDENTITY_RECEIVER_AUDIENCE: audience,
    IDENTITY_RECEIVER_EXPECTED_SENDER: expectedSender,
    IDENTITY_RECEIVER_EXPECTED_SUBJECT: expectedSubject,
    IDENTITY_RECEIVER_ADAPTER_ID: adapterId,
    IDENTITY_RECEIVER_ORGANIZATION_ID: organizationId,
    IDENTITY_RECEIVER_ISSUER: issuer,
    IDENTITY_RECEIVER_COMPATIBLE_CORE: compatibleCore,
    IDENTITY_RECEIVER_DIRECTORY_DOMAINS: directoryDomains,
  };
}

type ApiServer = {
  baseUrl: string;
  output: () => string;
  stop: () => Promise<void>;
};

async function startApi(
  syntheticHookPath: string,
  overrides: Record<string, string>,
): Promise<ApiServer> {
  const port = await freeLoopbackPort();
  const child: ChildProcess = spawn(process.execPath, ['--enable-source-maps', artifactEntry], {
    cwd: apiRoot,
    env: apiEnv({
      DATABASE_URL: disposableUrl!,
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_OPTIONS: `--import=${pathToFileURL(syntheticHookPath).href}`,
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
    throw new Error(`compiled Core API did not become live on ${baseUrl}:\n${output}`);
  }
  return { baseUrl, output: () => output, stop };
}

type HttpResult = {
  status: number;
  text: string;
  json: Record<string, unknown> | undefined;
};

async function postCommand(
  baseUrl: string,
  body: unknown,
  options: { token?: string | null; contentType?: string | null; rawBody?: string } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (options.contentType !== null) {
    headers['content-type'] = options.contentType ?? 'application/json';
  }
  if (options.token !== null) {
    headers.authorization = `Bearer ${options.token ?? validToken}`;
  }
  const response = await fetch(`${baseUrl}${commandsPath}`, {
    method: 'POST',
    headers,
    body: options.rawBody ?? JSON.stringify(body),
    redirect: 'error',
  });
  const text = await response.text();
  let json: Record<string, unknown> | undefined;
  if (text.length > 0) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        json = parsed as Record<string, unknown>;
      }
    } catch {
      json = undefined;
    }
  }
  return { status: response.status, text, json };
}

function errorCodeOf(result: HttpResult): unknown {
  const error = result.json?.error;
  if (typeof error !== 'object' || error === null) return undefined;
  return (error as Record<string, unknown>).code;
}

function lifecycleCommand(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    apiVersion,
    kind: 'IdentityLifecycleCommandV1',
    commandId: `command-${randomUUID()}`,
    adapterId,
    organizationId: '',
    issuer,
    audience,
    issuedAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 300_000).toISOString(),
    operation: {
      operation: 'membership.upsert',
      subject: 'subject-primary',
      email: 'member-primary@example.test',
      displayName: 'Primary Member',
      role: 'member',
    },
    ...overrides,
  };
}

const receiptBaseKeys = [
  'adapterId',
  'apiVersion',
  'kind',
  'organizationId',
  'outcome',
  'replayed',
  'requestId',
  'retryable',
];

function expectReceiptShape(receipt: unknown, expected: Record<string, unknown>) {
  expect(receipt).toMatchObject(expected);
  const keys = Object.keys(receipt as Record<string, unknown>).sort();
  const expectedKeys =
    (receipt as Record<string, unknown>).code === undefined
      ? receiptBaseKeys
      : [...receiptBaseKeys, 'code'].sort();
  expect(keys).toEqual(expectedKeys);
}

runtimeDescribe(runtimeSuite, () => {
  let prisma: PrismaClient;
  let hookDir: string;
  let syntheticHookPath: string;
  let organizationId: string;
  let organizationOwnerEmail: string;
  const servers: ApiServer[] = [];

  async function clean() {
    await prisma.identityAdapterAudit.deleteMany();
    await prisma.identityAdapterReplay.deleteMany();
    await prisma.identityDirectorySubject.deleteMany();
    await prisma.bootstrapClaim.deleteMany();
    await prisma.orgMember.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.installation.deleteMany();
    await prisma.user.deleteMany();
  }

  async function seedOrganization(label: string) {
    const suffix = randomUUID();
    const owner = await prisma.user.create({
      data: { email: `owner-${label}-${suffix}@example.test`, name: `${label} owner` },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: {
          ownerId: owner.id,
          slug: `identity-route-${suffix}`,
          name: `Identity Route ${label}`,
        },
      });
    });
    return { organization, owner };
  }

  async function countRows() {
    const [users, memberships, subjects, audits, replays] = await Promise.all([
      prisma.user.count(),
      prisma.orgMember.count(),
      prisma.identityDirectorySubject.count(),
      prisma.identityAdapterAudit.count(),
      prisma.identityAdapterReplay.count(),
    ]);
    return { users, memberships, subjects, audits, replays };
  }

  async function startEnabledApi(): Promise<ApiServer> {
    const server = await startApi(syntheticHookPath, identityReceiverEnv(organizationId));
    servers.push(server);
    return server;
  }

  beforeAll(async () => {
    const db = await import('../../packages/db/src/index.js');
    prisma = new db.PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
    hookDir = await mkdtemp(join(tmpdir(), 'headways-core-identity-route-hook-'));
    syntheticHookPath = join(hookDir, 'synthetic-google.mjs');
    await writeFile(syntheticHookPath, syntheticGoogleHookSource);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await rm(hookDir, { recursive: true, force: true });
  });

  afterEach(async () => {
    while (servers.length > 0) await servers.pop()!.stop();
  });

  beforeEach(async () => {
    await clean();
    await prisma.installation.create({ data: installationData });
    const seeded = await seedOrganization('identity');
    organizationId = seeded.organization.id;
    organizationOwnerEmail = seeded.owner.email;
  });

  it('keeps the route closed with 404 IDENTITY_RECEIVER_DISABLED by default and keeps the compiled bundle clean', async () => {
    expect(existsSync(artifactEntry)).toBe(true);
    const bundle = readFileSync(artifactEntry, 'utf8');
    expect(bundle).toContain('@headways/db/schema');
    expect(bundle).toContain('/internal/identity/v1');
    expect(bundle).toContain('"/commands"');
    expect(bundle).toContain('IDENTITY_RECEIVER_DISABLED');
    expect(bundle).not.toMatch(/generated\/prisma|libquery_engine/);

    const server = await startApi(syntheticHookPath, {});
    servers.push(server);
    const before = await countRows();
    const command = lifecycleCommand({ organizationId });

    const post = await postCommand(server.baseUrl, command);
    expect(post.status).toBe(404);
    expect(errorCodeOf(post)).toBe('IDENTITY_RECEIVER_DISABLED');

    const withAuth = await postCommand(server.baseUrl, command, { token: validToken });
    expect(withAuth.status).toBe(404);
    expect(errorCodeOf(withAuth)).toBe('IDENTITY_RECEIVER_DISABLED');

    const get = await fetch(`${server.baseUrl}${commandsPath}`, {
      headers: { authorization: `Bearer ${validToken}` },
    });
    expect(get.status).toBe(404);
    expect(((await get.json()) as { error?: { code?: string } }).error?.code).toBe(
      'IDENTITY_RECEIVER_DISABLED',
    );
    expect(await countRows()).toEqual(before);
    expect(await prisma.user.count()).toBe(1);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { email: organizationOwnerEmail } }),
    ).toBeTruthy();
  });

  it('rejects missing, invalid, wrong-audience, wrong-subject, and wrong-sender tokens without writes', async () => {
    const server = await startEnabledApi();
    const before = await countRows();
    const command = lifecycleCommand({ organizationId });

    const unauthorized: Array<[string | null, string]> = [
      [null, 'IDENTITY_RECEIVER_UNAUTHORIZED'],
      ['', 'IDENTITY_RECEIVER_UNAUTHORIZED'],
      ['unknown-token', 'IDENTITY_RECEIVER_UNAUTHORIZED'],
      [wrongAudienceToken, 'IDENTITY_RECEIVER_UNAUTHORIZED'],
    ];
    for (const [token, code] of unauthorized) {
      const result = await postCommand(server.baseUrl, command, { token });
      expect(result.status).toBe(401);
      expect(errorCodeOf(result)).toBe(code);
    }

    const forbidden = [wrongSubjectToken, wrongEmailToken, unverifiedEmailToken, missingEmailToken];
    for (const token of forbidden) {
      const result = await postCommand(server.baseUrl, command, { token });
      expect(result.status).toBe(403);
      expect(errorCodeOf(result)).toBe('IDENTITY_RECEIVER_FORBIDDEN');
    }

    const basic = await fetch(`${server.baseUrl}${commandsPath}`, {
      method: 'POST',
      headers: { authorization: 'Basic synthetic', 'content-type': 'application/json' },
      body: JSON.stringify(command),
    });
    expect(basic.status).toBe(401);

    // Authentication runs before body parsing.
    const wrongSubjectWithBadBody = await postCommand(server.baseUrl, command, {
      token: wrongSubjectToken,
      rawBody: '{',
    });
    expect(wrongSubjectWithBadBody.status).toBe(403);
    expect(errorCodeOf(wrongSubjectWithBadBody)).toBe('IDENTITY_RECEIVER_FORBIDDEN');

    expect(await countRows()).toEqual(before);
  });

  it('rejects non-JSON and malformed envelopes with 400 and returns rejected receipts without writes', async () => {
    const server = await startEnabledApi();
    const before = await countRows();
    const command = lifecycleCommand({ organizationId });

    for (const contentType of [null, 'text/plain']) {
      const result = await postCommand(server.baseUrl, command, { contentType });
      expect(result.status).toBe(400);
      expect(errorCodeOf(result)).toBe('IDENTITY_RECEIVER_INVALID_REQUEST');
    }
    for (const rawBody of ['', 'not-json', '{']) {
      const result = await postCommand(server.baseUrl, command, { rawBody });
      expect(result.status).toBe(400);
      expect(errorCodeOf(result)).toBe('IDENTITY_RECEIVER_INVALID_REQUEST');
    }
    for (const body of [
      {},
      [],
      { kind: 'IdentityAssertionV1' },
      { ...command, extra: 'not-allowed' },
      { ...command, operation: { ...command.operation, role: 'super' } },
    ]) {
      const result = await postCommand(server.baseUrl, body);
      expect(result.status).toBe(400);
      expect(errorCodeOf(result)).toBe('IDENTITY_RECEIVER_INVALID_REQUEST');
    }

    const expired = await postCommand(server.baseUrl, {
      ...command,
      issuedAt: '2020-01-01T00:00:00.000Z',
      expiresAt: '2020-01-01T00:05:00.000Z',
    });
    expect(expired.status).toBe(200);
    expectReceiptShape(expired.json, {
      apiVersion,
      kind: 'IdentityAdapterReceiptV1',
      requestId: command.commandId,
      adapterId,
      organizationId,
      outcome: 'rejected',
      replayed: false,
      retryable: false,
      code: 'identity.expired',
    });

    const wrongOrganization = await postCommand(server.baseUrl, {
      ...command,
      organizationId: 'org-other-tenant',
    });
    expect(wrongOrganization.status).toBe(200);
    expectReceiptShape(wrongOrganization.json, {
      requestId: command.commandId,
      outcome: 'rejected',
      replayed: false,
      retryable: false,
      code: 'identity.organization_mismatch',
    });

    expect(await countRows()).toEqual(before);
  });

  it('commits membership, stable subject link, audit, and receipt in one transaction and replays idempotently', async () => {
    const server = await startEnabledApi();
    const command = lifecycleCommand({
      organizationId,
      commandId: `command-transaction-${randomUUID()}`,
      operation: {
        operation: 'membership.upsert',
        subject: 'subject-transaction',
        email: 'Member.Transaction@Example.Test',
        displayName: 'Transaction Member',
        role: 'member',
      },
    });

    const applied = await postCommand(server.baseUrl, command, { token: validToken });
    expect(applied.status).toBe(200);
    const appliedReceipt = applied.json;
    expectReceiptShape(appliedReceipt, {
      apiVersion,
      kind: 'IdentityAdapterReceiptV1',
      requestId: command.commandId,
      adapterId,
      organizationId,
      outcome: 'applied',
      replayed: false,
      retryable: false,
    });

    const email = 'member.transaction@example.test';
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.emailVerified).toBe(false);
    expect(user.isServiceAccount).toBe(false);
    expect(user.deletedAt).toBeNull();
    expect(user.name).toBe('Transaction Member');
    const membership = await prisma.orgMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId, userId: user.id } },
    });
    expect(membership.role).toBe('member');
    expect(membership.identityState).toBe('active');
    expect(membership.deletedAt).toBeNull();
    const association = await prisma.identityDirectorySubject.findUniqueOrThrow({
      where: { organizationId_subject: { organizationId, subject: 'subject-transaction' } },
    });
    expect(association).toMatchObject({
      organizationId,
      subject: 'subject-transaction',
      email,
      userId: user.id,
      membershipId: membership.id,
      deletedAt: null,
    });

    const audits = await prisma.identityAdapterAudit.findMany();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      adapterId,
      organizationId,
      requestId: command.commandId,
      replayKey: `IdentityLifecycleCommandV1:${command.commandId}`,
      requestKind: 'IdentityLifecycleCommandV1',
      operation: 'membership.upsert',
      outcome: 'applied',
      code: null,
    });
    expect(audits[0]!.payloadDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    const auditJson = JSON.stringify(audits[0]);
    expect(auditJson).not.toContain(email);
    expect(auditJson).not.toContain('subject-transaction');
    expect(auditJson).not.toContain('Transaction Member');

    const replayRows = await prisma.identityAdapterReplay.findMany();
    expect(replayRows).toHaveLength(1);
    expect(replayRows[0]).toMatchObject({
      adapterId,
      organizationId,
      replayKey: `IdentityLifecycleCommandV1:${command.commandId}`,
      receiptRequestId: command.commandId,
      receiptOutcome: 'applied',
      receiptRetryable: false,
      receiptCode: null,
    });
    expect(replayRows[0]!.payloadDigest).toBe(audits[0]!.payloadDigest);

    const afterApply = await countRows();
    expect(afterApply).toEqual({ users: 2, memberships: 1, subjects: 1, audits: 1, replays: 1 });

    const replay = await postCommand(server.baseUrl, command, { token: validToken });
    expect(replay.status).toBe(200);
    expect(replay.json).toEqual({ ...appliedReceipt, replayed: true });
    expect(await countRows()).toEqual(afterApply);

    const conflict = await postCommand(
      server.baseUrl,
      {
        ...command,
        operation: { ...command.operation, email: 'conflicting@example.test' },
      },
      { token: validToken },
    );
    expect(conflict.status).toBe(200);
    expectReceiptShape(conflict.json, {
      apiVersion,
      kind: 'IdentityAdapterReceiptV1',
      requestId: command.commandId,
      adapterId,
      organizationId,
      outcome: 'rejected',
      replayed: false,
      retryable: false,
      code: 'identity.command_conflict',
    });
    expect(await countRows()).toEqual(afterApply);
    expect(await prisma.user.count({ where: { email: 'conflicting@example.test' } })).toBe(0);
  });

  it('fails closed when a distinct subject attempts an email already linked to another subject', async () => {
    const server = await startEnabledApi();
    const first = lifecycleCommand({
      organizationId,
      commandId: `command-collision-first-${randomUUID()}`,
      operation: {
        operation: 'membership.upsert',
        subject: 'subject-linked',
        email: 'collision@example.test',
        displayName: 'Linked Member',
        role: 'member',
      },
    });
    const firstResult = await postCommand(server.baseUrl, first, { token: validToken });
    expect(firstResult.status).toBe(200);
    expectReceiptShape(firstResult.json, { outcome: 'applied', replayed: false });

    const afterFirst = await countRows();
    expect(afterFirst).toEqual({ users: 2, memberships: 1, subjects: 1, audits: 1, replays: 1 });

    const second = lifecycleCommand({
      organizationId,
      commandId: `command-collision-second-${randomUUID()}`,
      operation: {
        operation: 'membership.upsert',
        subject: 'subject-other',
        email: 'collision@example.test',
        displayName: 'Other Subject',
        role: 'member',
      },
    });
    const secondResult = await postCommand(server.baseUrl, second, { token: validToken });
    expect(secondResult.status).toBe(200);
    expectReceiptShape(secondResult.json, {
      apiVersion,
      kind: 'IdentityAdapterReceiptV1',
      requestId: second.commandId,
      adapterId,
      organizationId,
      outcome: 'rejected',
      replayed: false,
      retryable: false,
    });
    expect((secondResult.json as Record<string, unknown>).code).toBeUndefined();

    expect(await prisma.user.count({ where: { email: 'collision@example.test' } })).toBe(1);
    expect(
      await prisma.identityDirectorySubject.count({ where: { subject: 'subject-other' } }),
    ).toBe(0);
    expect(await prisma.orgMember.count()).toBe(1);
    expect(await countRows()).toEqual({
      users: 2,
      memberships: 1,
      subjects: 1,
      audits: 2,
      replays: 2,
    });

    // A later command for the already-linked subject reuses the stable link.
    const third = lifecycleCommand({
      organizationId,
      commandId: `command-collision-third-${randomUUID()}`,
      operation: {
        operation: 'membership.upsert',
        subject: 'subject-linked',
        email: 'collision@example.test',
        displayName: 'Linked Member Renamed',
        role: 'member',
      },
    });
    const thirdResult = await postCommand(server.baseUrl, third, { token: validToken });
    expect(thirdResult.status).toBe(200);
    expectReceiptShape(thirdResult.json, {
      outcome: 'unchanged',
      replayed: false,
      retryable: false,
    });
    expect(await prisma.orgMember.count()).toBe(1);
    expect(await prisma.identityDirectorySubject.count()).toBe(1);
    expect(await prisma.user.count({ where: { email: 'collision@example.test' } })).toBe(1);
  });

  it('is wire-compatible with the Cloud createIdentityAdapterHttpsDelivery client', async () => {
    expect(existsSync(cloudEntry)).toBe(true);
    const cloud = (await import(pathToFileURL(cloudEntry).href)) as unknown as {
      createIdentityAdapterHttpsDelivery: (config: {
        enabled?: boolean;
        receiverUrl: string;
        idToken: () => string;
        fetch: typeof fetch;
      }) => { receive(message: unknown): Promise<Record<string, unknown>> };
    };
    const server = await startEnabledApi();
    const fetchBridge: typeof fetch = async (_input, init) => {
      return await fetch(`${server.baseUrl}${commandsPath}`, {
        method: init?.method ?? 'POST',
        redirect: init?.redirect ?? 'error',
        headers: init?.headers,
        body: init?.body,
      });
    };
    const delivery = cloud.createIdentityAdapterHttpsDelivery({
      enabled: true,
      receiverUrl: 'https://identity-receiver.example.test/internal/identity/v1/commands',
      idToken: () => validToken,
      fetch: fetchBridge,
    });
    const command = lifecycleCommand({
      organizationId,
      commandId: `command-cloud-wire-${randomUUID()}`,
      operation: {
        operation: 'membership.upsert',
        subject: 'subject-cloud-wire',
        email: 'cloud.member@example.test',
        displayName: 'Cloud Wire Member',
        role: 'member',
      },
    });

    const receipt = await delivery.receive(command);
    expectReceiptShape(receipt, {
      apiVersion,
      kind: 'IdentityAdapterReceiptV1',
      requestId: command.commandId,
      adapterId,
      organizationId,
      outcome: 'applied',
      replayed: false,
      retryable: false,
    });
    const email = 'cloud.member@example.test';
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.emailVerified).toBe(false);
    const membership = await prisma.orgMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId, userId: user.id } },
    });
    expect(membership.role).toBe('member');
    const association = await prisma.identityDirectorySubject.findUniqueOrThrow({
      where: { organizationId_subject: { organizationId, subject: 'subject-cloud-wire' } },
    });
    expect(association).toMatchObject({
      email,
      userId: user.id,
      membershipId: membership.id,
    });
    const afterFirst = await countRows();
    expect(afterFirst).toEqual({ users: 2, memberships: 1, subjects: 1, audits: 1, replays: 1 });

    const replayed = await delivery.receive(command);
    expect(replayed).toEqual({ ...receipt, replayed: true });
    expect(await countRows()).toEqual(afterFirst);
  });
});
