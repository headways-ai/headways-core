import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient as CorePrismaClient } from '../../packages/db/src/index.js';
import { verifyDeliverySignature } from '../../packages/webhook-emitter/src/index.js';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const workerRoot = resolve(repoRoot, 'apps/worker');
const artifactEntry = resolve(workerRoot, 'dist/index.js');
const artifactMap = resolve(workerRoot, 'dist/index.js.map');
const artifactDts = resolve(workerRoot, 'dist/index.d.ts');
const tsupConfig = resolve(workerRoot, 'tsup.config.ts');
const packageJson = JSON.parse(readFileSync(resolve(workerRoot, 'package.json'), 'utf8')) as {
  scripts?: Record<string, string>;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  bin?: unknown;
};
const workerExports = [
  'WebhookCredentialConfigurationError',
  'WebhookCredentialDecryptError',
  'assertWebhookCredentialConfiguration',
  'createWorkerLoop',
  'decryptWebhookEndpointSecret',
  'drainOtelBatch',
  'drainWebhookOutbox',
  'encryptWebhookEndpointSecret',
];

function importProbe(extraEnv: Record<string, string>) {
  const directory = mkdtempSync(join(tmpdir(), 'headways-core-worker-artifact-import-'));
  try {
    const preload = join(directory, 'probe-preload.mjs');
    const probe = join(directory, 'probe.mjs');
    writeFileSync(
      preload,
      [
        'const calls = [];',
        'globalThis.__WORKER_ARTIFACT_PROBE__ = calls;',
        "globalThis.fetch = () => { calls.push('fetch'); throw new Error('network attempted during import'); };",
        "const net = (await import('node:net')).default;",
        "net.Socket.prototype.connect = function () { calls.push('net.connect'); throw new Error('network attempted during import'); };",
        '',
      ].join('\n'),
    );
    writeFileSync(
      probe,
      [
        `const mod = await import(${JSON.stringify(pathToFileURL(artifactEntry).href)});`,
        "console.log(JSON.stringify({ keys: Object.keys(mod).sort(), calls: globalThis.__WORKER_ARTIFACT_PROBE__ ?? [], hasCredentialEnv: Object.hasOwn(process.env, 'CREDENTIAL_ENCRYPTION_KEY'), hasDatabaseEnv: Object.hasOwn(process.env, 'DATABASE_URL') }));",
        '',
      ].join('\n'),
    );
    return spawnSync(process.execPath, [probe], {
      cwd: directory,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: directory,
        TMPDIR: tmpdir(),
        LANG: 'en_US.UTF-8',
        NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
        ...extraEnv,
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('compiled Core worker artifact', () => {
  it('replaces the no-op build and exposes the compiled entry without a source loader', () => {
    expect(packageJson.scripts?.build).toMatch(/\btsup\b/);
    expect(packageJson.scripts?.build).not.toMatch(/\b(?:echo|noop)\b/);
    expect(packageJson.scripts?.start).toBeUndefined();
    expect(packageJson.scripts?.dev).toBeUndefined();
    expect(packageJson.bin).toBeUndefined();
    expect(packageJson.dependencies?.tsx).toBeUndefined();
    expect(packageJson.devDependencies?.tsx).toBeUndefined();
    expect(packageJson.devDependencies?.tsup).toBeDefined();
    expect(Object.keys(packageJson.dependencies ?? {}).sort()).toEqual([
      '@headways/db',
      '@headways/webhook-emitter',
    ]);
    const entry = packageJson.exports?.['.'] as { types?: string; import?: string } | undefined;
    expect(entry?.import).toBe('./dist/index.js');
    expect(entry?.types).toBe('./dist/index.d.ts');
    expect(existsSync(tsupConfig)).toBe(true);
    const config = readFileSync(tsupConfig, 'utf8');
    expect(config).toContain('src/index.ts');
    for (const bundled of ['@headways/webhook-emitter', '@headways/url-guard', 'undici']) {
      expect(config).toContain(bundled);
    }
  });

  it('emits compiled JavaScript and declarations from a clean build without a Prisma engine or source loader', () => {
    rmSync(resolve(workerRoot, 'dist'), { recursive: true, force: true });
    expect(existsSync(artifactEntry)).toBe(false);
    const build = spawnSync('pnpm', ['--filter', '@headways/worker', 'build'], {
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
    expect(existsSync(artifactDts)).toBe(true);
    const built = readFileSync(artifactEntry, 'utf8');
    expect(built).toContain('drainWebhookOutbox');
    expect(built).toContain('encryptWebhookEndpointSecret');
    expect(built).toContain('endpoint URL failed safety validation');
    expect(built).not.toMatch(/libquery_engine|query_engine_bg|generated\/prisma/);
    expect(built).not.toMatch(
      /(?:from|import\()\s*["']@headways\/(?:db|webhook-emitter|url-guard)["']/,
    );
    expect(built).not.toMatch(/\btsx\b|registerHooks/);
    expect(built).not.toContain('/Users/');
    const declarations = readFileSync(artifactDts, 'utf8');
    expect(declarations).toContain('drainWebhookOutbox');
    expect(declarations).toContain('WebhookDrainResult');
  }, 300_000);

  it('imports the compiled entry in a bare Node environment without credentials, a database, or network', () => {
    const result = importProbe({});
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stderr).toBe('');
    const observed = JSON.parse(result.stdout.trim()) as {
      keys: string[];
      calls: string[];
      hasCredentialEnv: boolean;
      hasDatabaseEnv: boolean;
    };
    expect(observed.keys).toEqual(workerExports);
    expect(observed.calls).toEqual([]);
    expect(observed.hasCredentialEnv).toBe(false);
    expect(observed.hasDatabaseEnv).toBe(false);
  });

  it('imports the compiled entry inertly even when credential and database environment variables are present', () => {
    const result = importProbe({
      CREDENTIAL_ENCRYPTION_KEY: 'not-a-valid-key',
      DATABASE_URL: 'postgresql://invalid:invalid@127.0.0.1:1/none',
    });
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stderr).toBe('');
    const observed = JSON.parse(result.stdout.trim()) as {
      keys: string[];
      calls: string[];
      hasCredentialEnv: boolean;
      hasDatabaseEnv: boolean;
    };
    expect(observed.keys).toEqual(workerExports);
    expect(observed.calls).toEqual([]);
    expect(observed.hasCredentialEnv).toBe(true);
    expect(observed.hasDatabaseEnv).toBe(true);
  });
});

const databaseUrl = process.env.CORE_WORKER_ARTIFACT_URL;
const strictRun = process.env.CORE_WORKER_ARTIFACT_ACCEPTANCE === '1';

if (strictRun && !databaseUrl) {
  throw new Error('CORE_WORKER_ARTIFACT_URL is required when CORE_WORKER_ARTIFACT_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_worker_artifact')
  ) {
    throw new Error(
      'CORE_WORKER_ARTIFACT_URL must name an isolated loopback headways_core_worker_artifact database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl && strictRun ? describe : describe.skip;
const runtimeSuite = 'compiled Core worker artifact over disposable PostgreSQL';
const secret = 'test-webhook-signing-secret-0123456789abcdef';
const credentialKey = '11'.repeat(32);

type WorkerArtifact = {
  drainWebhookOutbox: (
    db: CorePrismaClient,
    now?: Date,
    fetchImpl?: typeof fetch,
    claimClock?: () => Date,
  ) => Promise<{ claimed: number; delivered: number; retried: number; failed: number }>;
  encryptWebhookEndpointSecret: (plaintext: string) => string;
  decryptWebhookEndpointSecret: (encoded: string) => string;
  assertWebhookCredentialConfiguration: () => void;
};

type RecordedRequest = { url: string; init?: RequestInit };

function recordingFetch(
  respond: (request: RecordedRequest, index: number) => Response | Promise<Response>,
) {
  const calls: RecordedRequest[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = { url: String(input), init };
    calls.push(request);
    return respond(request, calls.length - 1);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function header(request: RecordedRequest, name: string): string {
  return String((request.init?.headers as Record<string, string> | undefined)?.[name]);
}

runtimeDescribe(runtimeSuite, () => {
  let prisma: CorePrismaClient;
  let worker: WorkerArtifact;

  async function clean() {
    await prisma.webhookDelivery.deleteMany();
    await prisma.webhookEndpoint.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.orgMember.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.bootstrapClaim.deleteMany();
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

  async function createOrganization(label: string) {
    const owner = await prisma.user.create({
      data: { email: `worker-artifact-${randomUUID()}@test.local`, name: 'Worker Artifact Owner' },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId: owner.id, slug: `artifact-${label}-${randomUUID()}`, name: label },
      });
    });
    return { organization, owner };
  }

  async function createEndpoint(
    orgId: string,
    overrides: { enabled?: boolean; secretEncrypted?: string } = {},
  ) {
    return prisma.webhookEndpoint.create({
      data: {
        orgId,
        name: `endpoint-${randomUUID()}`,
        url: `https://${randomUUID()}.webhook.example.test/hook`,
        secretEncrypted: overrides.secretEncrypted ?? worker.encryptWebhookEndpointSecret(secret),
        eventTypes: ['run.completed'],
        ...(overrides.enabled === undefined ? {} : { enabled: overrides.enabled }),
      },
    });
  }

  async function createDelivery(input: {
    orgId: string;
    endpointId: string;
    eventId: string;
    status?: 'PENDING' | 'DELIVERING' | 'DELIVERED' | 'FAILED';
    attempts?: number;
    nextAttemptAt?: Date | null;
    claimedAt?: Date | null;
    responseStatus?: number | null;
    responseBody?: string | null;
  }) {
    return prisma.webhookDelivery.create({
      data: {
        orgId: input.orgId,
        endpointId: input.endpointId,
        eventId: input.eventId,
        eventType: 'run.completed',
        payload: {
          type: 'run.completed',
          timestamp: new Date('2026-12-29T12:00:00.000Z').toISOString(),
          data: {
            org_id: input.orgId,
            run_id: 'run-synthetic',
            origin: 'api_triggered',
            status: 'completed',
          },
        },
        status: input.status ?? 'PENDING',
        attempts: input.attempts ?? 0,
        nextAttemptAt: input.nextAttemptAt ?? null,
        claimedAt: input.claimedAt ?? null,
        responseStatus: input.responseStatus ?? null,
        responseBody: input.responseBody ?? null,
      },
    });
  }

  function drainAt(
    now: Date,
    fetchImpl?: typeof fetch,
    claimClock: () => Date = () => new Date(now.getTime()),
  ) {
    return worker.drainWebhookOutbox(prisma, now, fetchImpl, claimClock);
  }

  beforeAll(async () => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = credentialKey;
    const dbModule = await import('../../packages/db/src/index.js');
    prisma = new dbModule.PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
    worker = (await import(pathToFileURL(artifactEntry).href)) as WorkerArtifact;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    await createInstallation();
  });

  afterEach(clean);

  it('does not claim or deliver a due row when the compiled entry is imported with database and credential env present', async () => {
    const { organization } = await createOrganization('inert');
    const endpoint = await createEndpoint(organization.id);
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-inert',
    });

    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `await import(${JSON.stringify(pathToFileURL(artifactEntry).href)});`,
      ],
      {
        cwd: tmpdir(),
        env: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          HOME: tmpdir(),
          TMPDIR: tmpdir(),
          DATABASE_URL: disposableUrl,
          CREDENTIAL_ENCRYPTION_KEY: credentialKey,
        },
        encoding: 'utf8',
        timeout: 60_000,
      },
    );
    expect(child.error).toBeUndefined();
    expect(child.status, `${child.stdout}\n${child.stderr}`).toBe(0);
    expect(child.stderr).toBe('');

    const row = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(row).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      claimedAt: null,
      claimToken: null,
      nextAttemptAt: null,
      responseStatus: null,
    });
  });

  it('claims and delivers a due row once through the explicitly invoked compiled export and a synthetic injected transport', async () => {
    const { organization } = await createOrganization('deliver');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const due = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-due',
    });
    const future = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-future',
      nextAttemptAt: new Date(now.getTime() + 60_000),
    });

    const transport = recordingFetch(() => new Response('ok', { status: 200 }));
    const first = await drainAt(now, transport.fetchImpl);

    expect(first).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(1);
    const call = transport.calls[0]!;
    expect(call.url).toBe(endpoint.url);
    expect(header(call, 'webhook-id')).toBe('evt-artifact-due');
    expect(
      verifyDeliverySignature({
        secret,
        body: String(call.init?.body),
        'webhook-id': header(call, 'webhook-id'),
        'webhook-timestamp': header(call, 'webhook-timestamp'),
        'webhook-signature': header(call, 'webhook-signature'),
        toleranceSeconds: 300,
      }),
    ).toBe(true);
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: due.id } }),
    ).resolves.toMatchObject({
      status: 'DELIVERED',
      attempts: 0,
      claimedAt: null,
      claimToken: null,
      responseStatus: 200,
    });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: future.id } }),
    ).resolves.toMatchObject({ status: 'PENDING', attempts: 0, claimedAt: null });

    const repeated = await drainAt(now, transport.fetchImpl);
    expect(repeated).toEqual({ claimed: 0, delivered: 0, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(1);

    const laterNow = new Date(now.getTime() + 60_000);
    const later = await drainAt(laterNow, transport.fetchImpl);
    expect(later).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(2);
    expect(header(transport.calls[1]!, 'webhook-id')).toBe('evt-artifact-future');
  });

  it('applies retry backoff and marks FAILED after five attempts through the compiled export', async () => {
    const { organization } = await createOrganization('backoff');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-backoff',
    });
    const failing = recordingFetch(() => new Response('boom', { status: 500 }));

    const first = await drainAt(now, failing.fetchImpl);
    expect(first).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
    const afterFirst = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
    });
    expect(afterFirst).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: 500,
      claimedAt: null,
      claimToken: null,
    });
    expect(afterFirst.nextAttemptAt?.getTime()).toBe(now.getTime() + 30_000);

    const justBefore = await drainAt(new Date(now.getTime() + 29_999), failing.fetchImpl);
    expect(justBefore.claimed).toBe(0);
    expect(failing.calls).toHaveLength(1);

    const succeeded = recordingFetch(() => new Response('ok', { status: 200 }));
    const dueAgain = await drainAt(new Date(afterFirst.nextAttemptAt!), succeeded.fetchImpl);
    expect(dueAgain).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', attempts: 1, responseStatus: 200 });

    const exhausted = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-exhausted',
      attempts: 4,
    });
    const last = await drainAt(now, failing.fetchImpl);
    expect(last).toEqual({ claimed: 1, delivered: 0, retried: 0, failed: 1 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: exhausted.id } }),
    ).resolves.toMatchObject({
      status: 'FAILED',
      attempts: 5,
      nextAttemptAt: null,
      claimedAt: null,
      responseStatus: 500,
    });
  });

  it('reclaims only stale DELIVERING leases through the compiled export', async () => {
    const { organization } = await createOrganization('lease');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const stale = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-stale',
      status: 'DELIVERING',
      claimedAt: new Date(now.getTime() - 6 * 60_000),
    });
    const active = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-active',
      status: 'DELIVERING',
      claimedAt: new Date(now.getTime() - 4 * 60_000),
    });

    const transport = recordingFetch(() => new Response('ok', { status: 200 }));
    const result = await drainAt(now, transport.fetchImpl);
    expect(result).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(1);
    expect(header(transport.calls[0]!, 'webhook-id')).toBe('evt-artifact-stale');
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: stale.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', claimedAt: null, claimToken: null });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: active.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERING' });
  });

  it('only the current compiled lease holder can record an outcome after a stale reclaim', async () => {
    const { organization } = await createOrganization('lease-loss');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const loss = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-lease-loss',
    });
    const reclaimTransport = recordingFetch(() => new Response('reclaimed', { status: 500 }));
    let reclaimResult: Awaited<ReturnType<WorkerArtifact['drainWebhookOutbox']>> | undefined;
    const originalTransport = recordingFetch(async () => {
      reclaimResult = await drainAt(
        new Date(now.getTime() + 6 * 60_000),
        reclaimTransport.fetchImpl,
      );
      return new Response('original', { status: 200 });
    });
    const original = await drainAt(now, originalTransport.fetchImpl);
    expect(reclaimResult).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
    expect(original).toEqual({ claimed: 1, delivered: 0, retried: 0, failed: 0 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: loss.id } }),
    ).resolves.toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: 500,
      nextAttemptAt: new Date(now.getTime() + 6 * 60_000 + 30_000),
      claimedAt: null,
      claimToken: null,
    });
  });

  it('refuses to claim or reclaim rows until the operator credential key is valid through the compiled export', async () => {
    const { organization } = await createOrganization('config');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const due = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-config-due',
    });
    const staleClaimedAt = new Date(now.getTime() - 10 * 60_000);
    const stale = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-artifact-config-stale',
      status: 'DELIVERING',
      claimedAt: staleClaimedAt,
    });
    const transport = recordingFetch(() => new Response('ok', { status: 200 }));
    const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
    try {
      delete process.env.CREDENTIAL_ENCRYPTION_KEY;
      await expect(drainAt(now, transport.fetchImpl)).rejects.toThrow('CREDENTIAL_ENCRYPTION_KEY');
      process.env.CREDENTIAL_ENCRYPTION_KEY = 'not-a-64-character-hex-key';
      await expect(drainAt(now, transport.fetchImpl)).rejects.toThrow('CREDENTIAL_ENCRYPTION_KEY');
    } finally {
      if (previous === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
      else process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    }
    expect(transport.calls).toHaveLength(0);
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: due.id } }),
    ).resolves.toMatchObject({ status: 'PENDING', claimedAt: null });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: stale.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERING', claimedAt: staleClaimedAt });
  });
});
