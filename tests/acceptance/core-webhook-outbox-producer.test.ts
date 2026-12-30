import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../../packages/db/src/index.js';
import {
  writeWebhookOutbox,
  type WebhookAuditContext,
} from '../../packages/webhook-emitter/src/index.js';

const databaseUrl = process.env.CORE_WEBHOOK_OUTBOX_PRODUCER_URL;
const strictDatabaseRun = process.env.CORE_WEBHOOK_OUTBOX_PRODUCER_ACCEPTANCE === '1';

if (strictDatabaseRun && !databaseUrl) {
  throw new Error(
    'CORE_WEBHOOK_OUTBOX_PRODUCER_URL is required when CORE_WEBHOOK_OUTBOX_PRODUCER_ACCEPTANCE=1',
  );
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_webhook_outbox_producer')
  ) {
    throw new Error(
      'CORE_WEBHOOK_OUTBOX_PRODUCER_URL must name an isolated loopback headways_core_webhook_outbox_producer database',
    );
  }
  return value;
}

const runtimeDescribe = databaseUrl ? describe : describe.skip;
const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;

type EndpointOverrides = {
  name?: string;
  url?: string;
  enabled?: boolean;
  eventTypes?: string[];
  originFilters?: string[];
};

type StoredEnvelope = {
  type: string;
  timestamp: string;
  data: Record<string, unknown>;
};

function envelopeOf(row: { payload: unknown }): StoredEnvelope {
  return row.payload as StoredEnvelope;
}

function buildAudit(
  orgId: string,
  options: {
    action?: string;
    eventId?: string;
    createdAt?: Date;
    run?: Partial<NonNullable<WebhookAuditContext['run']>> | null;
  } = {},
): WebhookAuditContext {
  let run: WebhookAuditContext['run'];
  if (options.run === null) {
    run = null;
  } else {
    run = {
      id: `run-${randomUUID()}`,
      routineId: 'routine-1',
      kind: 'api_triggered',
      eventTriggerId: null,
      apiTrigger: { clientRequestId: 'req-1' },
      failureReason: null,
      ...options.run,
    };
  }
  return {
    orgId,
    actorUserId: 'user-producer',
    action: options.action ?? 'run.completed',
    eventId: options.eventId ?? `evt-${randomUUID()}`,
    createdAt: options.createdAt ?? new Date('2026-12-29T12:00:00.000Z'),
    run,
  };
}

runtimeDescribe('Core webhook outbox producer over disposable PostgreSQL', () => {
  let prisma: PrismaClient;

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
      data: { email: `producer-${randomUUID()}@test.local`, name: 'Producer Owner' },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId: owner.id, slug: `producer-${label}-${randomUUID()}`, name: label },
      });
    });
    return { organization, owner };
  }

  async function createEndpoint(orgId: string, overrides: EndpointOverrides = {}) {
    return prisma.webhookEndpoint.create({
      data: {
        orgId,
        name: overrides.name ?? `endpoint-${randomUUID()}`,
        url: overrides.url ?? `https://${randomUUID()}.webhook.example.test/hook`,
        secretEncrypted: 'synthetic-encrypted-secret',
        eventTypes: overrides.eventTypes ?? ['run.completed'],
        ...(overrides.originFilters ? { originFilters: overrides.originFilters } : {}),
        ...(overrides.enabled === undefined ? {} : { enabled: overrides.enabled }),
      },
    });
  }

  async function writeOutbox(audit: WebhookAuditContext) {
    await prisma.$transaction(async (tx) => {
      await writeWebhookOutbox(tx, audit);
    });
  }

  function deliveryRows(eventId: string) {
    return prisma.webhookDelivery.findMany({
      where: { eventId },
      orderBy: { endpointId: 'asc' },
    });
  }

  async function targetedEndpoints(eventId: string) {
    const rows = await deliveryRows(eventId);
    return rows.map((row) => row.endpointId).sort();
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

  it('fans out run events by event type and origin filter', async () => {
    const { organization } = await createOrganization('fanout');
    const anyCompleted = await createEndpoint(organization.id, {
      name: 'any-completed',
      eventTypes: ['run.completed'],
      originFilters: [],
    });
    const apiCompleted = await createEndpoint(organization.id, {
      name: 'api-completed',
      eventTypes: ['run.completed'],
      originFilters: ['api_triggered'],
    });
    const scheduledCompleted = await createEndpoint(organization.id, {
      name: 'scheduled-completed',
      eventTypes: ['run.completed'],
      originFilters: ['scheduled'],
    });
    const anyFailed = await createEndpoint(organization.id, {
      name: 'any-failed',
      eventTypes: ['run.failed'],
      originFilters: [],
    });
    const scheduledBoth = await createEndpoint(organization.id, {
      name: 'scheduled-both',
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['scheduled'],
    });

    const apiAudit = buildAudit(organization.id, {
      action: 'run.completed',
      eventId: 'evt-fanout-api',
      run: { kind: 'api_triggered' },
    });
    await writeOutbox(apiAudit);

    expect(await targetedEndpoints('evt-fanout-api')).toEqual(
      [anyCompleted.id, apiCompleted.id].sort(),
    );
    const apiRows = await deliveryRows('evt-fanout-api');
    expect(apiRows).toHaveLength(2);
    for (const row of apiRows) {
      expect(row).toMatchObject({
        orgId: organization.id,
        eventId: 'evt-fanout-api',
        eventType: 'run.completed',
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: null,
      });
      expect(envelopeOf(row)).toEqual({
        type: 'run.completed',
        timestamp: '2026-12-29T12:00:00.000Z',
        data: {
          org_id: organization.id,
          origin: 'api_triggered',
          status: 'completed',
          run_id: apiAudit.run!.id,
          routine_id: 'routine-1',
          request_id: 'req-1',
        },
      });
    }

    const scheduledAudit = buildAudit(organization.id, {
      action: 'run.completed',
      eventId: 'evt-fanout-scheduled',
      run: { kind: 'event_initiated', eventTriggerId: 'et-1' },
    });
    await writeOutbox(scheduledAudit);
    expect(await targetedEndpoints('evt-fanout-scheduled')).toEqual(
      [anyCompleted.id, scheduledCompleted.id, scheduledBoth.id].sort(),
    );
    expect(envelopeOf((await deliveryRows('evt-fanout-scheduled'))[0]!).data).toMatchObject({
      origin: 'scheduled',
      status: 'completed',
    });

    const failedAudit = buildAudit(organization.id, {
      action: 'run.failed',
      eventId: 'evt-fanout-failed',
      run: { kind: 'user_initiated', failureReason: 'f'.repeat(520) },
    });
    await writeOutbox(failedAudit);
    expect(await targetedEndpoints('evt-fanout-failed')).toEqual([anyFailed.id].sort());
    const failedData = envelopeOf((await deliveryRows('evt-fanout-failed'))[0]!).data;
    expect(failedData).toMatchObject({
      origin: 'user_initiated',
      status: 'failed',
      error_summary: 'f'.repeat(500),
    });
    expect(failedData.error_summary).toHaveLength(500);

    const scheduledFailedAudit = buildAudit(organization.id, {
      action: 'run.failed',
      eventId: 'evt-fanout-scheduled-failed',
      run: {
        kind: 'event_initiated',
        eventTriggerId: 'et-2',
        failureReason: 'scheduled failure',
      },
    });
    await writeOutbox(scheduledFailedAudit);
    expect(await targetedEndpoints('evt-fanout-scheduled-failed')).toEqual(
      [anyFailed.id, scheduledBoth.id].sort(),
    );

    const budgetAudit = buildAudit(organization.id, {
      action: 'run.budget_exceeded',
      eventId: 'evt-fanout-budget',
      run: { kind: 'link_triggered', failureReason: 'budget exhausted' },
    });
    await writeOutbox(budgetAudit);
    expect(await targetedEndpoints('evt-fanout-budget')).toEqual([anyFailed.id].sort());
    const budgetRows = await deliveryRows('evt-fanout-budget');
    expect(budgetRows).toHaveLength(1);
    expect(budgetRows[0]).toMatchObject({ eventType: 'run.failed' });
    expect(envelopeOf(budgetRows[0]!)).toMatchObject({
      type: 'run.failed',
      data: {
        origin: 'link_triggered',
        status: 'budget_exceeded',
        error_summary: 'budget exhausted',
      },
    });

    expect(await prisma.webhookDelivery.count({ where: { orgId: organization.id } })).toBe(9);
  });

  it('skips disabled endpoints without queueing a delivery', async () => {
    const { organization } = await createOrganization('disabled');
    const enabled = await createEndpoint(organization.id, { name: 'enabled-completed' });
    const disabled = await createEndpoint(organization.id, {
      name: 'disabled-completed',
      enabled: false,
    });

    await writeOutbox(buildAudit(organization.id, { eventId: 'evt-disabled' }));

    expect(await targetedEndpoints('evt-disabled')).toEqual([enabled.id]);
    expect(await prisma.webhookDelivery.count({ where: { endpointId: disabled.id } })).toBe(0);

    await prisma.webhookEndpoint.update({
      where: { id: disabled.id },
      data: { enabled: true },
    });
    await writeOutbox(buildAudit(organization.id, { eventId: 'evt-after-reenable' }));

    expect(await targetedEndpoints('evt-after-reenable')).toEqual([disabled.id, enabled.id].sort());
    expect(await prisma.webhookDelivery.count({ where: { endpointId: disabled.id } })).toBe(1);
    expect(await prisma.webhookDelivery.count({ where: { eventId: 'evt-disabled' } })).toBe(1);
  });

  it('dedupes replay through unique(endpointId, eventId) without double-inserting', async () => {
    const { organization } = await createOrganization('dedupe');
    const wildcard = await createEndpoint(organization.id, {
      name: 'replay-wildcard',
      eventTypes: ['run.completed'],
      originFilters: [],
    });
    const apiOnly = await createEndpoint(organization.id, {
      name: 'replay-api',
      eventTypes: ['run.completed'],
      originFilters: ['api_triggered'],
    });
    const audit = buildAudit(organization.id, { eventId: 'evt-replay' });

    await writeOutbox(audit);
    const firstRows = await deliveryRows('evt-replay');
    expect(firstRows.map((row) => row.endpointId).sort()).toEqual([wildcard.id, apiOnly.id].sort());
    const firstIds = firstRows.map((row) => row.id).sort();

    await writeOutbox(audit);
    const replayRows = await deliveryRows('evt-replay');
    expect(replayRows.map((row) => row.endpointId).sort()).toEqual(
      [wildcard.id, apiOnly.id].sort(),
    );
    expect(replayRows.map((row) => row.id).sort()).toEqual(firstIds);
    expect(await prisma.webhookDelivery.count({ where: { orgId: organization.id } })).toBe(2);

    const indexes = await prisma.$queryRawUnsafe<Array<{ indexname: string }>>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'webhook_deliveries'",
    );
    expect(indexes.map((index) => index.indexname)).toContain(
      'webhook_deliveries_endpoint_id_event_id_key',
    );
    await expect(
      prisma.webhookDelivery.create({
        data: {
          orgId: organization.id,
          endpointId: wildcard.id,
          eventId: 'evt-replay',
          eventType: 'run.completed',
          payload: {
            type: 'run.completed',
            timestamp: audit.createdAt.toISOString(),
            data: { org_id: organization.id },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    await writeOutbox(buildAudit(organization.id, { eventId: 'evt-replay-next' }));
    expect(await prisma.webhookDelivery.count({ where: { orgId: organization.id } })).toBe(4);
  });

  it('rolls back outbox rows with the caller transaction', async () => {
    const { organization } = await createOrganization('rollback');
    const endpoint = await createEndpoint(organization.id, { name: 'rollback-target' });
    const markerName = `rollback-marker-${randomUUID()}`;
    const audit = buildAudit(organization.id, { eventId: 'evt-rollback' });
    let inTransactionCount = -1;

    await expect(
      prisma.$transaction(async (tx) => {
        await tx.webhookEndpoint.create({
          data: {
            orgId: organization.id,
            name: markerName,
            url: 'https://rollback-marker.webhook.example.test/hook',
            secretEncrypted: 'synthetic-encrypted-secret',
            eventTypes: ['run.completed'],
            originFilters: [],
          },
        });
        await writeWebhookOutbox(tx, audit);
        inTransactionCount = await tx.webhookDelivery.count({
          where: { eventId: audit.eventId },
        });
        throw new Error('simulated caller rollback');
      }),
    ).rejects.toThrow('simulated caller rollback');

    expect(inTransactionCount).toBe(2);
    expect(await prisma.webhookDelivery.count({ where: { eventId: 'evt-rollback' } })).toBe(0);
    expect(await prisma.webhookEndpoint.count({ where: { name: markerName } })).toBe(0);
    expect(await prisma.webhookEndpoint.count({ where: { id: endpoint.id } })).toBe(1);

    await writeOutbox(audit);
    expect(await targetedEndpoints('evt-rollback')).toEqual([endpoint.id]);
  });

  it('isolates tenant fan-out and delivery rows', async () => {
    const { organization: orgA } = await createOrganization('tenant-a');
    const { organization: orgB } = await createOrganization('tenant-b');
    const endpointA = await createEndpoint(orgA.id, {
      name: 'tenant-a-completed',
      eventTypes: ['run.completed'],
      originFilters: [],
    });
    const endpointB = await createEndpoint(orgB.id, {
      name: 'tenant-b-completed',
      eventTypes: ['run.completed'],
      originFilters: [],
    });
    const endpointBOnlyScheduled = await createEndpoint(orgB.id, {
      name: 'tenant-b-scheduled',
      eventTypes: ['run.completed'],
      originFilters: ['scheduled'],
    });

    await writeOutbox(buildAudit(orgA.id, { eventId: 'evt-tenant-a' }));
    expect(await targetedEndpoints('evt-tenant-a')).toEqual([endpointA.id]);
    const rowsA = await deliveryRows('evt-tenant-a');
    expect(rowsA.every((row) => row.orgId === orgA.id)).toBe(true);
    expect(await prisma.webhookDelivery.count({ where: { orgId: orgB.id } })).toBe(0);

    await writeOutbox(
      buildAudit(orgB.id, {
        eventId: 'evt-tenant-b',
        run: { kind: 'event_initiated', eventTriggerId: 'et-b' },
      }),
    );
    expect(await targetedEndpoints('evt-tenant-b')).toEqual(
      [endpointB.id, endpointBOnlyScheduled.id].sort(),
    );
    const rowsB = await deliveryRows('evt-tenant-b');
    expect(rowsB.every((row) => row.orgId === orgB.id)).toBe(true);
    expect(await prisma.webhookDelivery.count({ where: { orgId: orgA.id } })).toBe(1);

    const endpointsByOrg = new Map([
      [endpointA.id, orgA.id],
      [endpointB.id, orgB.id],
      [endpointBOnlyScheduled.id, orgB.id],
    ]);
    const allRows = await prisma.webhookDelivery.findMany({
      select: { orgId: true, endpointId: true },
    });
    for (const row of allRows) expect(row.orgId).toBe(endpointsByOrg.get(row.endpointId));

    await expect(
      prisma.webhookDelivery.create({
        data: {
          orgId: orgA.id,
          endpointId: endpointB.id,
          eventId: 'evt-cross-tenant',
          eventType: 'run.completed',
          payload: {
            type: 'run.completed',
            timestamp: '2026-12-29T12:00:00.000Z',
            data: { org_id: orgA.id },
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('writes nothing for non-run or unmapped audit actions', async () => {
    const { organization } = await createOrganization('no-event');
    await createEndpoint(organization.id, { name: 'no-event-endpoint' });

    await writeOutbox(
      buildAudit(organization.id, { action: 'webhook.endpoint.created', run: null }),
    );
    await writeOutbox(buildAudit(organization.id, { action: 'run.queued' }));

    expect(await prisma.webhookDelivery.count()).toBe(0);
  });
});
