import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PrismaClient,
  type PrismaClient as CorePrismaClient,
} from '../../packages/db/src/index.js';
import { verifyDeliverySignature } from '../../packages/webhook-emitter/src/index.js';
import {
  decryptWebhookEndpointSecret,
  drainWebhookOutbox,
  encryptWebhookEndpointSecret,
} from '../../apps/worker/src/index.js';

const databaseUrl = process.env.CORE_WEBHOOK_OUTBOX_URL;
const strictDatabaseRun = process.env.CORE_WEBHOOK_OUTBOX_ACCEPTANCE === '1';

if (strictDatabaseRun && !databaseUrl) {
  throw new Error('CORE_WEBHOOK_OUTBOX_URL is required when CORE_WEBHOOK_OUTBOX_ACCEPTANCE=1');
}

const schema = readFileSync(
  new URL('../../packages/db/prisma/schema.prisma', import.meta.url),
  'utf8',
);
const migrationsRoot = new URL('../../packages/db/prisma/migrations/', import.meta.url);
const migrationName = '20261229090000_webhook_endpoint_deliveries';
const migrationSql = readFileSync(
  new URL(`${migrationName}/migration.sql`, migrationsRoot),
  'utf8',
);
const workerManifest = JSON.parse(
  readFileSync(new URL('../../apps/worker/package.json', import.meta.url), 'utf8'),
) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
const emitterDelivery = readFileSync(
  new URL('../../packages/webhook-emitter/src/delivery.ts', import.meta.url),
  'utf8',
);

function prismaModel(name: string): string {
  const block = schema.match(new RegExp(`^model ${name} \\{[\\s\\S]*?^\\}`, 'm'));
  if (!block) throw new Error(`missing Prisma model ${name}`);
  return block[0];
}

describe('Core webhook outbox shipping schema', () => {
  it('ships the additive webhook models with the pinned delivery shape only', () => {
    const endpoint = prismaModel('WebhookEndpoint');
    const delivery = prismaModel('WebhookDelivery');
    expect(endpoint).toContain('secretEncrypted');
    expect(endpoint).toContain('eventTypes');
    expect(endpoint).toContain('originFilters');
    expect(delivery).toContain('@@unique([endpointId, eventId])');
    expect(delivery).toContain('@@index([orgId, status, nextAttemptAt]');
    expect(delivery).toContain('claimToken');
    expect(delivery).toContain('references: [id, orgId]');
    expect(endpoint).toContain('@@unique([id, orgId])');
    expect(schema).toContain(
      'enum WebhookDeliveryStatus {\n  PENDING\n  DELIVERING\n  DELIVERED\n  FAILED\n}',
    );
    expect(prismaModel('Organization')).toContain('webhookEndpoints');
    expect(prismaModel('Organization')).toContain('webhookDeliveries');
    expect(schema).not.toContain('WorkspaceAuditEvent');
    expect(delivery).not.toContain('workspace_audit_events');
  });

  it('adds one fresh migration whose delivery rows are not tied to a mixed audit table', () => {
    const migrations = readdirSync(migrationsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(migrations).toEqual([
      '20261225000000_core_database_baseline',
      '20261226090000_installation_bootstrap_claims',
      '20261226140000_organization_cardinality_guard',
      '20261228120000_hosted_identity_adapter',
      migrationName,
      '20261231000000_core_connector_egress_catalog',
      '20261231060000_core_otel_export_config',
    ]);
    expect(migrationSql).toContain('CREATE TYPE "WebhookDeliveryStatus"');
    expect(migrationSql).toContain('CREATE TABLE "webhook_endpoints"');
    expect(migrationSql).toContain('CREATE TABLE "webhook_deliveries"');
    expect(migrationSql).toContain('webhook_endpoints_organization_id_fkey');
    expect(migrationSql).toContain('webhook_deliveries_organization_id_fkey');
    expect(migrationSql).toContain('webhook_endpoints_id_organization_id_key');
    expect(migrationSql).toContain('webhook_deliveries_endpoint_id_organization_id_fkey');
    expect(migrationSql).toContain('webhook_deliveries_endpoint_id_event_id_key');
    expect(migrationSql).toContain('"claim_token" TEXT');
    expect(migrationSql).not.toContain('workspace_audit_events');
  });

  it('keeps the worker delivery path free of hosted entitlement dependencies and URL-guard weakening', () => {
    expect(Object.keys(workerManifest.dependencies ?? {}).sort()).toEqual([
      '@headways/db',
      '@headways/webhook-emitter',
    ]);
    for (const dependency of Object.keys({
      ...workerManifest.dependencies,
      ...workerManifest.devDependencies,
    })) {
      expect(dependency).not.toMatch(/billing|stripe|enterprise|entitlement/i);
    }
    expect(emitterDelivery).toContain('resolveSafeUrl');
    expect(emitterDelivery).toContain("redirect: 'error'");
    expect(emitterDelivery).not.toMatch(/allowInsecureLocalhost/);
  });
});

describe('webhook credential format', () => {
  const key = '11'.repeat(32);
  const secret = 'test-webhook-signing-secret-0123456789abcdef';
  // Generated with the pinned packages/db/src/crypto.ts AES-256-GCM format.
  const pinnedCiphertext =
    'ZmNmNTczYjc0OTJkNzc2ZWM3ZDgwYTU4Ojg5YjkzZWNiNjVlMGFiMzdkMDBhMmJjMThjMTJlYjk1OmUwMzA5MDE3MmY5ZmM4ZTZjZDQxYjA4MzZlMWJlNjFiYjRlOGU0NDcwNjI5NDE5YTA1NzFlMTQwZTQ4NzJiNWNkYWQ5MGQ2OGE3NDEwNDQ4MGNmYzQ3ZTM';

  it('reads the pinned base64url(iv:tag:ciphertext) AES-256-GCM ciphertext with an operator key', () => {
    const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
    process.env.CREDENTIAL_ENCRYPTION_KEY = key;
    try {
      expect(decryptWebhookEndpointSecret(pinnedCiphertext)).toBe(secret);
      const encrypted = encryptWebhookEndpointSecret(secret);
      expect(encrypted).not.toContain(secret);
      expect(decryptWebhookEndpointSecret(encrypted)).toBe(secret);
      const decoded = Buffer.from(encrypted, 'base64url').toString('utf8').split(':');
      expect(decoded).toHaveLength(3);
      expect(decoded[0]).toMatch(/^[0-9a-f]{24}$/);
      expect(decoded[1]).toMatch(/^[0-9a-f]{32}$/);
      expect(() => decryptWebhookEndpointSecret(`${encrypted.slice(0, -4)}AAAA`)).toThrow(
        'credential unavailable',
      );
    } finally {
      if (previous === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
      else process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    }
  });
});

type DeliveryStatus = 'PENDING' | 'DELIVERING' | 'DELIVERED' | 'FAILED';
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

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_webhook_outbox')
  ) {
    throw new Error(
      'CORE_WEBHOOK_OUTBOX_URL must name an isolated loopback headways_core_webhook_outbox database',
    );
  }
  return value;
}

const runtimeDescribe = databaseUrl ? describe : describe.skip;
const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const secret = 'test-webhook-signing-secret-0123456789abcdef';

runtimeDescribe('Core webhook outbox drain over disposable PostgreSQL', () => {
  let prisma: CorePrismaClient;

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
      data: { email: `webhook-${randomUUID()}@test.local`, name: 'Webhook Owner' },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId: owner.id, slug: `webhook-${label}-${randomUUID()}`, name: label },
      });
    });
    return { organization, owner };
  }

  async function createEndpoint(
    orgId: string,
    overrides: {
      name?: string;
      url?: string;
      enabled?: boolean;
      secretEncrypted?: string;
      eventTypes?: string[];
      originFilters?: string[];
    } = {},
  ) {
    return prisma.webhookEndpoint.create({
      data: {
        orgId,
        name: overrides.name ?? `endpoint-${randomUUID()}`,
        url: overrides.url ?? `https://${randomUUID()}.webhook.example.test/hook`,
        secretEncrypted: overrides.secretEncrypted ?? encryptWebhookEndpointSecret(secret),
        eventTypes: overrides.eventTypes ?? ['run.completed'],
        ...(overrides.originFilters ? { originFilters: overrides.originFilters } : {}),
        ...(overrides.enabled === undefined ? {} : { enabled: overrides.enabled }),
      },
    });
  }

  async function createDelivery(input: {
    orgId: string;
    endpointId: string;
    eventId: string;
    eventType?: string;
    status?: DeliveryStatus;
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
        eventType: input.eventType ?? 'run.completed',
        payload: {
          type: input.eventType ?? 'run.completed',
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
    return drainWebhookOutbox(prisma, now, fetchImpl, claimClock);
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    await createInstallation();
  });

  afterEach(clean);

  it('claims only due PENDING rows once and never repeats a delivered row', async () => {
    const { organization } = await createOrganization('due');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const dueNow = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-due-now',
    });
    const duePast = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-due-past',
      nextAttemptAt: new Date(now.getTime() - 1000),
    });
    const future = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-future',
      nextAttemptAt: new Date(now.getTime() + 60_000),
    });
    const alreadyDelivered = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-delivered',
      status: 'DELIVERED',
      responseStatus: 200,
      responseBody: '',
    });
    const activeLease = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-active-lease',
      status: 'DELIVERING',
      claimedAt: new Date(now.getTime() - 60_000),
    });

    const transport = recordingFetch(() => new Response('ok', { status: 200 }));
    const first = await drainAt(now, transport.fetchImpl);

    expect(first).toEqual({ claimed: 2, delivered: 2, retried: 0, failed: 0 });
    expect(transport.calls.map((call) => header(call, 'webhook-id')).sort()).toEqual([
      'evt-due-now',
      'evt-due-past',
    ]);
    expect(new Set(transport.calls.map((call) => call.url))).toEqual(new Set([endpoint.url]));
    for (const call of transport.calls) {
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
    }
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: dueNow.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', attempts: 0, claimedAt: null });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: duePast.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', claimedAt: null });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: future.id } }),
    ).resolves.toMatchObject({ status: 'PENDING', attempts: 0 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: alreadyDelivered.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', responseStatus: 200 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: activeLease.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERING' });

    const repeated = await drainAt(now, transport.fetchImpl);
    expect(repeated).toEqual({ claimed: 0, delivered: 0, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(2);

    const atFuture = new Date(now.getTime() + 60_000);
    const later = await drainAt(atFuture, transport.fetchImpl);
    expect(later).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(3);
    expect(header(transport.calls[2]!, 'webhook-id')).toBe('evt-future');
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: alreadyDelivered.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED' });
  });

  it('isolates tenants and endpoints with independent retry state', async () => {
    const { organization: orgA } = await createOrganization('tenant-a');
    const { organization: orgB } = await createOrganization('tenant-b');
    const failingEndpoint = await createEndpoint(orgA.id, {
      url: 'https://a-fail.webhook.example.test/hook',
    });
    const healthyEndpoint = await createEndpoint(orgA.id, {
      url: 'https://a-ok.webhook.example.test/hook',
    });
    const otherTenantEndpoint = await createEndpoint(orgB.id, {
      url: 'https://b-ok.webhook.example.test/hook',
    });
    const now = new Date('2026-12-29T12:00:00.000Z');
    const failing = await createDelivery({
      orgId: orgA.id,
      endpointId: failingEndpoint.id,
      eventId: 'evt-a-fail',
    });
    const healthy = await createDelivery({
      orgId: orgA.id,
      endpointId: healthyEndpoint.id,
      eventId: 'evt-a-ok',
    });
    const otherTenant = await createDelivery({
      orgId: orgB.id,
      endpointId: otherTenantEndpoint.id,
      eventId: 'evt-b-ok',
    });

    let failingStatus = 500;
    const transport = recordingFetch(
      (request) =>
        new Response('result', {
          status: request.url.includes('a-fail') ? failingStatus : 200,
        }),
    );

    const first = await drainAt(now, transport.fetchImpl);
    expect(first).toEqual({ claimed: 3, delivered: 2, retried: 1, failed: 0 });
    expect(transport.calls).toHaveLength(3);
    expect(transport.calls.map((call) => call.url).sort()).toEqual([
      'https://a-fail.webhook.example.test/hook',
      'https://a-ok.webhook.example.test/hook',
      'https://b-ok.webhook.example.test/hook',
    ]);
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failing.id } }),
    ).resolves.toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: 500,
      claimedAt: null,
      nextAttemptAt: new Date(now.getTime() + 30_000),
    });
    for (const id of [healthy.id, otherTenant.id]) {
      await expect(
        prisma.webhookDelivery.findUniqueOrThrow({ where: { id } }),
      ).resolves.toMatchObject({ status: 'DELIVERED', attempts: 0, claimedAt: null });
    }

    const early = await drainAt(new Date(now.getTime() + 1000), transport.fetchImpl);
    expect(early).toEqual({ claimed: 0, delivered: 0, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(3);

    failingStatus = 200;
    const retry = await drainAt(new Date(now.getTime() + 30_000), transport.fetchImpl);
    expect(retry).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(4);
    expect(header(transport.calls[3]!, 'webhook-id')).toBe('evt-a-fail');
    expect(transport.calls[3]!.url).toBe('https://a-fail.webhook.example.test/hook');
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failing.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', attempts: 1, responseStatus: 200 });
  });

  it('applies 30s·2^(n−1) retry backoff and marks FAILED after five attempts', async () => {
    const { organization } = await createOrganization('backoff');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-backoff',
    });
    const transport = recordingFetch(() => new Response('boom', { status: 500 }));

    const first = await drainAt(now, transport.fetchImpl);
    expect(first).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
    const afterFirst = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: delivery.id },
    });
    expect(afterFirst).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: 500,
      responseBody: '500 non-2xx response',
      claimedAt: null,
    });
    expect(afterFirst.nextAttemptAt?.getTime()).toBe(now.getTime() + 30_000);

    const justBefore = await drainAt(new Date(now.getTime() + 29_999), transport.fetchImpl);
    expect(justBefore.claimed).toBe(0);
    expect(transport.calls).toHaveLength(1);

    const secondTransport = recordingFetch(() => new Response('ok', { status: 200 }));
    const second = await drainAt(new Date(afterFirst.nextAttemptAt!), secondTransport.fetchImpl);
    expect(second).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({
      status: 'DELIVERED',
      attempts: 1,
      responseStatus: 200,
      responseBody: '',
    });

    const exhausted = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-exhausted',
      attempts: 4,
    });
    const failing = recordingFetch(() => new Response('boom', { status: 500 }));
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
    const afterFailure = await drainAt(
      new Date(now.getTime() + 24 * 60 * 60_000),
      failing.fetchImpl,
    );
    expect(afterFailure.claimed).toBe(0);
  });

  it('reclaims only stale DELIVERING leases and recovers them', async () => {
    const { organization } = await createOrganization('lease');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const stale = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-stale',
      status: 'DELIVERING',
      claimedAt: new Date(now.getTime() - 6 * 60_000),
    });
    const active = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-active',
      status: 'DELIVERING',
      claimedAt: new Date(now.getTime() - 4 * 60_000),
    });
    const transport = recordingFetch(() => new Response('ok', { status: 200 }));

    const result = await drainAt(now, transport.fetchImpl);
    expect(result).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(1);
    expect(header(transport.calls[0]!, 'webhook-id')).toBe('evt-stale');
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: stale.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', claimedAt: null });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: active.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERING' });
  });

  it('only the current lease holder can record an outcome after a stale reclaim', async () => {
    const { organization } = await createOrganization('lease-loss');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-lease-loss',
    });

    const reclaimTransport = recordingFetch(() => new Response('reclaimed', { status: 500 }));
    let reclaimResult: Awaited<ReturnType<typeof drainWebhookOutbox>> | undefined;
    const originalTransport = recordingFetch(async () => {
      reclaimResult = await drainAt(
        new Date(now.getTime() + 6 * 60_000),
        reclaimTransport.fetchImpl,
      );
      return new Response('original', { status: 200 });
    });

    const result = await drainAt(now, originalTransport.fetchImpl);
    expect(reclaimResult).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
    expect(result).toEqual({ claimed: 1, delivered: 0, retried: 0, failed: 0 });
    expect(originalTransport.calls).toHaveLength(1);
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: 500,
      nextAttemptAt: new Date(now.getTime() + 6 * 60_000 + 30_000),
    });
  });

  it('delivers at least once: a response lost after receipt repeats the same event', async () => {
    const { organization } = await createOrganization('at-least-once');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-duplicate-possible',
    });

    let received = 0;
    const transport = recordingFetch(() => {
      received += 1;
      if (received === 1) throw new Error('connection reset after receiver accepted');
      return new Response('ok', { status: 200 });
    });

    const first = await drainAt(now, transport.fetchImpl);
    expect(first).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
    const retryAt = new Date(now.getTime() + 30_000);
    const second = await drainAt(retryAt, transport.fetchImpl);
    expect(second).toEqual({ claimed: 1, delivered: 1, retried: 0, failed: 0 });
    expect(transport.calls).toHaveLength(2);
    expect(transport.calls.map((call) => header(call, 'webhook-id'))).toEqual([
      'evt-duplicate-possible',
      'evt-duplicate-possible',
    ]);
    expect(transport.calls[0]!.init?.body).toBe(transport.calls[1]!.init?.body);
    for (const call of transport.calls) {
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
    }
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', attempts: 1 });
  });

  it('claims a due row only once when drains run concurrently', async () => {
    const { organization } = await createOrganization('concurrent');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-concurrent',
    });
    const transport = recordingFetch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response('ok', { status: 200 });
    });

    const results = await Promise.all([
      drainAt(now, transport.fetchImpl),
      drainAt(now, transport.fetchImpl),
    ]);
    expect(results.reduce((claimed, result) => claimed + result.claimed, 0)).toBe(1);
    expect(results.reduce((delivered, result) => delivered + result.delivered, 0)).toBe(1);
    expect(transport.calls).toHaveLength(1);
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', attempts: 0 });
  });

  it('skips disabled endpoints without sending and completes the row', async () => {
    const { organization } = await createOrganization('disabled');
    const endpoint = await createEndpoint(organization.id, { enabled: false });
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-disabled',
    });
    const transport = recordingFetch(() => new Response('ok', { status: 200 }));
    const lines: string[] = [];
    const original = console.info;
    console.info = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    };
    try {
      const result = await drainAt(now, transport.fetchImpl);
      expect(result).toEqual({ claimed: 1, delivered: 0, retried: 0, failed: 0 });
    } finally {
      console.info = original;
    }
    expect(transport.calls).toHaveLength(0);
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', claimedAt: null });
    const outcomes = lines
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((line): line is Record<string, unknown> => line?.msg === 'webhook_delivery');
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      delivery_id: delivery.id,
      event_id: 'evt-disabled',
      status: 'skipped',
    });
  });

  it('refuses to claim or reclaim rows until the operator credential key is valid', async () => {
    const { organization } = await createOrganization('config');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const due = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-config-due',
    });
    const staleClaimedAt = new Date(now.getTime() - 10 * 60_000);
    const stale = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-config-stale',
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

  it('raises a redacted credential error and sends nothing for undecryptable secrets', async () => {
    const { organization } = await createOrganization('decrypt');
    const endpoint = await createEndpoint(organization.id, {
      secretEncrypted: 'not-a-valid-ciphertext',
    });
    const now = new Date('2026-12-29T12:00:00.000Z');
    await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-decrypt',
    });
    const transport = recordingFetch(() => new Response('ok', { status: 200 }));
    const lines: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    };
    try {
      await expect(drainAt(now, transport.fetchImpl)).rejects.toThrow('credential unavailable');
    } finally {
      console.error = original;
    }
    expect(transport.calls).toHaveLength(0);
    const logged = lines.join('\n');
    expect(logged).toContain('credential_decrypt_error');
    expect(logged).toContain(endpoint.id);
    expect(logged).not.toContain('not-a-valid-ciphertext');
    expect(logged).not.toContain(secret);
  });

  it('keeps the URL guard on real sends when no injected transport is used', async () => {
    const { organization } = await createOrganization('guard');
    const endpoint = await createEndpoint(organization.id, {
      url: 'http://127.0.0.1:9/hook',
    });
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-guard',
    });
    const result = await drainAt(now);
    expect(result).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: null,
      responseBody: 'endpoint URL failed safety validation',
    });
  });

  it('rejects a delivery row whose endpoint belongs to another organization', async () => {
    const { organization: orgA } = await createOrganization('cross-tenant-a');
    const { organization: orgB } = await createOrganization('cross-tenant-b');
    const endpointB = await createEndpoint(orgB.id);

    await expect(
      createDelivery({
        orgId: orgA.id,
        endpointId: endpointB.id,
        eventId: 'evt-cross-tenant',
      }),
    ).rejects.toMatchObject({ code: 'P2003' });

    const constraints = await prisma.$queryRawUnsafe<Array<{ conname: string }>>(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'webhook_deliveries'::regclass`,
    );
    expect(constraints.map((constraint) => constraint.conname)).toContain(
      'webhook_deliveries_endpoint_id_organization_id_fkey',
    );
  });

  it('never sends a payload to an endpoint outside the delivery organization', async () => {
    const { organization: orgA } = await createOrganization('cross-tenant-send-a');
    const { organization: orgB } = await createOrganization('cross-tenant-send-b');
    const endpointB = await createEndpoint(orgB.id, {
      url: 'https://b.cross-tenant.webhook.example.test/hook',
    });
    const now = new Date('2026-12-29T12:00:00.000Z');
    const mismatched = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'");
      return tx.webhookDelivery.create({
        data: {
          orgId: orgA.id,
          endpointId: endpointB.id,
          eventId: 'evt-cross-tenant-bypass',
          eventType: 'run.completed',
          payload: {
            type: 'run.completed',
            timestamp: now.toISOString(),
            data: {
              org_id: orgA.id,
              run_id: 'run-cross',
              origin: 'api_triggered',
              status: 'completed',
            },
          },
        },
      });
    });

    const transport = recordingFetch(() => new Response('ok', { status: 200 }));
    const result = await drainAt(now, transport.fetchImpl);

    expect(transport.calls).toHaveLength(0);
    expect(result).toEqual({ claimed: 1, delivered: 0, retried: 0, failed: 0 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: mismatched.id } }),
    ).resolves.toMatchObject({ status: 'DELIVERED', responseStatus: null });
  });

  it('does not re-claim a retried row from a stale due snapshot or send inside backoff', async () => {
    const { organization } = await createOrganization('stale-snapshot');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-stale-snapshot',
    });

    const delegate = prisma.webhookDelivery as unknown as {
      findMany: (...args: unknown[]) => Promise<unknown[]>;
    };
    const originalFindMany = delegate.findMany.bind(prisma.webhookDelivery);
    let releaseScan: () => void = () => {};
    const scanGate = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });
    let snapshotCaptured: () => void = () => {};
    const snapshot = new Promise<void>((resolve) => {
      snapshotCaptured = resolve;
    });
    let pauseNextScan = true;
    delegate.findMany = async (...args: unknown[]) => {
      const rows = await originalFindMany(...args);
      if (pauseNextScan) {
        pauseNextScan = false;
        snapshotCaptured();
        await scanGate;
      }
      return rows;
    };

    const transportA = recordingFetch(() => new Response('stale', { status: 200 }));
    const transportB = recordingFetch(() => new Response('retry', { status: 500 }));
    try {
      const pendingA = drainAt(now, transportA.fetchImpl);
      await snapshot;
      const resultB = await drainAt(now, transportB.fetchImpl);
      expect(resultB).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
      await expect(
        prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
      ).resolves.toMatchObject({
        status: 'PENDING',
        attempts: 1,
        nextAttemptAt: new Date(now.getTime() + 30_000),
      });
      releaseScan();
      const resultA = await pendingA;
      expect(resultA).toEqual({ claimed: 0, delivered: 0, retried: 0, failed: 0 });
    } finally {
      delegate.findMany = originalFindMany;
    }

    expect(transportB.calls).toHaveLength(1);
    expect(transportA.calls).toHaveLength(0);
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({
      status: 'PENDING',
      attempts: 1,
      nextAttemptAt: new Date(now.getTime() + 30_000),
    });
  });

  it('lets concurrent drains claim distinct due rows once each', async () => {
    const { organization } = await createOrganization('concurrent-valid');
    const endpoint = await createEndpoint(organization.id);
    const now = new Date('2026-12-29T12:00:00.000Z');
    for (const eventId of ['evt-concurrent-valid-1', 'evt-concurrent-valid-2']) {
      await createDelivery({
        orgId: organization.id,
        endpointId: endpoint.id,
        eventId,
      });
    }
    const transport = recordingFetch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response('ok', { status: 200 });
    });

    const results = await Promise.all([
      drainAt(now, transport.fetchImpl),
      drainAt(now, transport.fetchImpl),
    ]);
    expect(results.reduce((claimed, result) => claimed + result.claimed, 0)).toBe(2);
    expect(results.reduce((delivered, result) => delivered + result.delivered, 0)).toBe(2);
    expect(transport.calls).toHaveLength(2);
    expect(new Set(transport.calls.map((call) => header(call, 'webhook-id')))).toEqual(
      new Set(['evt-concurrent-valid-1', 'evt-concurrent-valid-2']),
    );
    await expect(prisma.webhookDelivery.count({ where: { status: 'DELIVERED' } })).resolves.toBe(2);
  });

  it('does not let an old claimant overwrite a later claim stamped with the same claimedAt', async () => {
    const { organization } = await createOrganization('equal-timestamp');
    const endpoint = await createEndpoint(organization.id);
    const firstNow = new Date('2026-12-29T12:00:00.000Z');
    const reclaimNow = new Date(firstNow.getTime() + 6 * 60_000);
    const delivery = await createDelivery({
      orgId: organization.id,
      endpointId: endpoint.id,
      eventId: 'evt-equal-timestamp',
    });
    const equalClaimClock = () => new Date(firstNow.getTime());

    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let signalFirstClaim: () => void = () => {};
    const firstClaimed = new Promise<void>((resolve) => {
      signalFirstClaim = resolve;
    });
    let firstToken = '';
    const firstTransport = recordingFetch(async () => {
      const row = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      firstToken = row.claimToken ?? '';
      expect(row.claimedAt?.getTime()).toBe(firstNow.getTime());
      signalFirstClaim();
      await firstGate;
      return new Response('late original', { status: 200 });
    });
    let secondToken = '';
    const secondTransport = recordingFetch(async () => {
      const row = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      secondToken = row.claimToken ?? '';
      expect(row.claimedAt?.getTime()).toBe(firstNow.getTime());
      return new Response('new claimant retry', { status: 500 });
    });

    const pendingFirst = drainAt(firstNow, firstTransport.fetchImpl, equalClaimClock);
    await firstClaimed;
    const second = await drainAt(reclaimNow, secondTransport.fetchImpl, equalClaimClock);
    expect(second).toEqual({ claimed: 1, delivered: 0, retried: 1, failed: 0 });
    expect(firstToken).not.toBe('');
    expect(secondToken).not.toBe('');
    expect(secondToken).not.toBe(firstToken);

    releaseFirst();
    const first = await pendingFirst;
    expect(first).toEqual({ claimed: 1, delivered: 0, retried: 0, failed: 0 });
    await expect(
      prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } }),
    ).resolves.toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: 500,
      nextAttemptAt: new Date(reclaimNow.getTime() + 30_000),
    });
  });
});
