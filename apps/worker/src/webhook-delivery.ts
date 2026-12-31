import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@headways/db';
import { deliverWebhook } from '@headways/webhook-emitter';
import {
  assertWebhookCredentialConfiguration,
  decryptWebhookEndpointSecret,
} from './webhook-credentials.js';

export type WebhookDrainResult = {
  claimed: number;
  delivered: number;
  retried: number;
  failed: number;
};

type DeliveryOutcome = {
  deliveryId: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  status: 'delivered' | 'retried' | 'failed' | 'skipped' | 'lease_lost';
  attempts: number;
  responseStatus?: number | null;
  error?: string;
};

const LEASE_STALE_MS = 5 * 60_000;
const RESPONSE_BODY_MAX = 2048;
const MAX_DELIVERY_ATTEMPTS = 5;
const RETRY_BASE_MS = 30_000;

/** One structured line per delivery outcome; per-delivery ids never become metric labels. */
function logDelivery(outcome: DeliveryOutcome): void {
  console.info(
    JSON.stringify({
      level: 'info',
      msg: 'webhook_delivery',
      delivery_id: outcome.deliveryId,
      endpoint_id: outcome.endpointId,
      event_id: outcome.eventId,
      event_type: outcome.eventType,
      status: outcome.status,
      attempts: outcome.attempts,
      response_status: outcome.responseStatus ?? null,
      error: outcome.error ?? null,
    }),
  );
}

function logLeaseLost(row: {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  attempts: number;
}): void {
  logDelivery({
    deliveryId: row.id,
    endpointId: row.endpointId,
    eventId: row.eventId,
    eventType: row.eventType,
    status: 'lease_lost',
    attempts: row.attempts,
    error: 'claim no longer held',
  });
}

/** Drain due webhook deliveries: stale-lease reclaim → due scan → CAS claim
 *  PENDING→DELIVERING → sign + POST (10s timeout, redirect:error, URL
 *  re-validated per send) → record response, backoff 30s·2^n, FAILED at 5
 *  attempts. The claim rechecks the observed attempt/due state atomically and
 *  takes a fresh opaque lease token; every outcome write is conditioned on
 *  that token, so a claimant whose row was reclaimed cannot overwrite the new
 *  claim, even when both claims carry the same claimedAt. */
export async function drainWebhookOutbox(
  db: PrismaClient,
  now = new Date(),
  fetchImpl?: typeof fetch,
  claimClock: () => Date = () => new Date(),
): Promise<WebhookDrainResult> {
  assertWebhookCredentialConfiguration();
  const result: WebhookDrainResult = { claimed: 0, delivered: 0, retried: 0, failed: 0 };
  await db.webhookDelivery.updateMany({
    where: { status: 'DELIVERING', claimedAt: { lt: new Date(now.getTime() - LEASE_STALE_MS) } },
    data: { status: 'PENDING', claimedAt: null, claimToken: null },
  });
  const rows = await db.webhookDelivery.findMany({
    where: { status: 'PENDING', OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    orderBy: [{ orgId: 'asc' }, { nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
    take: 100,
  });
  for (const row of rows) {
    const claimToken = randomUUID();
    const claimed = await db.webhookDelivery.updateMany({
      where: {
        id: row.id,
        status: 'PENDING',
        claimedAt: null,
        attempts: row.attempts,
        nextAttemptAt: row.nextAttemptAt,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      data: { status: 'DELIVERING', claimedAt: claimClock(), claimToken },
    });
    if (!claimed.count) continue;
    result.claimed += 1;

    const lease = { id: row.id, status: 'DELIVERING' as const, claimToken };

    const endpoint = await db.webhookEndpoint.findFirst({
      where: { id: row.endpointId, orgId: row.orgId },
    });
    if (!endpoint) {
      const released = await db.webhookDelivery.updateMany({
        where: lease,
        data: { status: 'DELIVERED', claimedAt: null, claimToken: null },
      });
      if (!released.count) {
        logLeaseLost(row);
        continue;
      }
      logDelivery({
        deliveryId: row.id,
        endpointId: row.endpointId,
        eventId: row.eventId,
        eventType: row.eventType,
        status: 'skipped',
        attempts: row.attempts,
        error: 'endpoint not found for organization',
      });
      continue;
    }
    if (!endpoint.enabled) {
      const released = await db.webhookDelivery.updateMany({
        where: lease,
        data: { status: 'DELIVERED', claimedAt: null, claimToken: null },
      });
      if (!released.count) {
        logLeaseLost(row);
        continue;
      }
      logDelivery({
        deliveryId: row.id,
        endpointId: row.endpointId,
        eventId: row.eventId,
        eventType: row.eventType,
        status: 'skipped',
        attempts: row.attempts,
      });
      continue;
    }
    const body = JSON.stringify(row.payload);
    let secret: string;
    try {
      secret = decryptWebhookEndpointSecret(endpoint.secretEncrypted);
    } catch {
      console.error(JSON.stringify({ msg: 'credential_decrypt_error', endpointId: endpoint.id }));
      throw new Error('credential unavailable');
    }
    const delivery = await deliverWebhook({
      url: endpoint.url,
      secret,
      eventId: row.eventId,
      body,
      ...(fetchImpl ? { fetchImpl } : {}),
    });
    const responseBody = describeResult(delivery).slice(0, RESPONSE_BODY_MAX);
    if (delivery.ok) {
      const recorded = await db.webhookDelivery.updateMany({
        where: lease,
        data: {
          status: 'DELIVERED',
          claimedAt: null,
          claimToken: null,
          responseStatus: delivery.status,
          responseBody,
        },
      });
      if (!recorded.count) {
        logLeaseLost(row);
        continue;
      }
      result.delivered += 1;
      logDelivery({
        deliveryId: row.id,
        endpointId: row.endpointId,
        eventId: row.eventId,
        eventType: row.eventType,
        status: 'delivered',
        attempts: row.attempts,
        responseStatus: delivery.status,
      });
      continue;
    }
    const attempts = row.attempts + 1;
    const exhausted = attempts >= MAX_DELIVERY_ATTEMPTS;
    const recorded = await db.webhookDelivery.updateMany({
      where: lease,
      data: {
        status: exhausted ? 'FAILED' : 'PENDING',
        claimedAt: null,
        claimToken: null,
        attempts,
        nextAttemptAt: exhausted
          ? null
          : new Date(now.getTime() + RETRY_BASE_MS * 2 ** (attempts - 1)),
        responseStatus: delivery.status ?? null,
        responseBody,
      },
    });
    if (!recorded.count) {
      logLeaseLost(row);
      continue;
    }
    if (exhausted) result.failed += 1;
    else result.retried += 1;
    logDelivery({
      deliveryId: row.id,
      endpointId: row.endpointId,
      eventId: row.eventId,
      eventType: row.eventType,
      status: exhausted ? 'failed' : 'retried',
      attempts,
      responseStatus: delivery.status ?? null,
      error: delivery.error,
    });
  }
  return result;
}

/** Diagnosis-only delivery outcome text; never the payload bytes. */
function describeResult(delivery: Awaited<ReturnType<typeof deliverWebhook>>): string {
  return delivery.ok ? '' : `${delivery.status ? `${delivery.status} ` : ''}${delivery.error}`;
}
