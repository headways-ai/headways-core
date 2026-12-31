import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PrismaClient,
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  enqueueTestDelivery,
  getDeliveryForRedelivery,
  getWebhookEndpoint,
  listDeliveriesForEndpoint,
  listWebhookEndpoints,
  resetDeliveryForRedelivery,
  rotateWebhookEndpointSecret,
  updateWebhookEndpoint,
  decryptWebhookEndpointSecret,
  encryptWebhookEndpointSecret,
  WebhookCredentialConfigurationError,
  WebhookCredentialDecryptError,
  type PrismaClient as CorePrismaClient,
} from '../../packages/db/src/index.js';
import {
  assertWebhookCredentialConfiguration,
  decryptWebhookEndpointSecret as workerDecryptWebhookEndpointSecret,
  encryptWebhookEndpointSecret as workerEncryptWebhookEndpointSecret,
  WebhookCredentialConfigurationError as WorkerCredentialConfigurationError,
  WebhookCredentialDecryptError as WorkerCredentialDecryptError,
} from '../../apps/worker/src/index.js';

const databaseUrl = process.env.CORE_WEBHOOK_ENDPOINTS_URL;
const strictDatabaseRun = process.env.CORE_WEBHOOK_ENDPOINTS_ACCEPTANCE === '1';

if (strictDatabaseRun && !databaseUrl) {
  throw new Error(
    'CORE_WEBHOOK_ENDPOINTS_URL is required when CORE_WEBHOOK_ENDPOINTS_ACCEPTANCE=1',
  );
}

const schema = readFileSync(
  new URL('../../packages/db/prisma/schema.prisma', import.meta.url),
  'utf8',
);

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_webhook_endpoints')
  ) {
    throw new Error(
      'CORE_WEBHOOK_ENDPOINTS_URL must name an isolated loopback headways_core_webhook_endpoints database',
    );
  }
  return value;
}

const runtimeDescribe = databaseUrl ? describe : describe.skip;
const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;

const PINNED_KEY = '11'.repeat(32);
const PINNED_SECRET = 'test-webhook-signing-secret-0123456789abcdef';
// Generated with the pinned packages/db/src/crypto.ts AES-256-GCM format and PINNED_KEY.
const PINNED_CIPHERTEXT =
  'ZmNmNTczYjc0OTJkNzc2ZWM3ZDgwYTU4Ojg5YjkzZWNiNjVlMGFiMzdkMDBhMmJjMThjMTJlYjk1OmUwMzA5MDE3MmY5ZmM4ZTZjZDQxYjA4MzZlMWJlNjFiYjRlOGU0NDcwNjI5NDE5YTA1NzFlMTQwZTQ4NzJiNWNkYWQ5MGQ2OGE3NDEwNDQ4MGNmYzQ3ZTM';

const PUBLIC_ENDPOINT_KEYS = [
  'createdAt',
  'enabled',
  'eventTypes',
  'id',
  'name',
  'originFilters',
  'secretLastRotatedAt',
  'url',
].sort();

const DELIVERY_HISTORY_KEYS = [
  'attempts',
  'createdAt',
  'eventId',
  'eventType',
  'id',
  'responseBody',
  'responseStatus',
  'status',
].sort();

describe('Core webhook endpoints shipping schema', () => {
  it('keeps the endpoint uniqueness and delivery tenant foreign key the primitives rely on', () => {
    expect(schema).toContain('@@unique([id, orgId])');
    expect(schema).toContain('@@unique([endpointId, eventId])');
    expect(schema).toContain('references: [id, orgId]');
    expect(schema).toContain("onDelete: Cascade");
    expect(schema).toContain('secretEncrypted     String    @map("secret_encrypted")');
  });
});

describe('webhook credential format', () => {
  it('reads the pinned ciphertext and keeps worker exports delegated to @headways/db', () => {
    const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
    process.env.CREDENTIAL_ENCRYPTION_KEY = PINNED_KEY;
    try {
      expect(decryptWebhookEndpointSecret(PINNED_CIPHERTEXT)).toBe(PINNED_SECRET);
      expect(workerDecryptWebhookEndpointSecret(PINNED_CIPHERTEXT)).toBe(PINNED_SECRET);
      expect(workerDecryptWebhookEndpointSecret).toBe(decryptWebhookEndpointSecret);
      expect(workerEncryptWebhookEndpointSecret).toBe(encryptWebhookEndpointSecret);
      expect(WorkerCredentialDecryptError).toBe(WebhookCredentialDecryptError);
      expect(WorkerCredentialConfigurationError).toBe(WebhookCredentialConfigurationError);

      const encrypted = encryptWebhookEndpointSecret(PINNED_SECRET);
      expect(encrypted).not.toContain(PINNED_SECRET);
      expect(workerDecryptWebhookEndpointSecret(encrypted)).toBe(PINNED_SECRET);
      const decoded = Buffer.from(encrypted, 'base64url').toString('utf8').split(':');
      expect(decoded).toHaveLength(3);
      expect(decoded[0]).toMatch(/^[0-9a-f]{24}$/);
      expect(decoded[1]).toMatch(/^[0-9a-f]{32}$/);
      expect(() => decryptWebhookEndpointSecret(`${encrypted.slice(0, -4)}AAAA`)).toThrow(
        'credential unavailable',
      );
      expect(() => workerDecryptWebhookEndpointSecret('%%%')).toThrow(
        WorkerCredentialDecryptError,
      );
    } finally {
      if (previous === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
      else process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    }
  });

  it('keeps the worker configuration failure behaviour after delegation', () => {
    const previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    try {
      expect(() => assertWebhookCredentialConfiguration()).toThrow(
        'CREDENTIAL_ENCRYPTION_KEY must be a 64-character hex string supplying 32 bytes',
      );
      expect(() => encryptWebhookEndpointSecret('secret')).toThrow(
        WebhookCredentialConfigurationError,
      );
      expect(() => workerDecryptWebhookEndpointSecret(PINNED_CIPHERTEXT)).toThrow(
        WorkerCredentialConfigurationError,
      );
    } finally {
      if (previous === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
      else process.env.CREDENTIAL_ENCRYPTION_KEY = previous;
    }
  });
});

type DeliveryStatus = 'PENDING' | 'DELIVERING' | 'DELIVERED' | 'FAILED';

runtimeDescribe('Core webhook endpoints over disposable PostgreSQL', () => {
  let prisma: CorePrismaClient;
  const originalKey = process.env.CREDENTIAL_ENCRYPTION_KEY;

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
      data: { email: `webhook-endpoints-${randomUUID()}@test.local`, name: 'Webhook Owner' },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId: owner.id, slug: `webhook-endpoints-${label}-${randomUUID()}`, name: label },
      });
    });
    return { organization, owner };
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
    claimToken?: string | null;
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
        claimToken: input.claimToken ?? null,
        responseStatus: input.responseStatus ?? null,
        responseBody: input.responseBody ?? null,
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      },
    });
  }

  beforeAll(async () => {
    if (!process.env.CREDENTIAL_ENCRYPTION_KEY) {
      throw new Error('CREDENTIAL_ENCRYPTION_KEY is required for the endpoint acceptance run');
    }
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalKey === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    else process.env.CREDENTIAL_ENCRYPTION_KEY = originalKey;
  });

  beforeEach(async () => {
    await clean();
    await createInstallation();
  });

  afterEach(clean);

  it('returns the plaintext secret once and never lists or re-reads it', async () => {
    const { organization: orgA } = await createOrganization('secret-once-a');
    const { organization: orgB } = await createOrganization('secret-once-b');

    const created = await createWebhookEndpoint(prisma, {
      orgId: orgA.id,
      name: 'Primary webhook',
      url: 'https://a.webhook.example.test/hook',
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['api_triggered'],
    });

    expect(created.secret).toMatch(/^whsec_[A-Za-z0-9_-]{32}$/);
    expect(Object.keys(created).sort()).toEqual([...PUBLIC_ENDPOINT_KEYS, 'secret'].sort());
    expect(created).not.toHaveProperty('secretEncrypted');
    expect(created).toMatchObject({
      id: expect.any(String),
      name: 'Primary webhook',
      url: 'https://a.webhook.example.test/hook',
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['api_triggered'],
      enabled: true,
      secretLastRotatedAt: null,
    });
    expect(created.createdAt).toBeInstanceOf(Date);

    const stored = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.secretEncrypted).not.toContain(created.secret);
    expect(stored.secretEncrypted).not.toBe(created.secret);
    expect(stored.secretEncrypted).not.toEqual(created.secret);
    // AES-256-GCM round-trip with the operator key from CREDENTIAL_ENCRYPTION_KEY.
    expect(decryptWebhookEndpointSecret(stored.secretEncrypted)).toBe(created.secret);
    expect(workerDecryptWebhookEndpointSecret(stored.secretEncrypted)).toBe(created.secret);
    expect(stored.secretLastRotatedAt).toBeNull();

    const listedA = await listWebhookEndpoints(prisma, orgA.id);
    expect(listedA).toHaveLength(1);
    expect(Object.keys(listedA[0]!).sort()).toEqual(PUBLIC_ENDPOINT_KEYS);
    expect(listedA[0]).not.toHaveProperty('secret');
    expect(listedA[0]).not.toHaveProperty('secretEncrypted');
    expect(JSON.stringify(listedA)).not.toContain(created.secret);
    expect(JSON.stringify(listedA)).not.toContain(stored.secretEncrypted);

    const fetched = await getWebhookEndpoint(prisma, orgA.id, created.id);
    expect(fetched).toEqual(listedA[0]);
    expect(fetched).not.toHaveProperty('secret');
    expect(fetched).not.toHaveProperty('secretEncrypted');
    expect(JSON.stringify(fetched)).not.toContain(created.secret);

    const other = await createWebhookEndpoint(prisma, {
      orgId: orgB.id,
      name: 'Other tenant webhook',
      url: 'https://b.webhook.example.test/hook',
      eventTypes: ['run.completed'],
    });
    expect(other.secret).not.toBe(created.secret);

    const listedB = await listWebhookEndpoints(prisma, orgB.id);
    expect(listedB.map((endpoint) => endpoint.id)).toEqual([other.id]);
    expect(await getWebhookEndpoint(prisma, orgA.id, other.id)).toBeNull();
    expect(await getWebhookEndpoint(prisma, orgB.id, created.id)).toBeNull();
  });

  it('rotates the secret and timestamp with a fresh AES-GCM ciphertext', async () => {
    const { organization } = await createOrganization('rotate');
    const created = await createWebhookEndpoint(prisma, {
      orgId: organization.id,
      name: 'Rotating webhook',
      url: 'https://rotate.webhook.example.test/hook',
      eventTypes: ['run.completed'],
    });
    const before = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: created.id } });
    const staleRotatedAt = new Date(Date.now() - 60_000);
    await prisma.webhookEndpoint.update({
      where: { id: created.id },
      data: { secretLastRotatedAt: staleRotatedAt },
    });
    expect((await getWebhookEndpoint(prisma, organization.id, created.id))?.secretLastRotatedAt).toEqual(
      staleRotatedAt,
    );

    const rotated = await rotateWebhookEndpointSecret(prisma, organization.id, created.id);
    expect(rotated.secret).toMatch(/^whsec_[A-Za-z0-9_-]{32}$/);
    expect(rotated.secret).not.toBe(created.secret);
    expect(Object.keys(rotated)).toEqual(['secret']);

    const after = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: created.id } });
    expect(after.secretEncrypted).not.toBe(before.secretEncrypted);
    expect(after.secretEncrypted).not.toContain(created.secret);
    expect(after.secretEncrypted).not.toContain(rotated.secret);
    expect(decryptWebhookEndpointSecret(after.secretEncrypted)).toBe(rotated.secret);
    expect(decryptWebhookEndpointSecret(before.secretEncrypted)).toBe(created.secret);
    expect(after.secretLastRotatedAt).not.toBeNull();
    expect(after.secretLastRotatedAt!.getTime()).toBeGreaterThan(staleRotatedAt.getTime());
    expect(after.secretLastRotatedAt!.getTime()).toBeLessThanOrEqual(Date.now());

    const fetched = await getWebhookEndpoint(prisma, organization.id, created.id);
    expect(fetched?.secretLastRotatedAt?.getTime()).toBe(after.secretLastRotatedAt!.getTime());
    expect(JSON.stringify(await listWebhookEndpoints(prisma, organization.id))).not.toContain(
      rotated.secret,
    );

    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await rotateWebhookEndpointSecret(prisma, organization.id, created.id);
    expect(second.secret).not.toBe(rotated.secret);
    const afterSecond = await prisma.webhookEndpoint.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(afterSecond.secretEncrypted).not.toBe(after.secretEncrypted);
    expect(decryptWebhookEndpointSecret(afterSecond.secretEncrypted)).toBe(second.secret);
    expect(afterSecond.secretLastRotatedAt!.getTime()).toBeGreaterThanOrEqual(
      after.secretLastRotatedAt!.getTime(),
    );
  });

  it('enqueues a webhook.test delivery only for the endpoint organization', async () => {
    const { organization: orgA } = await createOrganization('test-delivery-a');
    const { organization: orgB } = await createOrganization('test-delivery-b');
    const createdA = await createWebhookEndpoint(prisma, {
      orgId: orgA.id,
      name: 'Test delivery endpoint A',
      url: 'https://a-test.webhook.example.test/hook',
      eventTypes: ['run.completed'],
    });
    const createdB = await createWebhookEndpoint(prisma, {
      orgId: orgB.id,
      name: 'Test delivery endpoint B',
      url: 'https://b-test.webhook.example.test/hook',
      eventTypes: ['run.completed'],
    });

    const delivery = await enqueueTestDelivery(prisma, orgA.id, createdA.id);
    expect(delivery).toMatchObject({
      orgId: orgA.id,
      endpointId: createdA.id,
      eventType: 'webhook.test',
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: null,
      claimedAt: null,
      claimToken: null,
      responseStatus: null,
      responseBody: null,
    });
    expect(delivery.eventId).toMatch(/^evt_test_[0-9a-f]{24}$/);
    const payload = delivery.payload as {
      type: string;
      timestamp: string;
      data: { org_id: string; message: string };
    };
    expect(payload).toMatchObject({
      type: 'webhook.test',
      data: { org_id: orgA.id, message: 'Hello, world!' },
    });
    expect(Number.isNaN(Date.parse(payload.timestamp))).toBe(false);

    const stored = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    expect(stored).toMatchObject({
      orgId: orgA.id,
      endpointId: createdA.id,
      eventId: delivery.eventId,
      eventType: 'webhook.test',
      status: 'PENDING',
      attempts: 0,
    });
    expect(stored.payload).toEqual(payload);

    const second = await enqueueTestDelivery(prisma, orgA.id, createdA.id);
    expect(second.eventId).not.toBe(delivery.eventId);
    expect(second.eventType).toBe('webhook.test');

    const history = await listDeliveriesForEndpoint(prisma, orgA.id, createdA.id);
    expect(history.map((row) => row.id).sort()).toEqual([delivery.id, second.id].sort());
    for (const row of history) {
      expect(Object.keys(row).sort()).toEqual(DELIVERY_HISTORY_KEYS);
      expect(row).toMatchObject({ eventType: 'webhook.test', status: 'PENDING', attempts: 0 });
      expect(row).not.toHaveProperty('payload');
      expect(row).not.toHaveProperty('secret');
    }

    expect(await listDeliveriesForEndpoint(prisma, orgB.id, createdA.id)).toEqual([]);
    expect(await listDeliveriesForEndpoint(prisma, orgA.id, createdB.id)).toEqual([]);

    await expect(enqueueTestDelivery(prisma, orgA.id, createdB.id)).rejects.toMatchObject({
      code: 'P2003',
    });
    expect(await prisma.webhookDelivery.count({ where: { endpointId: createdB.id } })).toBe(0);
  });

  it('paginates delivery history inside one endpoint newest-first', async () => {
    const { organization } = await createOrganization('history');
    const created = await createWebhookEndpoint(prisma, {
      orgId: organization.id,
      name: 'History endpoint',
      url: 'https://history.webhook.example.test/hook',
      eventTypes: ['run.completed'],
    });
    const oldest = await createDelivery({
      orgId: organization.id,
      endpointId: created.id,
      eventId: 'evt-history-1',
      status: 'DELIVERED',
      responseStatus: 200,
      responseBody: '',
      createdAt: new Date('2026-12-30T01:00:00.000Z'),
    });
    const middle = await createDelivery({
      orgId: organization.id,
      endpointId: created.id,
      eventId: 'evt-history-2',
      status: 'FAILED',
      attempts: 5,
      responseStatus: 500,
      responseBody: '500 non-2xx response',
      createdAt: new Date('2026-12-30T02:00:00.000Z'),
    });
    const newest = await createDelivery({
      orgId: organization.id,
      endpointId: created.id,
      eventId: 'evt-history-3',
      status: 'PENDING',
      createdAt: new Date('2026-12-30T03:00:00.000Z'),
    });

    const firstPage = await listDeliveriesForEndpoint(prisma, organization.id, created.id, {
      limit: 2,
    });
    expect(firstPage.map((row) => row.id)).toEqual([newest.id, middle.id]);
    expect(firstPage[1]).toMatchObject({
      status: 'FAILED',
      attempts: 5,
      responseStatus: 500,
      responseBody: '500 non-2xx response',
    });

    const secondPage = await listDeliveriesForEndpoint(prisma, organization.id, created.id, {
      limit: 2,
      cursor: middle.id,
    });
    expect(secondPage.map((row) => row.id)).toEqual([oldest.id]);
    expect(secondPage[0]).toMatchObject({
      status: 'DELIVERED',
      responseStatus: 200,
      responseBody: '',
    });
  });

  it('resets only FAILED deliveries for redelivery inside the same tenant', async () => {
    const { organization: orgA } = await createOrganization('redeliver-a');
    const { organization: orgB } = await createOrganization('redeliver-b');
    const createdA = await createWebhookEndpoint(prisma, {
      orgId: orgA.id,
      name: 'Redelivery endpoint A',
      url: 'https://a-redeliver.webhook.example.test/hook',
      eventTypes: ['run.completed'],
    });
    const createdB = await createWebhookEndpoint(prisma, {
      orgId: orgB.id,
      name: 'Redelivery endpoint B',
      url: 'https://b-redeliver.webhook.example.test/hook',
      eventTypes: ['run.completed'],
    });
    const claimedAt = new Date('2026-12-30T03:30:00.000Z');
    const pending = await createDelivery({
      orgId: orgA.id,
      endpointId: createdA.id,
      eventId: 'evt-pending',
      status: 'PENDING',
    });
    const delivering = await createDelivery({
      orgId: orgA.id,
      endpointId: createdA.id,
      eventId: 'evt-delivering',
      status: 'DELIVERING',
      claimedAt,
      claimToken: 'lease-token',
      attempts: 2,
    });
    const delivered = await createDelivery({
      orgId: orgA.id,
      endpointId: createdA.id,
      eventId: 'evt-delivered',
      status: 'DELIVERED',
      attempts: 1,
      responseStatus: 200,
      responseBody: '',
    });
    const failed = await createDelivery({
      orgId: orgA.id,
      endpointId: createdA.id,
      eventId: 'evt-failed',
      status: 'FAILED',
      attempts: 5,
      responseStatus: 500,
      responseBody: '500 non-2xx response',
      nextAttemptAt: new Date('2026-12-30T04:00:00.000Z'),
    });
    const failedOtherTenant = await createDelivery({
      orgId: orgB.id,
      endpointId: createdB.id,
      eventId: 'evt-failed-b',
      status: 'FAILED',
      attempts: 5,
      responseStatus: 503,
      responseBody: '503 unavailable',
    });

    const snapshotPending = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: pending.id },
    });
    const snapshotDelivering = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: delivering.id },
    });
    const snapshotDelivered = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: delivered.id },
    });

    for (const id of [pending.id, delivering.id, delivered.id]) {
      expect(await resetDeliveryForRedelivery(prisma, orgA.id, id)).toBeNull();
    }
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: pending.id } }),
    ).toEqual(snapshotPending);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivering.id } }),
    ).toEqual(snapshotDelivering);
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivered.id } }),
    ).toEqual(snapshotDelivered);

    expect(await getDeliveryForRedelivery(prisma, orgA.id, failed.id)).toEqual({
      id: failed.id,
      eventId: 'evt-failed',
      endpointId: createdA.id,
      status: 'FAILED',
    });
    expect(await getDeliveryForRedelivery(prisma, orgB.id, failed.id)).toBeNull();
    expect(await getDeliveryForRedelivery(prisma, orgA.id, failedOtherTenant.id)).toBeNull();

    expect(await resetDeliveryForRedelivery(prisma, orgB.id, failed.id)).toBeNull();
    expect(await resetDeliveryForRedelivery(prisma, orgA.id, failedOtherTenant.id)).toBeNull();
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failed.id } }),
    ).toMatchObject({ status: 'FAILED', attempts: 5 });
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failedOtherTenant.id } }),
    ).toMatchObject({ status: 'FAILED', attempts: 5, responseStatus: 503 });

    const reset = await resetDeliveryForRedelivery(prisma, orgA.id, failed.id);
    expect(reset).toEqual({ id: failed.id, status: 'PENDING', attempts: 0 });
    expect(
      await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failed.id } }),
    ).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: null,
      claimedAt: null,
      claimToken: null,
      responseStatus: null,
      responseBody: null,
    });
    expect(await getDeliveryForRedelivery(prisma, orgA.id, failed.id)).toMatchObject({
      status: 'PENDING',
    });
    expect(await resetDeliveryForRedelivery(prisma, orgA.id, failed.id)).toBeNull();
  });

  it('rejects cross-tenant update, rotate, and delete without touching the other tenant', async () => {
    const { organization: orgA } = await createOrganization('cross-tenant-a');
    const { organization: orgB } = await createOrganization('cross-tenant-b');
    const endpointA = await createWebhookEndpoint(prisma, {
      orgId: orgA.id,
      name: 'Endpoint A',
      url: 'https://a-cross.webhook.example.test/hook',
      eventTypes: ['run.completed'],
      originFilters: ['api_triggered'],
    });
    const endpointB = await createWebhookEndpoint(prisma, {
      orgId: orgB.id,
      name: 'Endpoint B',
      url: 'https://b-cross.webhook.example.test/hook',
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['scheduled'],
    });
    await prisma.webhookEndpoint.update({
      where: { id: endpointB.id },
      data: { secretLastRotatedAt: new Date('2026-12-29T00:00:00.000Z') },
    });
    const beforeB = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointB.id } });

    await expect(
      updateWebhookEndpoint(prisma, orgA.id, endpointB.id, {
        name: 'hijacked',
        url: 'https://evil.example.test/hook',
        eventTypes: ['run.failed'],
        originFilters: ['link_triggered'],
        enabled: false,
      }),
    ).rejects.toMatchObject({ code: 'P2025' });
    await expect(
      updateWebhookEndpoint(prisma, orgA.id, 'missing-endpoint-id', { name: 'missing' }),
    ).rejects.toMatchObject({ code: 'P2025' });

    await expect(rotateWebhookEndpointSecret(prisma, orgA.id, endpointB.id)).rejects.toMatchObject({
      code: 'P2025',
    });
    await expect(rotateWebhookEndpointSecret(prisma, orgA.id, 'missing-endpoint-id')).rejects.toMatchObject(
      { code: 'P2025' },
    );

    await expect(deleteWebhookEndpoint(prisma, orgA.id, endpointB.id)).rejects.toMatchObject({
      code: 'P2025',
    });
    await expect(deleteWebhookEndpoint(prisma, orgA.id, 'missing-endpoint-id')).rejects.toMatchObject(
      { code: 'P2025' },
    );

    const afterB = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointB.id } });
    expect(afterB).toEqual(beforeB);
    expect(afterB).toMatchObject({
      name: 'Endpoint B',
      url: 'https://b-cross.webhook.example.test/hook',
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['scheduled'],
      enabled: true,
    });

    expect(await getWebhookEndpoint(prisma, orgA.id, endpointB.id)).toBeNull();
    const listedA = await listWebhookEndpoints(prisma, orgA.id);
    expect(listedA).toHaveLength(1);
    expect(listedA[0]).toMatchObject({
      id: endpointA.id,
      name: 'Endpoint A',
      url: 'https://a-cross.webhook.example.test/hook',
      eventTypes: ['run.completed'],
      originFilters: ['api_triggered'],
      enabled: true,
    });
    expect(listedA[0]).not.toHaveProperty('secret');
    expect((await listWebhookEndpoints(prisma, orgB.id)).map((endpoint) => endpoint.id)).toEqual([
      endpointB.id,
    ]);
    expect(await listDeliveriesForEndpoint(prisma, orgA.id, endpointB.id)).toEqual([]);

    const updated = await updateWebhookEndpoint(prisma, orgA.id, endpointA.id, {
      name: 'Endpoint A renamed',
      enabled: false,
    });
    expect(updated).toMatchObject({
      id: endpointA.id,
      name: 'Endpoint A renamed',
      url: 'https://a-cross.webhook.example.test/hook',
      eventTypes: ['run.completed'],
      originFilters: ['api_triggered'],
      enabled: false,
    });
    expect(Object.keys(updated).sort()).toEqual(PUBLIC_ENDPOINT_KEYS);
    expect(await getWebhookEndpoint(prisma, orgA.id, endpointA.id)).toEqual(updated);

    const rotatedA = await rotateWebhookEndpointSecret(prisma, orgA.id, endpointA.id);
    expect(rotatedA.secret).not.toBe(endpointA.secret);
    expect(
      decryptWebhookEndpointSecret(
        (await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointA.id } }))
          .secretEncrypted,
      ),
    ).toBe(rotatedA.secret);

    const testDelivery = await enqueueTestDelivery(prisma, orgA.id, endpointA.id);
    await deleteWebhookEndpoint(prisma, orgA.id, endpointA.id);
    expect(await getWebhookEndpoint(prisma, orgA.id, endpointA.id)).toBeNull();
    expect(
      await prisma.webhookDelivery.findUnique({ where: { id: testDelivery.id } }),
    ).toBeNull();
    expect(await prisma.webhookEndpoint.findUnique({ where: { id: endpointA.id } })).toBeNull();
    expect(await prisma.webhookEndpoint.findUnique({ where: { id: endpointB.id } })).not.toBeNull();
  });
});
