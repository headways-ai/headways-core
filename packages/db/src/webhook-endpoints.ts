/**
 * Tenant-scoped webhook endpoint admin primitives: CRUD, AES-GCM secret
 * encrypt/rotate, delivery-history queries, manual redelivery reset, and test
 * delivery enqueue.
 *
 * The plaintext secret exists only in the return value of create and rotate;
 * it is never persisted and never selected back out of the database. Every
 * read and mutation is scoped by `orgId`, including the `update`, `rotate`,
 * and `delete` mutations, which use a compound `{ id, orgId }` filter so one
 * organization can never mutate another organization's endpoint.
 */
import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '../generated/prisma/index.js';
import { encryptWebhookEndpointSecret } from './webhook-credentials.js';

export type WebhookEndpointPublic = {
  id: string;
  name: string;
  url: string;
  eventTypes: string[];
  originFilters: string[];
  enabled: boolean;
  secretLastRotatedAt: Date | null;
  createdAt: Date;
};

const PUBLIC_ENDPOINT_SELECT = {
  id: true,
  name: true,
  url: true,
  eventTypes: true,
  originFilters: true,
  enabled: true,
  secretLastRotatedAt: true,
  createdAt: true,
} as const;

function newSecret(): string {
  return `whsec_${randomBytes(24).toString('base64url')}`;
}

export async function createWebhookEndpoint(
  prisma: PrismaClient,
  input: {
    orgId: string;
    name: string;
    url: string;
    eventTypes: string[];
    originFilters?: string[];
  },
): Promise<WebhookEndpointPublic & { secret: string }> {
  const secret = newSecret();
  const row = await prisma.webhookEndpoint.create({
    data: {
      orgId: input.orgId,
      name: input.name,
      url: input.url,
      secretEncrypted: encryptWebhookEndpointSecret(secret),
      eventTypes: input.eventTypes,
      originFilters: input.originFilters ?? [],
    },
    select: PUBLIC_ENDPOINT_SELECT,
  });
  return { ...row, secret };
}

export async function listWebhookEndpoints(
  prisma: PrismaClient,
  orgId: string,
): Promise<WebhookEndpointPublic[]> {
  return prisma.webhookEndpoint.findMany({
    where: { orgId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: PUBLIC_ENDPOINT_SELECT,
  });
}

export async function getWebhookEndpoint(
  prisma: PrismaClient,
  orgId: string,
  id: string,
): Promise<WebhookEndpointPublic | null> {
  return prisma.webhookEndpoint.findFirst({
    where: { id, orgId },
    select: PUBLIC_ENDPOINT_SELECT,
  });
}

/** Throws Prisma `P2025` when the endpoint does not exist in `orgId`. */
export async function updateWebhookEndpoint(
  prisma: PrismaClient,
  orgId: string,
  id: string,
  patch: {
    name?: string;
    url?: string;
    eventTypes?: string[];
    originFilters?: string[];
    enabled?: boolean;
  },
): Promise<WebhookEndpointPublic> {
  return prisma.webhookEndpoint.update({
    where: { id, orgId },
    data: {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.url !== undefined ? { url: patch.url } : {}),
      ...(patch.eventTypes !== undefined ? { eventTypes: patch.eventTypes } : {}),
      ...(patch.originFilters !== undefined ? { originFilters: patch.originFilters } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    },
    select: PUBLIC_ENDPOINT_SELECT,
  });
}

/**
 * Atomic rotation: the new secret replaces the old immediately and deliveries
 * signed afterwards use only the new secret. Throws Prisma `P2025` when the
 * endpoint does not exist in `orgId`.
 */
export async function rotateWebhookEndpointSecret(
  prisma: PrismaClient,
  orgId: string,
  id: string,
): Promise<{ secret: string }> {
  const secret = newSecret();
  await prisma.webhookEndpoint.update({
    where: { id, orgId },
    data: { secretEncrypted: encryptWebhookEndpointSecret(secret), secretLastRotatedAt: new Date() },
    select: { id: true },
  });
  return { secret };
}

/** Throws Prisma `P2025` when the endpoint does not exist in `orgId`. */
export async function deleteWebhookEndpoint(
  prisma: PrismaClient,
  orgId: string,
  id: string,
): Promise<void> {
  await prisma.webhookEndpoint.delete({ where: { id, orgId }, select: { id: true } });
}

export type WebhookDeliveryHistoryRow = {
  id: string;
  eventId: string;
  eventType: string;
  status: string;
  attempts: number;
  responseStatus: number | null;
  responseBody: string | null;
  createdAt: Date;
};

export async function listDeliveriesForEndpoint(
  prisma: PrismaClient,
  orgId: string,
  endpointId: string,
  opts: { limit?: number; cursor?: string } = {},
): Promise<WebhookDeliveryHistoryRow[]> {
  return prisma.webhookDelivery.findMany({
    where: { orgId, endpointId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: opts.limit ?? 50,
    ...(opts.cursor ? { skip: 1, cursor: { id: opts.cursor } } : {}),
    select: {
      id: true,
      eventId: true,
      eventType: true,
      status: true,
      attempts: true,
      responseStatus: true,
      responseBody: true,
      createdAt: true,
    },
  });
}

/**
 * Manual redelivery: FAILED → PENDING with attempts reset. Returns `null` when
 * the delivery is missing from `orgId` or is not currently FAILED.
 */
export async function resetDeliveryForRedelivery(
  prisma: PrismaClient,
  orgId: string,
  deliveryId: string,
): Promise<{ id: string; status: string; attempts: number } | null> {
  const row = await prisma.webhookDelivery.findFirst({
    where: { id: deliveryId, orgId },
    select: { id: true, status: true },
  });
  if (!row) return null;
  if (row.status !== 'FAILED') return null;
  return prisma.webhookDelivery.update({
    where: { id: row.id, orgId },
    data: {
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: null,
      claimedAt: null,
      claimToken: null,
      responseStatus: null,
      responseBody: null,
    },
    select: { id: true, status: true, attempts: true },
  });
}

/**
 * Enqueue a signed test event for one endpoint. `eventId` is generated (not an
 * audit id) — the only non-audit-sourced event type. The compound foreign key
 * `(endpoint_id, organization_id)` rejects an endpoint from another
 * organization with Prisma `P2003`.
 */
export async function enqueueTestDelivery(prisma: PrismaClient, orgId: string, endpointId: string) {
  const eventType = 'webhook.test';
  return prisma.webhookDelivery.create({
    data: {
      orgId,
      endpointId,
      eventId: `evt_test_${randomBytes(12).toString('hex')}`,
      eventType,
      payload: {
        type: eventType,
        timestamp: new Date().toISOString(),
        data: { org_id: orgId, message: 'Hello, world!' },
      },
    },
  });
}

export async function getDeliveryForRedelivery(
  prisma: PrismaClient,
  orgId: string,
  deliveryId: string,
) {
  return prisma.webhookDelivery.findFirst({
    where: { id: deliveryId, orgId },
    select: { id: true, eventId: true, endpointId: true, status: true },
  });
}
