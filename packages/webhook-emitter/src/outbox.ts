import { endpointMatches, mapAuditToEvent } from './catalog.js';

export const MAX_DELIVERY_ATTEMPTS = 5;

/** 30s · 2^(attempts−1): 30s, 60s, 120s, 240s, 480s. */
export function deliveryBackoffMs(attempts: number): number {
  return 30_000 * 2 ** Math.max(0, attempts - 1);
}

export type WebhookAuditContext = {
  orgId: string;
  actorUserId: string | null;
  action: string;
  eventId: string;
  createdAt: Date;
  run: {
    id: string;
    routineId: string | null;
    kind: string;
    eventTriggerId: string | null;
    sourceDocumentId?: string | null;
    apiTrigger: unknown;
    failureReason?: string | null;
  } | null;
};

export type WebhookJsonValue =
  | string
  | number
  | boolean
  | null
  | WebhookJsonValue[]
  | { [key: string]: WebhookJsonValue };

export type WebhookEventPayload = {
  type: string;
  timestamp: string;
  data: { [key: string]: WebhookJsonValue };
};

export type WebhookOutboxEndpoint = {
  id: string;
  eventTypes: string[];
  originFilters: string[];
};

export type WebhookOutboxDelivery = {
  orgId: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  payload: WebhookEventPayload;
};

/** Minimal structural transaction slice; keeps the package free of an `@headways/db` dependency. */
export type WebhookOutboxTx = {
  webhookEndpoint: {
    findMany(args: {
      where: { orgId: string; enabled: true };
      select: { id: true; eventTypes: true; originFilters: true };
    }): PromiseLike<WebhookOutboxEndpoint[]>;
  };
  webhookDelivery: {
    createMany(args: {
      data: WebhookOutboxDelivery[];
      skipDuplicates: true;
    }): PromiseLike<{ count: number }>;
  };
};

/** Build the envelope `data` payload per contracts/webhook-events.md: org_id
 *  always; request_id from the API trigger; error_summary ≤500 chars on
 *  failures. Never transcripts, outputs, or trigger payloads (FR-018). */
export function buildEventData(
  audit: WebhookAuditContext,
  mapped: NonNullable<ReturnType<typeof mapAuditToEvent>>,
): Record<string, unknown> {
  const data: Record<string, unknown> = {
    org_id: audit.orgId,
    origin: mapped.origin,
    status: mapped.status,
  };
  if (audit.run) {
    data.run_id = audit.run.id;
    if (audit.run.routineId) data.routine_id = audit.run.routineId;
    const apiTrigger = audit.run.apiTrigger as { clientRequestId?: string } | null;
    if (apiTrigger?.clientRequestId) data.request_id = apiTrigger.clientRequestId;
  }
  if (mapped.requestId) data.request_id = mapped.requestId;
  if (mapped.status === 'failed' || mapped.status === 'budget_exceeded') {
    const summary = audit.run?.failureReason ?? 'run failed';
    data.error_summary = summary.slice(0, 500);
  }
  return data;
}

/** Fan a run-status audit event out to every subscribed endpoint of the org,
 *  in the SAME transaction as the audit row (and the OTel outbox write), so
 *  the webhook and OTel streams agree by construction (FR-019, SC-012).
 *  Non-run audit actions produce no webhook event. */
export async function writeWebhookOutbox(
  tx: WebhookOutboxTx,
  audit: WebhookAuditContext,
): Promise<void> {
  if (!audit.run) return;
  const mapped = mapAuditToEvent(audit.action, {
    orgId: audit.orgId,
    runId: audit.run.id,
    routineId: audit.run.routineId ?? '',
    kind: audit.run.kind,
    eventTriggerId: audit.run.eventTriggerId,
    sourceDocumentId: audit.run.sourceDocumentId ?? null,
    apiTrigger: (audit.run.apiTrigger as { clientRequestId?: string } | null) ?? null,
  });
  if (!mapped) return;

  const endpoints = await tx.webhookEndpoint.findMany({
    where: { orgId: audit.orgId, enabled: true },
    select: { id: true, eventTypes: true, originFilters: true },
  });
  const targets = endpoints.filter((ep) => endpointMatches(ep, mapped.type, mapped.origin));
  if (targets.length === 0) return;

  const payload = {
    type: mapped.type,
    timestamp: audit.createdAt.toISOString(),
    data: buildEventData(audit, mapped),
  } as unknown as WebhookEventPayload;

  // One row per (event, endpoint): independent retry state per destination.
  // unique(endpointId, eventId) is the CAS/dedup backstop — a replayed audit
  // fan-out must not double-insert.
  await tx.webhookDelivery.createMany({
    data: targets.map((ep) => ({
      orgId: audit.orgId,
      endpointId: ep.id,
      eventId: audit.eventId,
      eventType: mapped.type,
      payload,
    })),
    skipDuplicates: true,
  });
}
