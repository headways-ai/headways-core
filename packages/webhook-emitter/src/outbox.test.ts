import { describe, expect, it } from 'vitest';
import { mapAuditToEvent } from './catalog.js';
import {
  MAX_DELIVERY_ATTEMPTS,
  buildEventData,
  deliveryBackoffMs,
  writeWebhookOutbox,
  type WebhookAuditContext,
  type WebhookOutboxDelivery,
  type WebhookOutboxEndpoint,
  type WebhookOutboxTx,
} from './outbox.js';

const baseRun: NonNullable<WebhookAuditContext['run']> = {
  id: 'run_1',
  routineId: 'routine_1',
  kind: 'api_triggered',
  eventTriggerId: null,
  apiTrigger: { clientRequestId: 'req_1' },
  failureReason: null,
};

const baseAudit: WebhookAuditContext = {
  orgId: 'org_a',
  actorUserId: 'user_1',
  action: 'run.completed',
  eventId: 'evt_1',
  createdAt: new Date('2026-12-29T12:00:00.000Z'),
  run: baseRun,
};

function runAudit(
  auditOverrides: Partial<WebhookAuditContext> = {},
  runOverrides: Partial<NonNullable<WebhookAuditContext['run']>> = {},
): WebhookAuditContext {
  return {
    ...baseAudit,
    ...auditOverrides,
    run: { ...baseRun, ...runOverrides },
  };
}

function mappedFor(audit: WebhookAuditContext): NonNullable<ReturnType<typeof mapAuditToEvent>> {
  const mapped = mapAuditToEvent(audit.action, {
    orgId: audit.orgId,
    runId: audit.run?.id ?? '',
    routineId: audit.run?.routineId ?? '',
    kind: audit.run?.kind ?? '',
    eventTriggerId: audit.run?.eventTriggerId ?? null,
    sourceDocumentId: audit.run?.sourceDocumentId ?? null,
    apiTrigger: (audit.run?.apiTrigger as { clientRequestId?: string } | null) ?? null,
  });
  if (!mapped) throw new Error('expected a catalog event');
  return mapped;
}

type EndpointFixture = WebhookOutboxEndpoint & { orgId: string; enabled: boolean };

function endpoint(id: string, overrides: Partial<EndpointFixture> = {}): EndpointFixture {
  return {
    id,
    orgId: 'org_a',
    enabled: true,
    eventTypes: ['run.completed'],
    originFilters: [],
    ...overrides,
  };
}

function createFakeTx(endpoints: EndpointFixture[]) {
  const findManyCalls: Array<{
    where: { orgId: string; enabled: true };
    select: { id: true; eventTypes: true; originFilters: true };
  }> = [];
  const createManyCalls: Array<{ data: WebhookOutboxDelivery[]; skipDuplicates: true }> = [];
  const deliveries = new Map<string, WebhookOutboxDelivery>();
  const tx: WebhookOutboxTx = {
    webhookEndpoint: {
      findMany: async (args) => {
        findManyCalls.push(args);
        return endpoints
          .filter((ep) => ep.orgId === args.where.orgId && ep.enabled === args.where.enabled)
          .map((ep) => ({ id: ep.id, eventTypes: ep.eventTypes, originFilters: ep.originFilters }));
      },
    },
    webhookDelivery: {
      createMany: async (args) => {
        createManyCalls.push(args);
        let count = 0;
        for (const delivery of args.data) {
          const key = `${delivery.endpointId}\u0000${delivery.eventId}`;
          if (deliveries.has(key)) {
            if (!args.skipDuplicates) throw new Error('duplicate delivery');
            continue;
          }
          deliveries.set(key, delivery);
          count += 1;
        }
        return { count };
      },
    },
  };
  return { tx, findManyCalls, createManyCalls, deliveries };
}

describe('delivery retry policy constants', () => {
  it('caps at five attempts and uses 30s·2^(attempts−1) backoff', () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBe(5);
    expect([1, 2, 3, 4, 5].map(deliveryBackoffMs)).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000,
    ]);
    expect(deliveryBackoffMs(0)).toBe(30_000);
    expect(deliveryBackoffMs(-3)).toBe(30_000);
  });
});

describe('buildEventData', () => {
  it('builds the contract envelope data with org, origin, run context, and request id', () => {
    expect(buildEventData(baseAudit, mappedFor(baseAudit))).toEqual({
      org_id: 'org_a',
      origin: 'api_triggered',
      status: 'completed',
      run_id: 'run_1',
      routine_id: 'routine_1',
      request_id: 'req_1',
    });
  });

  it('prefers the mapped request id and omits absent optional run fields', () => {
    const audit = runAudit({}, { routineId: null, apiTrigger: { clientRequestId: 'trigger_req' } });
    const mapped = { type: 'run.completed', status: 'completed', origin: 'api_triggered' as const };
    expect(buildEventData(audit, mapped)).toEqual({
      org_id: 'org_a',
      origin: 'api_triggered',
      status: 'completed',
      run_id: 'run_1',
      request_id: 'trigger_req',
    });
    expect(buildEventData(audit, { ...mapped, requestId: 'mapped_req' }).request_id).toBe(
      'mapped_req',
    );
  });

  it('truncates failure summaries to 500 chars and defaults a missing reason', () => {
    const long = 'x'.repeat(600);
    const failed = runAudit({ action: 'run.failed' }, { failureReason: long });
    expect(buildEventData(failed, mappedFor(failed)).error_summary).toBe('x'.repeat(500));

    const noReason = runAudit({ action: 'run.failed' }, { failureReason: null });
    expect(buildEventData(noReason, mappedFor(noReason)).error_summary).toBe('run failed');

    const budget = runAudit({ action: 'run.budget_exceeded' }, { failureReason: 'budget spent' });
    expect(buildEventData(budget, mappedFor(budget))).toMatchObject({
      status: 'budget_exceeded',
      error_summary: 'budget spent',
    });
    expect(buildEventData(baseAudit, mappedFor(baseAudit))).not.toHaveProperty('error_summary');
  });

  it('never copies transcripts, trigger payloads, or actor ids into the envelope', () => {
    const audit = runAudit(
      {},
      {
        apiTrigger: {
          clientRequestId: 'req_1',
          transcript: 'secret transcript',
          payload: { prompt: 'secret prompt' },
        },
      },
    );
    const data = buildEventData(audit, mappedFor(audit));
    expect(Object.keys(data).sort()).toEqual([
      'org_id',
      'origin',
      'request_id',
      'routine_id',
      'run_id',
      'status',
    ]);
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain('secret transcript');
    expect(serialized).not.toContain('secret prompt');
    expect(serialized).not.toContain('user_1');
  });
});

describe('writeWebhookOutbox', () => {
  it('ignores audit actions without a run', async () => {
    const { tx, findManyCalls, createManyCalls } = createFakeTx([]);
    await writeWebhookOutbox(tx, {
      ...baseAudit,
      action: 'webhook.endpoint.created',
      run: null,
    });
    expect(findManyCalls).toHaveLength(0);
    expect(createManyCalls).toHaveLength(0);
  });

  it('ignores run actions outside the event catalog', async () => {
    const { tx, findManyCalls, createManyCalls } = createFakeTx([endpoint('ep_1')]);
    await writeWebhookOutbox(tx, runAudit({ action: 'run.queued' }));
    expect(findManyCalls).toHaveLength(0);
    expect(createManyCalls).toHaveLength(0);
  });

  it('fans out to enabled endpoints matching event type and origin, with empty origins as wildcard', async () => {
    const { tx, findManyCalls, createManyCalls, deliveries } = createFakeTx([
      endpoint('ep_any', { eventTypes: ['run.completed'], originFilters: [] }),
      endpoint('ep_api', { eventTypes: ['run.completed'], originFilters: ['api_triggered'] }),
      endpoint('ep_scheduled', { eventTypes: ['run.completed'], originFilters: ['scheduled'] }),
      endpoint('ep_failed', { eventTypes: ['run.failed'], originFilters: [] }),
      endpoint('ep_disabled', { eventTypes: ['run.completed'], enabled: false }),
      endpoint('ep_other_org', { eventTypes: ['run.completed'], orgId: 'org_b' }),
    ]);

    await writeWebhookOutbox(tx, baseAudit);

    expect(findManyCalls).toEqual([
      {
        where: { orgId: 'org_a', enabled: true },
        select: { id: true, eventTypes: true, originFilters: true },
      },
    ]);
    expect(createManyCalls).toHaveLength(1);
    expect(createManyCalls[0]!.skipDuplicates).toBe(true);
    expect(createManyCalls[0]!.data.map((delivery) => delivery.endpointId).sort()).toEqual([
      'ep_any',
      'ep_api',
    ]);
    expect([...deliveries.values()].map((delivery) => delivery.endpointId).sort()).toEqual([
      'ep_any',
      'ep_api',
    ]);
    expect(createManyCalls[0]!.data.find((delivery) => delivery.endpointId === 'ep_api')).toEqual({
      orgId: 'org_a',
      endpointId: 'ep_api',
      eventId: 'evt_1',
      eventType: 'run.completed',
      payload: {
        type: 'run.completed',
        timestamp: '2026-12-29T12:00:00.000Z',
        data: {
          org_id: 'org_a',
          origin: 'api_triggered',
          status: 'completed',
          run_id: 'run_1',
          routine_id: 'routine_1',
          request_id: 'req_1',
        },
      },
    });
  });

  it('derives each origin before applying the endpoint origin filter', async () => {
    const endpoints = [
      endpoint('ep_scheduled', { originFilters: ['scheduled'] }),
      endpoint('ep_source', { originFilters: ['source_triggered'] }),
      endpoint('ep_user', { originFilters: ['user_initiated'] }),
      endpoint('ep_link', { originFilters: ['link_triggered'] }),
      endpoint('ep_api', { originFilters: ['api_triggered'] }),
    ];
    const cases: Array<{
      runOverrides: Partial<NonNullable<WebhookAuditContext['run']>>;
      expected: string;
    }> = [
      {
        runOverrides: { kind: 'event_initiated', eventTriggerId: 'et_1' },
        expected: 'ep_scheduled',
      },
      {
        runOverrides: {
          kind: 'event_initiated',
          eventTriggerId: 'et_1',
          sourceDocumentId: 'src_1',
        },
        expected: 'ep_source',
      },
      {
        runOverrides: { kind: 'event_initiated', eventTriggerId: null },
        expected: 'ep_user',
      },
      { runOverrides: { kind: 'user_initiated' }, expected: 'ep_user' },
      { runOverrides: { kind: 'link_triggered' }, expected: 'ep_link' },
      { runOverrides: { kind: 'api_triggered' }, expected: 'ep_api' },
    ];

    for (const { runOverrides, expected } of cases) {
      const { tx, createManyCalls } = createFakeTx(endpoints);
      await writeWebhookOutbox(tx, runAudit({ eventId: `evt_${expected}` }, runOverrides));
      expect(createManyCalls).toHaveLength(1);
      expect(createManyCalls[0]!.data.map((delivery) => delivery.endpointId)).toEqual([expected]);
    }
  });

  it('writes nothing when no enabled endpoint subscribes', async () => {
    const { tx, createManyCalls } = createFakeTx([
      endpoint('ep_failed', { eventTypes: ['run.failed'] }),
      endpoint('ep_disabled', { enabled: false }),
      endpoint('ep_other_org', { orgId: 'org_b' }),
    ]);
    await writeWebhookOutbox(tx, baseAudit);
    expect(createManyCalls).toHaveLength(0);
  });

  it('replays idempotently through unique(endpointId, eventId) and skipDuplicates', async () => {
    const { tx, createManyCalls, deliveries } = createFakeTx([
      endpoint('ep_1'),
      endpoint('ep_2', { originFilters: ['api_triggered'] }),
    ]);
    const audit = runAudit({ eventId: 'evt_replay' });

    await writeWebhookOutbox(tx, audit);
    await writeWebhookOutbox(tx, audit);

    expect(createManyCalls).toHaveLength(2);
    expect(createManyCalls.every((call) => call.skipDuplicates === true)).toBe(true);
    expect(
      [...deliveries.values()]
        .map((delivery) => `${delivery.endpointId}|${delivery.eventId}`)
        .sort(),
    ).toEqual(['ep_1|evt_replay', 'ep_2|evt_replay']);
  });

  it('scopes endpoint lookup and delivery rows to the audit organization', async () => {
    const { tx, findManyCalls, createManyCalls } = createFakeTx([
      endpoint('ep_a', { orgId: 'org_a' }),
      endpoint('ep_b', { orgId: 'org_b' }),
      endpoint('ep_other_origin', { orgId: 'org_b', originFilters: ['scheduled'] }),
    ]);
    const audit = runAudit({ orgId: 'org_b', eventId: 'evt_other_tenant' });

    await writeWebhookOutbox(tx, audit);

    expect(findManyCalls).toEqual([
      {
        where: { orgId: 'org_b', enabled: true },
        select: { id: true, eventTypes: true, originFilters: true },
      },
    ]);
    expect(createManyCalls[0]!.data.map((delivery) => delivery.endpointId)).toEqual(['ep_b']);
    expect(createManyCalls[0]!.data.every((delivery) => delivery.orgId === 'org_b')).toBe(true);
  });

  it('folds run.budget_exceeded to run.failed with a truncated error_summary', async () => {
    const { tx, createManyCalls } = createFakeTx([
      endpoint('ep_1', { eventTypes: ['run.failed'] }),
    ]);
    const audit = runAudit({ action: 'run.budget_exceeded' }, { failureReason: 'y'.repeat(600) });

    await writeWebhookOutbox(tx, audit);

    const [delivery] = createManyCalls[0]!.data;
    expect(delivery).toMatchObject({
      eventId: 'evt_1',
      eventType: 'run.failed',
      payload: {
        type: 'run.failed',
        data: { origin: 'api_triggered', status: 'budget_exceeded' },
      },
    });
    expect(delivery!.payload.data.error_summary).toHaveLength(500);
  });
});
