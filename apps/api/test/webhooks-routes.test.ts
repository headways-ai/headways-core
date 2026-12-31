import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@headways/db';

const db = vi.hoisted(() => ({
  createWebhookEndpoint: vi.fn(),
  listWebhookEndpoints: vi.fn(),
  getWebhookEndpoint: vi.fn(),
  updateWebhookEndpoint: vi.fn(),
  rotateWebhookEndpointSecret: vi.fn(),
  deleteWebhookEndpoint: vi.fn(),
  listDeliveriesForEndpoint: vi.fn(),
  resetDeliveryForRedelivery: vi.fn(),
  enqueueTestDelivery: vi.fn(),
  getDeliveryForRedelivery: vi.fn(),
}));
const auth = vi.hoisted(() => ({ createLocalAuth: vi.fn() }));

vi.mock('@headways/db', () => db);
vi.mock('@headways/auth/local-auth', () => auth);

import { createCoreApiApp } from '../src/app.js';
import { createOrgAdminGuard, ORG_ADMIN_ACTOR_KEY, type OrgAdminActor } from '../src/middleware/org-admin.js';
import { createWebhookAdminRoutes, WEBHOOK_ADMIN_BASE_PATH } from '../src/webhooks/routes.js';

const SAFE_URL = 'https://93.184.216.34/hook';

function makePrisma(
  overrides: {
    user?: unknown;
    organization?: unknown;
    orgMember?: unknown;
  } = {},
): PrismaClient {
  return {
    user: {
      findUnique: vi.fn(async () => ({ deletedAt: null, isServiceAccount: false })),
      ...(overrides.user as object | undefined),
    },
    organization: {
      findFirst: vi.fn(async () => ({ id: 'org-1' })),
      ...(overrides.organization as object | undefined),
    },
    orgMember: {
      findFirst: vi.fn(async () => ({ role: 'owner' })),
      ...(overrides.orgMember as object | undefined),
    },
  } as unknown as PrismaClient;
}

const publicEndpoint = {
  id: 'ep-1',
  name: 'Operations endpoint',
  url: SAFE_URL,
  eventTypes: ['run.completed'],
  originFilters: ['api_triggered'],
  enabled: true,
  secretLastRotatedAt: null,
  createdAt: '2026-12-30T00:00:00.000Z',
};

function nonAllRoutes(app: Hono): string[] {
  return app.routes
    .filter((route) => route.method !== 'ALL')
    .map((route) => `${route.method} ${route.path}`)
    .sort();
}

async function request(
  app: Hono,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers = new Headers(options.headers);
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const response = await app.request(path, {
    method: options.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    body,
  });
  const text = await response.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: response.status, text, json };
}

function prismaError(code: string): Error & { code: string } {
  return Object.assign(new Error(`synthetic prisma ${code}`), { code });
}

const OWNER: OrgAdminActor = { userId: 'user-owner', orgId: 'org-1', role: 'owner' };

function mountRoutes(
  options: {
    actor?: OrgAdminActor;
    prisma?: PrismaClient;
    capabilityGate?: { enabled: false } | {
      enabled: true;
      endpointUrl: string;
      bearerToken?: string;
      timeoutMs?: number;
      fetchImpl?: typeof fetch;
    };
  } = {},
): Hono {
  const actor = options.actor ?? OWNER;
  const app = new Hono({ strict: false });
  app.route(
    WEBHOOK_ADMIN_BASE_PATH,
    createWebhookAdminRoutes({
      prisma: options.prisma ?? makePrisma(),
      orgAdmin: async (c, next) => {
        c.set(ORG_ADMIN_ACTOR_KEY, actor);
        await next();
      },
      ...(options.capabilityGate ? { capabilityGate: options.capabilityGate } : {}),
    }),
  );
  return app;
}

const envKeys = [
  'WEBHOOK_ADMIN_API_ENABLED',
  'CAPABILITY_GATE_ENABLED',
  'CAPABILITY_GATE_URL',
  'CAPABILITY_GATE_BEARER_TOKEN',
  'CAPABILITY_GATE_TIMEOUT_MS',
  'APP_URL',
  'HOST',
  'BETTER_AUTH_SECRET',
];

let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = {};
  for (const key of envKeys) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  vi.clearAllMocks();
  for (const mock of Object.values(db)) mock.mockReset();
  auth.createLocalAuth.mockReset();
  auth.createLocalAuth.mockReturnValue({ api: { getSession: vi.fn(async () => null) } });
});

afterEach(() => {
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('webhook admin route mounting and defaults', () => {
  it('stays unmounted and returns 404 when webhookAdmin is omitted and the environment is empty', async () => {
    const app = createCoreApiApp({
      prisma: makePrisma(),
      controlPlane: { enabled: false, organizationLimit: 100 },
    });
    expect(nonAllRoutes(app)).toEqual(['GET /health', 'GET /health/ready']);
    expect((await request(app, WEBHOOK_ADMIN_BASE_PATH)).status).toBe(404);
    expect((await request(app, WEBHOOK_ADMIN_BASE_PATH, { method: 'POST', body: {} })).status).toBe(
      404,
    );
  });

  it('stays unmounted when webhookAdmin is explicitly disabled', async () => {
    const app = createCoreApiApp({
      prisma: makePrisma(),
      controlPlane: { enabled: false, organizationLimit: 100 },
      webhookAdmin: { enabled: false },
    });
    expect(nonAllRoutes(app)).toEqual(['GET /health', 'GET /health/ready']);
    expect((await request(app, WEBHOOK_ADMIN_BASE_PATH)).status).toBe(404);
  });

  it('mounts the nine webhook admin routes when webhookAdmin is enabled', () => {
    const app = createCoreApiApp({
      prisma: makePrisma(),
      controlPlane: { enabled: false, organizationLimit: 100 },
      webhookAdmin: {
        enabled: true,
        baseURL: 'https://app.example.test',
        secret: 'synthetic-webhook-admin-secret-0123456789',
        capabilityGate: { enabled: false },
      },
    });
    expect(nonAllRoutes(app)).toEqual(
      [
        'GET /health',
        'GET /health/ready',
        `GET ${WEBHOOK_ADMIN_BASE_PATH}`,
        `POST ${WEBHOOK_ADMIN_BASE_PATH}`,
        `GET ${WEBHOOK_ADMIN_BASE_PATH}/:id`,
        `PATCH ${WEBHOOK_ADMIN_BASE_PATH}/:id`,
        `DELETE ${WEBHOOK_ADMIN_BASE_PATH}/:id`,
        `POST ${WEBHOOK_ADMIN_BASE_PATH}/:id/rotate-secret`,
        `POST ${WEBHOOK_ADMIN_BASE_PATH}/:id/test`,
        `GET ${WEBHOOK_ADMIN_BASE_PATH}/:id/deliveries`,
        `POST ${WEBHOOK_ADMIN_BASE_PATH}/:id/deliveries/:deliveryId/redeliver`,
      ].sort(),
    );
  });

  it('enables the surface from environment configuration for the compiled entrypoint', () => {
    process.env.WEBHOOK_ADMIN_API_ENABLED = 'true';
    process.env.APP_URL = 'http://127.0.0.1:3100';
    process.env.HOST = '127.0.0.1';
    process.env.BETTER_AUTH_SECRET = 'synthetic-webhook-admin-secret-0123456789';
    process.env.CAPABILITY_GATE_ENABLED = 'true';
    process.env.CAPABILITY_GATE_URL = 'http://127.0.0.1:4100/v1/capability-check';

    const app = createCoreApiApp({
      prisma: makePrisma(),
      controlPlane: { enabled: false, organizationLimit: 100 },
    });
    expect(nonAllRoutes(app)).toContain(`GET ${WEBHOOK_ADMIN_BASE_PATH}`);
    expect(nonAllRoutes(app)).toContain(
      `POST ${WEBHOOK_ADMIN_BASE_PATH}/:id/deliveries/:deliveryId/redeliver`,
    );
    expect(auth.createLocalAuth).toHaveBeenCalledTimes(1);
  });
});

describe('webhook admin request validation and storage mapping', () => {
  it('rejects malformed create payloads before any storage call', async () => {
    const app = mountRoutes();
    const invalidBodies: Array<{ body?: unknown; rawBody?: string }> = [
      { rawBody: '{' },
      { body: [] },
      { body: null },
      { body: {} },
      { body: { name: '', url: SAFE_URL, eventTypes: ['run.completed'] } },
      { body: { name: 'x'.repeat(81), url: SAFE_URL, eventTypes: ['run.completed'] } },
      { body: { name: 7, url: SAFE_URL, eventTypes: ['run.completed'] } },
      { body: { name: 'ok', url: '', eventTypes: ['run.completed'] } },
      { body: { name: 'ok', url: 42, eventTypes: ['run.completed'] } },
      { body: { name: 'ok', url: SAFE_URL, eventTypes: [] } },
      { body: { name: 'ok', url: SAFE_URL, eventTypes: ['not.an.event'] } },
      { body: { name: 'ok', url: SAFE_URL, eventTypes: 'run.completed' } },
      { body: { name: 'ok', url: SAFE_URL, eventTypes: ['run.completed'], originFilters: ['bad'] } },
      { body: { name: 'ok', url: SAFE_URL, eventTypes: ['run.completed'], originFilters: 'bad' } },
    ];
    for (const entry of invalidBodies) {
      const response = await request(app, WEBHOOK_ADMIN_BASE_PATH, {
        method: 'POST',
        ...entry,
      });
      expect(response.status, JSON.stringify(entry)).toBe(400);
      expect(response.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    }
    expect(db.createWebhookEndpoint).not.toHaveBeenCalled();
  });

  it('rejects unsafe webhook URLs and accepts public HTTPS with one-time secret', async () => {
    const app = mountRoutes();
    for (const url of [
      'http://127.0.0.1/hook',
      'http://localhost/hook',
      'https://localhost/hook',
      'http://example.com/hook',
      'https://user:pass@93.184.216.34/hook',
      'not-a-url',
    ]) {
      const response = await request(app, WEBHOOK_ADMIN_BASE_PATH, {
        method: 'POST',
        body: { name: 'Bad URL', url, eventTypes: ['run.completed'] },
      });
      expect(response.status, url).toBe(400);
      expect(response.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    }
    expect(db.createWebhookEndpoint).not.toHaveBeenCalled();

    db.createWebhookEndpoint.mockResolvedValue({
      ...publicEndpoint,
      eventTypes: ['run.completed', 'run.failed'],
      secret: 'whsec_created_once',
    });
    const created = await request(app, WEBHOOK_ADMIN_BASE_PATH, {
      method: 'POST',
      body: {
        name: '  Operations endpoint  ',
        url: ` ${SAFE_URL} `,
        eventTypes: ['run.completed', 'run.failed'],
        originFilters: ['api_triggered'],
        orgId: 'attacker-org',
      },
    });
    expect(created.status).toBe(201);
    expect(created.json).toEqual({
      ...publicEndpoint,
      eventTypes: ['run.completed', 'run.failed'],
      secret: 'whsec_created_once',
    });
    expect(db.createWebhookEndpoint).toHaveBeenCalledWith(expect.anything(), {
      orgId: 'org-1',
      name: 'Operations endpoint',
      url: SAFE_URL,
      eventTypes: ['run.completed', 'run.failed'],
      originFilters: ['api_triggered'],
    });
  });

  it('lists and gets endpoints with only public fields and tenant-scoped reads', async () => {
    const app = mountRoutes();
    db.listWebhookEndpoints.mockResolvedValue([publicEndpoint]);
    const listed = await request(app, WEBHOOK_ADMIN_BASE_PATH);
    expect(listed.status).toBe(200);
    expect(listed.json).toEqual({ endpoints: [publicEndpoint] });
    expect(JSON.stringify(listed.json)).not.toMatch(/secretEncrypted|"secret"/);
    expect(Object.keys((listed.json as { endpoints: Array<Record<string, unknown>> }).endpoints[0]!).sort()).toEqual(
      Object.keys(publicEndpoint).sort(),
    );
    expect(db.listWebhookEndpoints).toHaveBeenCalledWith(expect.anything(), 'org-1');
    const listedWithTrailingSlash = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/`);
    expect(listedWithTrailingSlash.status).toBe(200);
    expect(listedWithTrailingSlash.json).toEqual({ endpoints: [publicEndpoint] });

    db.getWebhookEndpoint.mockResolvedValue(publicEndpoint);
    const got = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`);
    expect(got.status).toBe(200);
    expect(got.json).toEqual(publicEndpoint);
    expect(JSON.stringify(got.json)).not.toMatch(/secretEncrypted|"secret"/);
    expect(db.getWebhookEndpoint).toHaveBeenCalledWith(expect.anything(), 'org-1', 'ep-1');

    db.getWebhookEndpoint.mockResolvedValue(null);
    const missing = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/other-org-endpoint`);
    expect(missing.status).toBe(404);
    expect(missing.json).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it('patches only validated fields, treats an empty patch as a no-op, and maps P2025/P2002', async () => {
    const app = mountRoutes();
    db.getWebhookEndpoint.mockResolvedValue(publicEndpoint);

    const invalid = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`, {
      method: 'PATCH',
      body: { eventTypes: ['not.an.event'] },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });

    const unsafe = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`, {
      method: 'PATCH',
      body: { url: 'http://127.0.0.1/hook' },
    });
    expect(unsafe.status).toBe(400);

    const empty = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`, {
      method: 'PATCH',
      body: {},
    });
    expect(empty.status).toBe(200);
    expect(empty.json).toEqual(publicEndpoint);
    expect(db.updateWebhookEndpoint).not.toHaveBeenCalled();

    db.updateWebhookEndpoint.mockResolvedValue({
      ...publicEndpoint,
      name: 'Renamed',
      eventTypes: ['run.failed'],
      originFilters: [],
      enabled: false,
    });
    const updated = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`, {
      method: 'PATCH',
      body: {
        name: ' Renamed ',
        eventTypes: ['run.failed'],
        originFilters: [],
        enabled: false,
        orgId: 'attacker-org',
      },
    });
    expect(updated.status).toBe(200);
    expect(db.updateWebhookEndpoint).toHaveBeenCalledWith(expect.anything(), 'org-1', 'ep-1', {
      name: 'Renamed',
      eventTypes: ['run.failed'],
      originFilters: [],
      enabled: false,
    });
    expect(updated.json).not.toHaveProperty('secret');

    db.updateWebhookEndpoint.mockRejectedValueOnce(prismaError('P2025'));
    const raced = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`, {
      method: 'PATCH',
      body: { name: 'Renamed again' },
    });
    expect(raced.status).toBe(404);
    expect(raced.json).toMatchObject({ error: { code: 'NOT_FOUND' } });

    db.updateWebhookEndpoint.mockRejectedValueOnce(prismaError('P2002'));
    const conflict = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`, {
      method: 'PATCH',
      body: { name: 'Duplicate' },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json).toMatchObject({ error: { code: 'WEBHOOK_ENDPOINT_NAME_CONFLICT' } });

    db.getWebhookEndpoint.mockResolvedValue(null);
    const missing = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/missing`, {
      method: 'PATCH',
      body: { name: 'Renamed' },
    });
    expect(missing.status).toBe(404);
  });

  it('maps P2025 to 404 for delete and rotate and returns one-time secrets only from rotate', async () => {
    const app = mountRoutes();
    db.deleteWebhookEndpoint.mockRejectedValueOnce(prismaError('P2025'));
    const missingDelete = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/missing`, {
      method: 'DELETE',
    });
    expect(missingDelete.status).toBe(404);
    expect(missingDelete.json).toMatchObject({ error: { code: 'NOT_FOUND' } });

    db.deleteWebhookEndpoint.mockResolvedValueOnce(undefined);
    const deleted = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe('');
    expect(db.deleteWebhookEndpoint).toHaveBeenCalledWith(expect.anything(), 'org-1', 'ep-1');

    db.rotateWebhookEndpointSecret.mockRejectedValueOnce(prismaError('P2025'));
    const missingRotate = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/missing/rotate-secret`, {
      method: 'POST',
    });
    expect(missingRotate.status).toBe(404);

    db.rotateWebhookEndpointSecret.mockResolvedValueOnce({ secret: 'whsec_rotated_once' });
    const rotated = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/rotate-secret`, {
      method: 'POST',
    });
    expect(rotated.status).toBe(200);
    expect(rotated.json).toEqual({ secret: 'whsec_rotated_once' });
  });

  it('enqueues a test delivery only for an existing tenant endpoint', async () => {
    const app = mountRoutes();
    db.getWebhookEndpoint.mockResolvedValue(null);
    const missing = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/missing/test`, {
      method: 'POST',
    });
    expect(missing.status).toBe(404);
    expect(db.enqueueTestDelivery).not.toHaveBeenCalled();

    db.getWebhookEndpoint.mockResolvedValue(publicEndpoint);
    db.enqueueTestDelivery.mockResolvedValueOnce({ id: 'delivery-test-1' });
    const enqueued = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/test`, {
      method: 'POST',
    });
    expect(enqueued.status).toBe(202);
    expect(enqueued.json).toEqual({ deliveryId: 'delivery-test-1' });
    expect(db.enqueueTestDelivery).toHaveBeenCalledWith(expect.anything(), 'org-1', 'ep-1');

    db.enqueueTestDelivery.mockRejectedValueOnce(prismaError('P2003'));
    const raced = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/test`, { method: 'POST' });
    expect(raced.status).toBe(404);
  });

  it('paginates delivery history with bounded limit and cursor, scoped to the endpoint', async () => {
    const app = mountRoutes();
    db.getWebhookEndpoint.mockResolvedValue(publicEndpoint);
    const rows = [
      { id: 'd-new', eventId: 'e3', eventType: 'run.completed', status: 'PENDING', attempts: 0, responseStatus: null, responseBody: null, createdAt: '2026-12-30T03:00:00.000Z' },
      { id: 'd-old', eventId: 'e2', eventType: 'run.failed', status: 'FAILED', attempts: 5, responseStatus: 500, responseBody: '500', createdAt: '2026-12-30T02:00:00.000Z' },
    ];
    db.listDeliveriesForEndpoint.mockResolvedValueOnce(rows);
    const first = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries?limit=2`);
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ deliveries: rows, nextCursor: 'd-old' });
    expect(db.listDeliveriesForEndpoint).toHaveBeenCalledWith(expect.anything(), 'org-1', 'ep-1', {
      limit: 2,
    });

    db.listDeliveriesForEndpoint.mockResolvedValueOnce([rows[1]]);
    const second = await request(
      app,
      `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries?limit=2&cursor=d-old`,
    );
    expect(second.status).toBe(200);
    expect(second.json).toEqual({ deliveries: [rows[1]], nextCursor: null });
    expect(db.listDeliveriesForEndpoint).toHaveBeenCalledWith(expect.anything(), 'org-1', 'ep-1', {
      limit: 2,
      cursor: 'd-old',
    });

    db.listDeliveriesForEndpoint.mockResolvedValueOnce([]);
    const defaults = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries`);
    expect(defaults.status).toBe(200);
    expect(db.listDeliveriesForEndpoint).toHaveBeenLastCalledWith(
      expect.anything(),
      'org-1',
      'ep-1',
      { limit: 50 },
    );

    for (const limit of ['0', '-1', '101', 'abc']) {
      const invalid = await request(
        app,
        `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries?limit=${limit}`,
      );
      expect(invalid.status, limit).toBe(400);
      expect(invalid.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    }

    db.getWebhookEndpoint.mockResolvedValue(null);
    const missing = await request(app, `${WEBHOOK_ADMIN_BASE_PATH}/missing/deliveries`);
    expect(missing.status).toBe(404);
  });

  it('redelivers only FAILED deliveries belonging to the endpoint in the same tenant', async () => {
    const app = mountRoutes();
    db.getWebhookEndpoint.mockResolvedValue(publicEndpoint);

    db.getDeliveryForRedelivery.mockResolvedValueOnce(null);
    const missing = await request(
      app,
      `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries/missing/redeliver`,
      { method: 'POST' },
    );
    expect(missing.status).toBe(404);
    expect(db.resetDeliveryForRedelivery).not.toHaveBeenCalled();

    db.getDeliveryForRedelivery.mockResolvedValueOnce({
      id: 'd-other',
      eventId: 'evt-other',
      endpointId: 'ep-2',
      status: 'FAILED',
    });
    const otherEndpoint = await request(
      app,
      `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries/d-other/redeliver`,
      { method: 'POST' },
    );
    expect(otherEndpoint.status).toBe(404);
    expect(db.resetDeliveryForRedelivery).not.toHaveBeenCalled();

    for (const status of ['PENDING', 'DELIVERING', 'DELIVERED']) {
      db.getDeliveryForRedelivery.mockResolvedValueOnce({
        id: 'd-not-failed',
        eventId: 'evt',
        endpointId: 'ep-1',
        status,
      });
      const response = await request(
        app,
        `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries/d-not-failed/redeliver`,
        { method: 'POST' },
      );
      expect(response.status, status).toBe(409);
      expect(response.json).toMatchObject({ error: { code: 'NOT_REDELIVERABLE' } });
    }
    expect(db.resetDeliveryForRedelivery).not.toHaveBeenCalled();

    db.getDeliveryForRedelivery.mockResolvedValueOnce({
      id: 'd-failed',
      eventId: 'evt',
      endpointId: 'ep-1',
      status: 'FAILED',
    });
    db.resetDeliveryForRedelivery.mockResolvedValueOnce({
      id: 'd-failed',
      status: 'PENDING',
      attempts: 0,
    });
    const redelivered = await request(
      app,
      `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries/d-failed/redeliver`,
      { method: 'POST' },
    );
    expect(redelivered.status).toBe(200);
    expect(redelivered.json).toEqual({ id: 'd-failed', status: 'PENDING', attempts: 0 });
    expect(db.resetDeliveryForRedelivery).toHaveBeenCalledWith(
      expect.anything(),
      'org-1',
      'd-failed',
    );

    db.getDeliveryForRedelivery.mockResolvedValueOnce({
      id: 'd-raced',
      eventId: 'evt',
      endpointId: 'ep-1',
      status: 'FAILED',
    });
    db.resetDeliveryForRedelivery.mockResolvedValueOnce(null);
    const raced = await request(
      app,
      `${WEBHOOK_ADMIN_BASE_PATH}/ep-1/deliveries/d-raced/redeliver`,
      { method: 'POST' },
    );
    expect(raced.status).toBe(409);

    db.getWebhookEndpoint.mockResolvedValue(null);
    const missingEndpoint = await request(
      app,
      `${WEBHOOK_ADMIN_BASE_PATH}/missing/deliveries/d-failed/redeliver`,
      { method: 'POST' },
    );
    expect(missingEndpoint.status).toBe(404);
  });

  it('applies the optional capability gate to the whole webhook route group and passes the org and capability', async () => {
    const denyFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          allow: false,
          code: 'WEBHOOK_PLAN_REQUIRED',
          message: 'Enterprise plan required',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const deniedApp = mountRoutes({
      capabilityGate: {
        enabled: true,
        endpointUrl: 'http://127.0.0.1:4100/v1/capability-check',
        bearerToken: 'gate-token',
        fetchImpl: denyFetch as unknown as typeof fetch,
      },
    });
    const denied = await request(deniedApp, WEBHOOK_ADMIN_BASE_PATH);
    expect(denied.status).toBe(403);
    expect(denied.json).toEqual({
      error: { code: 'WEBHOOK_PLAN_REQUIRED', message: 'Enterprise plan required' },
    });
    expect(db.listWebhookEndpoints).not.toHaveBeenCalled();
    expect(denyFetch).toHaveBeenCalledTimes(1);
    const [input, init] = denyFetch.mock.calls[0]! as [string | URL | Request, RequestInit];
    expect(String(input)).toBe('http://127.0.0.1:4100/v1/capability-check');
    expect(JSON.parse(String(init.body))).toEqual({
      orgId: 'org-1',
      capability: 'webhooks.admin',
    });

    const unavailableFetch = vi.fn(async () => new Response('failure', { status: 500 }));
    const unavailableApp = mountRoutes({
      capabilityGate: {
        enabled: true,
        endpointUrl: 'http://127.0.0.1:4100/v1/capability-check',
        fetchImpl: unavailableFetch as unknown as typeof fetch,
      },
    });
    const unavailable = await request(unavailableApp, WEBHOOK_ADMIN_BASE_PATH);
    expect(unavailable.status).toBe(503);
    expect(unavailable.json).toEqual({
      error: { code: 'CAPABILITY_GATE_UNAVAILABLE', message: 'capability gate unavailable' },
    });
    expect(db.listWebhookEndpoints).not.toHaveBeenCalled();

    const allowedFetch = vi.fn(async () =>
      new Response(JSON.stringify({ allow: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    db.listWebhookEndpoints.mockResolvedValue([publicEndpoint]);
    const allowedApp = mountRoutes({
      capabilityGate: {
        enabled: true,
        endpointUrl: 'http://127.0.0.1:4100/v1/capability-check',
        fetchImpl: allowedFetch as unknown as typeof fetch,
      },
    });
    const allowed = await request(allowedApp, WEBHOOK_ADMIN_BASE_PATH);
    expect(allowed.status).toBe(200);
    expect(db.listWebhookEndpoints).toHaveBeenCalledTimes(1);
  });
});

describe('Local org-admin middleware', () => {
  function orgAdminApp(prisma: PrismaClient) {
    const guard = createOrgAdminGuard({
      prisma,
      baseURL: 'https://app.example.test',
      secret: 'synthetic-org-admin-secret-0123456789',
    });
    const app = new Hono();
    app.use('*', guard);
    app.get('/actor', (c) => c.json(c.get(ORG_ADMIN_ACTOR_KEY)));
    return app;
  }

  type GetSessionArgs = { headers: Headers };
  type GetSessionResult =
    | { user: { id: string }; session: { activeOrganizationId?: string | null } }
    | null;

  function setSession(
    impl: (args: GetSessionArgs) => Promise<GetSessionResult> | GetSessionResult,
  ) {
    const getSession = vi.fn(async (args: GetSessionArgs) => impl(args));
    auth.createLocalAuth.mockReturnValue({ api: { getSession } });
    return getSession;
  }

  it('composes local auth with the shared base URL/secret and session-only credentials', async () => {
    const prisma = makePrisma();
    const getSession = setSession(async () => ({
      user: { id: 'user-owner' },
      session: { activeOrganizationId: 'org-1' },
    }));
    const app = orgAdminApp(prisma);
    expect(auth.createLocalAuth).toHaveBeenCalledWith({
      prisma,
      appName: 'Headways',
      baseURL: 'https://app.example.test',
      secret: 'synthetic-org-admin-secret-0123456789',
      emailPasswordLoginEnabled: false,
    });

    const response = await request(app, '/actor', {
      headers: { cookie: 'better-auth.session_token=synthetic-signed-session' },
    });
    expect(response.status).toBe(200);
    expect(response.json).toEqual({ userId: 'user-owner', orgId: 'org-1', role: 'owner' });
    expect(getSession).toHaveBeenCalledWith({
      headers: expect.any(Headers),
    });
    expect(getSession.mock.calls[0]![0].headers.get('cookie')).toContain(
      'better-auth.session_token=',
    );
  });

  it('accepts an admin membership in a live, non-deleted active organization', async () => {
    const prisma = makePrisma({ orgMember: { findFirst: vi.fn(async () => ({ role: 'admin' })) } });
    setSession(async () => ({
      user: { id: 'user-admin' },
      session: { activeOrganizationId: 'org-1' },
    }));
    const response = await request(orgAdminApp(prisma), '/actor');
    expect(response.status).toBe(200);
    expect(response.json).toEqual({ userId: 'user-admin', orgId: 'org-1', role: 'admin' });
    expect(prisma.orgMember.findFirst).toHaveBeenCalledWith({
      where: { organizationId: 'org-1', userId: 'user-admin', deletedAt: null },
      select: { role: true },
    });
  });

  it('rejects unauthenticated, bearer-only, and API-key requests with 401 without reading memberships', async () => {
    const prisma = makePrisma();
    // A session-only resolver: any cookie-less request resolves to no session,
    // regardless of authorization or API-key headers.
    setSession(async ({ headers }) => {
      const cookie = headers.get('cookie') ?? '';
      if (cookie !== 'better-auth.session_token=synthetic-signed-session') return null;
      return { user: { id: 'user-owner' }, session: { activeOrganizationId: 'org-1' } };
    });
    const app = orgAdminApp(prisma);

    for (const headers of [
      {},
      { authorization: 'Bearer synthetic-machine-credential' },
      { 'x-api-key': 'synthetic-api-key' },
      { authorization: 'Bearer synthetic-machine-credential', 'x-user-id': 'user-owner' },
      { cookie: 'better-auth.session_token=tampered' },
    ]) {
      const response = await request(app, '/actor', { headers });
      expect(response.status, JSON.stringify(headers)).toBe(401);
      expect(response.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });
    }
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.orgMember.findFirst).not.toHaveBeenCalled();

    const valid = await request(app, '/actor', {
      headers: { cookie: 'better-auth.session_token=synthetic-signed-session' },
    });
    expect(valid.status).toBe(200);
  });

  it('rejects a missing, soft-deleted, or service-account user with 401', async () => {
    for (const user of [
      null,
      { deletedAt: new Date('2026-12-30T00:00:00.000Z'), isServiceAccount: false },
      { deletedAt: null, isServiceAccount: true },
    ]) {
      const prisma = makePrisma({ user: { findUnique: vi.fn(async () => user) } });
      setSession(async () => ({
        user: { id: 'user-1' },
        session: { activeOrganizationId: 'org-1' },
      }));
      const response = await request(orgAdminApp(prisma), '/actor');
      expect(response.status, JSON.stringify(user)).toBe(401);
      expect(response.json).toMatchObject({ error: { code: 'AUTHENTICATION_REQUIRED' } });
      expect(prisma.orgMember.findFirst).not.toHaveBeenCalled();
    }
  });

  it('rejects a missing or deleted active organization with 403', async () => {
    for (const activeOrganizationId of [null, undefined, '   ', '']) {
      const prisma = makePrisma();
      setSession(async () => ({
        user: { id: 'user-1' },
        session: {
          ...(activeOrganizationId === undefined ? {} : { activeOrganizationId }),
        },
      }));
      const response = await request(orgAdminApp(prisma), '/actor');
      expect(response.status, String(activeOrganizationId)).toBe(403);
      expect(response.json).toMatchObject({ error: { code: 'ACTIVE_ORGANIZATION_REQUIRED' } });
      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    }

    const prisma = makePrisma({ organization: { findFirst: vi.fn(async () => null) } });
    setSession(async () => ({
      user: { id: 'user-1' },
      session: { activeOrganizationId: 'org-deleted' },
    }));
    const response = await request(orgAdminApp(prisma), '/actor');
    expect(response.status).toBe(403);
    expect(response.json).toMatchObject({ error: { code: 'ACTIVE_ORGANIZATION_REQUIRED' } });
    expect(prisma.organization.findFirst).toHaveBeenCalledWith({
      where: { id: 'org-deleted', deletedAt: null },
      select: { id: true },
    });
    expect(prisma.orgMember.findFirst).not.toHaveBeenCalled();
  });

  it('rejects members and missing/deleted memberships with 403 and never sets an actor', async () => {
    for (const membership of [null, { role: 'member' }]) {
      const prisma = makePrisma({ orgMember: { findFirst: vi.fn(async () => membership) } });
      setSession(async () => ({
        user: { id: 'user-member' },
        session: { activeOrganizationId: 'org-1' },
      }));
      const response = await request(orgAdminApp(prisma), '/actor');
      expect(response.status, JSON.stringify(membership)).toBe(403);
      expect(response.json).toMatchObject({ error: { code: 'ORG_ADMIN_REQUIRED' } });
      expect(prisma.orgMember.findFirst).toHaveBeenCalledWith({
        where: { organizationId: 'org-1', userId: 'user-member', deletedAt: null },
        select: { role: true },
      });
    }
  });

  it('does not parse API-key, bearer, or user-id headers as identity', () => {
    const content = readFileSync(new URL('../src/middleware/org-admin.ts', import.meta.url), 'utf8');
    expect(content).toContain('createLocalAuth');
    expect(content).toContain('.api.getSession(');
    expect(content).toContain('activeOrganizationId');
    expect(content).toContain('deletedAt');
    expect(content).not.toMatch(/authorization|api[-_]?key|bearer|x-user-id/i);
  });
});
