/**
 * Tenant-scoped webhook endpoint admin routes for Core.
 *
 * Mounted at `/v1/workspace/webhooks` only when `webhookAdmin` is enabled.
 * Every route requires a stock Web session for a non-deleted user who holds a
 * non-deleted owner/admin membership in the session's active organization.
 * Every endpoint lookup, mutation, and delivery query is scoped by that
 * organization, so another organization's ids surface as `404`.
 *
 * Secrets are returned exactly once on create and rotate-secret. List, get,
 * patch, test, delivery history, and redelivery responses select only public
 * columns and never return the secret or its ciphertext.
 */
import {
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
} from '@headways/db';
import type { PrismaClient } from '@headways/db';
import { assertSafeUrl } from '@headways/url-guard';
import { WEBHOOK_EVENT_TYPES } from '@headways/webhook-emitter';
import { Hono, type Context } from 'hono';
import {
  createCapabilityGate,
  createCapabilityGateMiddleware,
  type CapabilityGateConfig,
} from '../capability-gate.js';
import {
  ORG_ADMIN_ACTOR_KEY,
  type OrgAdminActor,
  type OrgAdminGuard,
} from '../middleware/org-admin.js';

export const WEBHOOK_ADMIN_BASE_PATH = '/v1/workspace/webhooks' as const;
export const WEBHOOK_ADMIN_CAPABILITY = 'webhooks.admin' as const;
export const WEBHOOK_ENDPOINT_NAME_MAX_LENGTH = 80;
export const WEBHOOK_DELIVERY_DEFAULT_LIMIT = 50;
export const WEBHOOK_DELIVERY_MAX_LIMIT = 100;

const ALLOWED_ORIGIN_FILTERS = [
  'api_triggered',
  'scheduled',
  'source_triggered',
  'user_initiated',
  'link_triggered',
] as const;

type ErrorStatus = 400 | 403 | 404 | 409 | 500 | 503;

export type WebhookAdminRoutesOptions = {
  prisma: PrismaClient;
  orgAdmin: OrgAdminGuard;
  capabilityGate?: CapabilityGateConfig;
};

type EndpointFields = {
  name?: string;
  url?: string;
  eventTypes?: string[];
  originFilters?: string[];
  enabled?: boolean;
};

type Parsed<T> = { ok: true; value: T } | { ok: false };

function errorJson(c: Context, status: ErrorStatus, code: string, message: string) {
  return c.json({ error: { code, message } }, status);
}

function actorOf(c: Context): OrgAdminActor {
  return c.get(ORG_ADMIN_ACTOR_KEY) as OrgAdminActor;
}

function notFoundEndpoint(c: Context) {
  return errorJson(c, 404, 'NOT_FOUND', 'webhook endpoint not found');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function readJsonBody(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await c.req.json();
    return asRecord(parsed);
  } catch {
    return null;
  }
}

function parseName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length < 1 || name.length > WEBHOOK_ENDPOINT_NAME_MAX_LENGTH) return null;
  return name;
}

function parseEventTypes(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const eventTypes: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !WEBHOOK_EVENT_TYPES.includes(entry)) return null;
    eventTypes.push(entry);
  }
  return eventTypes;
}

function parseOriginFilters(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const originFilters: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !(ALLOWED_ORIGIN_FILTERS as readonly string[]).includes(entry)) {
      return null;
    }
    originFilters.push(entry);
  }
  return originFilters;
}

function parseUrlField(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  return url.length > 0 ? url : null;
}

function parseCreatePayload(body: Record<string, unknown>): Parsed<{
  name: string;
  url: string;
  eventTypes: string[];
  originFilters: string[];
}> {
  const name = parseName(body.name);
  if (name === null) return { ok: false };
  const url = parseUrlField(body.url);
  if (url === null) return { ok: false };
  const eventTypes = parseEventTypes(body.eventTypes);
  if (eventTypes === null) return { ok: false };
  const originFilters =
    body.originFilters === undefined ? [] : parseOriginFilters(body.originFilters);
  if (originFilters === null) return { ok: false };
  return { ok: true, value: { name, url, eventTypes, originFilters } };
}

function parsePatchPayload(body: Record<string, unknown>): Parsed<EndpointFields> {
  const patch: EndpointFields = {};
  if (Object.hasOwn(body, 'name')) {
    const name = parseName(body.name);
    if (name === null) return { ok: false };
    patch.name = name;
  }
  if (Object.hasOwn(body, 'url')) {
    const url = parseUrlField(body.url);
    if (url === null) return { ok: false };
    patch.url = url;
  }
  if (Object.hasOwn(body, 'eventTypes')) {
    const eventTypes = parseEventTypes(body.eventTypes);
    if (eventTypes === null) return { ok: false };
    patch.eventTypes = eventTypes;
  }
  if (Object.hasOwn(body, 'originFilters')) {
    const originFilters = parseOriginFilters(body.originFilters);
    if (originFilters === null) return { ok: false };
    patch.originFilters = originFilters;
  }
  if (Object.hasOwn(body, 'enabled')) {
    if (typeof body.enabled !== 'boolean') return { ok: false };
    patch.enabled = body.enabled;
  }
  return { ok: true, value: patch };
}

function parseDeliveryLimit(raw: string | undefined): number | null {
  if (raw === undefined || raw === '') return WEBHOOK_DELIVERY_DEFAULT_LIMIT;
  if (!/^\d+$/.test(raw)) return null;
  const limit = Number.parseInt(raw, 10);
  if (limit < 1 || limit > WEBHOOK_DELIVERY_MAX_LIMIT) return null;
  return limit;
}

/** SSRF-validated strict public HTTPS; no localhost exception on webhook paths. */
async function isSafeWebhookUrl(url: string): Promise<boolean> {
  try {
    await assertSafeUrl(url, { schemeLabel: 'webhook endpoint' });
    return true;
  } catch {
    return false;
  }
}

function prismaErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function createWebhookAdminRoutes(options: WebhookAdminRoutesOptions): Hono {
  const routes = new Hono();
  const gate = createCapabilityGate(options.capabilityGate);

  routes.use('*', options.orgAdmin);
  routes.use(
    '*',
    createCapabilityGateMiddleware({
      gate,
      capability: WEBHOOK_ADMIN_CAPABILITY,
      resolveOrgId: (c) => {
        const actor = c.get(ORG_ADMIN_ACTOR_KEY) as OrgAdminActor | undefined;
        return actor?.orgId;
      },
    }),
  );

  routes.onError((error, c) => {
    const code = prismaErrorCode(error);
    if (code === 'P2025' || code === 'P2003') {
      return errorJson(c, 404, 'NOT_FOUND', 'webhook resource not found');
    }
    if (code === 'P2002') {
      return errorJson(
        c,
        409,
        'WEBHOOK_ENDPOINT_NAME_CONFLICT',
        'webhook endpoint name already exists',
      );
    }
    if (code === 'P2024' || (code !== undefined && code.startsWith('P1'))) {
      return errorJson(c, 503, 'WEBHOOK_ADMIN_UNAVAILABLE', 'webhook admin storage unavailable');
    }
    return errorJson(c, 500, 'INTERNAL_ERROR', 'webhook admin request failed');
  });

  routes.get('/', async (c) => {
    const { orgId } = actorOf(c);
    const endpoints = await listWebhookEndpoints(options.prisma, orgId);
    return c.json({ endpoints });
  });

  routes.post('/', async (c) => {
    const { orgId } = actorOf(c);
    const body = await readJsonBody(c);
    if (!body) return errorJson(c, 400, 'VALIDATION_FAILED', 'invalid webhook endpoint payload');
    const parsed = parseCreatePayload(body);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_FAILED', 'invalid webhook endpoint payload');
    }
    if (!(await isSafeWebhookUrl(parsed.value.url))) {
      return errorJson(
        c,
        400,
        'VALIDATION_FAILED',
        'webhook endpoint URL must be public HTTPS',
      );
    }
    const endpoint = await createWebhookEndpoint(options.prisma, {
      orgId,
      name: parsed.value.name,
      url: parsed.value.url,
      eventTypes: parsed.value.eventTypes,
      originFilters: parsed.value.originFilters,
    });
    return c.json(endpoint, 201);
  });

  routes.get('/:id', async (c) => {
    const { orgId } = actorOf(c);
    const endpoint = await getWebhookEndpoint(options.prisma, orgId, c.req.param('id'));
    if (!endpoint) return notFoundEndpoint(c);
    return c.json(endpoint);
  });

  routes.patch('/:id', async (c) => {
    const { orgId } = actorOf(c);
    const id = c.req.param('id');
    const existing = await getWebhookEndpoint(options.prisma, orgId, id);
    if (!existing) return notFoundEndpoint(c);

    const body = await readJsonBody(c);
    if (!body) return errorJson(c, 400, 'VALIDATION_FAILED', 'invalid webhook endpoint patch');
    const parsed = parsePatchPayload(body);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_FAILED', 'invalid webhook endpoint patch');
    }
    if (parsed.value.url !== undefined && !(await isSafeWebhookUrl(parsed.value.url))) {
      return errorJson(
        c,
        400,
        'VALIDATION_FAILED',
        'webhook endpoint URL must be public HTTPS',
      );
    }
    if (Object.keys(parsed.value).length === 0) return c.json(existing);
    const endpoint = await updateWebhookEndpoint(options.prisma, orgId, id, parsed.value);
    return c.json(endpoint);
  });

  routes.delete('/:id', async (c) => {
    const { orgId } = actorOf(c);
    await deleteWebhookEndpoint(options.prisma, orgId, c.req.param('id'));
    return c.body(null, 204);
  });

  routes.post('/:id/rotate-secret', async (c) => {
    const { orgId } = actorOf(c);
    const { secret } = await rotateWebhookEndpointSecret(
      options.prisma,
      orgId,
      c.req.param('id'),
    );
    return c.json({ secret });
  });

  routes.post('/:id/test', async (c) => {
    const { orgId } = actorOf(c);
    const id = c.req.param('id');
    const existing = await getWebhookEndpoint(options.prisma, orgId, id);
    if (!existing) return notFoundEndpoint(c);
    const delivery = await enqueueTestDelivery(options.prisma, orgId, id);
    return c.json({ deliveryId: delivery.id }, 202);
  });

  routes.get('/:id/deliveries', async (c) => {
    const { orgId } = actorOf(c);
    const id = c.req.param('id');
    const existing = await getWebhookEndpoint(options.prisma, orgId, id);
    if (!existing) return notFoundEndpoint(c);

    const limit = parseDeliveryLimit(c.req.query('limit'));
    if (limit === null) {
      return errorJson(c, 400, 'VALIDATION_FAILED', 'invalid delivery pagination query');
    }
    const cursor = c.req.query('cursor')?.trim() || undefined;
    const deliveries = await listDeliveriesForEndpoint(options.prisma, orgId, id, {
      limit,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const nextCursor = deliveries.length === limit ? (deliveries.at(-1)?.id ?? null) : null;
    return c.json({ deliveries, nextCursor });
  });

  routes.post('/:id/deliveries/:deliveryId/redeliver', async (c) => {
    const { orgId } = actorOf(c);
    const id = c.req.param('id');
    const deliveryId = c.req.param('deliveryId');
    const existing = await getWebhookEndpoint(options.prisma, orgId, id);
    if (!existing) return notFoundEndpoint(c);

    const delivery = await getDeliveryForRedelivery(options.prisma, orgId, deliveryId);
    if (!delivery || delivery.endpointId !== id) {
      return errorJson(c, 404, 'NOT_FOUND', 'webhook delivery not found');
    }
    if (delivery.status !== 'FAILED') {
      return errorJson(c, 409, 'NOT_REDELIVERABLE', 'only FAILED deliveries can be redelivered');
    }
    const reset = await resetDeliveryForRedelivery(options.prisma, orgId, deliveryId);
    if (!reset) {
      return errorJson(c, 409, 'NOT_REDELIVERABLE', 'only FAILED deliveries can be redelivered');
    }
    return c.json(reset);
  });

  return routes;
}
