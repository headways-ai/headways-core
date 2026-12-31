import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@headways/db';

const db = vi.hoisted(() => ({
  getOtelExportConfig: vi.fn(),
  upsertOtelExportConfig: vi.fn(),
  deleteOtelExportConfig: vi.fn(),
  WebhookCredentialConfigurationError: class WebhookCredentialConfigurationError extends Error {
    constructor() {
      super('CREDENTIAL_ENCRYPTION_KEY must be a 64-character hex string supplying 32 bytes');
      this.name = 'WebhookCredentialConfigurationError';
    }
  },
}));
const auth = vi.hoisted(() => ({ createLocalAuth: vi.fn() }));

vi.mock('@headways/db', () => db);
vi.mock('@headways/auth/local-auth', () => auth);

import {
  ORG_ADMIN_ACTOR_KEY,
  type OrgAdminActor,
  type OrgAdminGuard,
} from '../src/middleware/org-admin.js';
import {
  createOtelAdminRoutes,
  OTEL_ADMIN_BASE_PATH,
  OTEL_ADMIN_CAPABILITY,
} from '../src/otel/routes.js';
import type { CapabilityGateConfig } from '../src/capability-gate.js';

const SAFE_URL = 'https://93.184.216.34/v1/traces';
const OWNER: OrgAdminActor = { userId: 'user-owner', orgId: 'org-1', role: 'owner' };

const sampleConfig = {
  id: 'otel-1',
  organizationId: 'org-1',
  endpointUrl: SAFE_URL,
  enabled: true,
  sampleRate: 0.5,
  hasHeaders: true,
  headerKeys: ['Authorization'],
  createdAt: '2026-12-31T06:00:00.000Z',
  updatedAt: '2026-12-31T06:00:00.000Z',
};

function makeApp(options: { actor?: OrgAdminActor; capabilityGate?: CapabilityGateConfig } = {}) {
  const actor = options.actor ?? OWNER;
  const orgAdmin: OrgAdminGuard = async (c, next) => {
    c.set(ORG_ADMIN_ACTOR_KEY, actor);
    await next();
  };
  const app = new Hono();
  app.route(
    OTEL_ADMIN_BASE_PATH,
    createOtelAdminRoutes({
      prisma: {} as PrismaClient,
      config: { orgAdmin, capabilityGate: options.capabilityGate },
    }),
  );
  return app;
}

async function request(
  app: Hono,
  options: { method?: string; body?: unknown; rawBody?: string } = {},
) {
  const headers = new Headers();
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const response = await app.request(OTEL_ADMIN_BASE_PATH, {
    method: options.method ?? 'GET',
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

beforeEach(() => {
  vi.clearAllMocks();
  db.getOtelExportConfig.mockResolvedValue(sampleConfig);
  db.upsertOtelExportConfig.mockResolvedValue(sampleConfig);
  db.deleteOtelExportConfig.mockResolvedValue(true);
});

describe('OTel admin routes', () => {
  it('supports GET, PUT, and DELETE in OSS mode with zero network calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const app = makeApp();

    const getRes = await request(app);
    expect(getRes.status).toBe(200);
    expect(getRes.json).toEqual({ config: sampleConfig });
    expect(db.getOtelExportConfig).toHaveBeenCalledWith(expect.anything(), 'org-1');

    const putRes = await request(app, {
      method: 'PUT',
      body: {
        endpointUrl: SAFE_URL,
        headers: { Authorization: 'Bearer top-secret' },
        enabled: true,
        sampleRate: 0.5,
      },
    });
    expect(putRes.status).toBe(200);
    expect(putRes.text).not.toContain('top-secret');
    expect(db.upsertOtelExportConfig).toHaveBeenCalledWith(expect.anything(), 'org-1', {
      endpointUrl: SAFE_URL,
      headers: { Authorization: 'Bearer top-secret' },
      enabled: true,
      sampleRate: 0.5,
    });

    const delRes = await request(app, { method: 'DELETE' });
    expect(delRes.status).toBe(204);
    expect(db.deleteOtelExportConfig).toHaveBeenCalledWith(expect.anything(), 'org-1');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('returns 404 when DELETE finds no config for the org', async () => {
    db.deleteOtelExportConfig.mockResolvedValue(false);
    const app = makeApp();
    const res = await request(app, { method: 'DELETE' });
    expect(res.status).toBe(404);
    expect(res.json).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it.each([
    'http://93.184.216.34/v1/traces',
    'http://localhost:4318/v1/traces',
    'https://127.0.0.1:4318/v1/traces',
    'https://169.254.169.254/latest/meta-data',
    'https://user:pass@93.184.216.34/v1/traces',
    'not-a-url',
  ])('rejects unsafe endpoint URL %s with 400', async (endpointUrl) => {
    const app = makeApp();
    const res = await request(app, {
      method: 'PUT',
      body: { endpointUrl },
    });
    expect(res.status).toBe(400);
    expect(res.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    expect(db.upsertOtelExportConfig).not.toHaveBeenCalled();
  });

  it('rejects invalid payloads, sampleRate bounds, and header names', async () => {
    const app = makeApp();
    for (const body of [
      { endpointUrl: SAFE_URL, sampleRate: -0.1 },
      { endpointUrl: SAFE_URL, sampleRate: 1.1 },
      { endpointUrl: SAFE_URL, sampleRate: '0.5' },
      { endpointUrl: SAFE_URL, enabled: 'yes' },
      { endpointUrl: SAFE_URL, headers: ['bad'] },
      { endpointUrl: SAFE_URL, headers: { 'bad header': 'val' } },
      {},
    ]) {
      const res = await request(app, { method: 'PUT', body });
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    }
    const rawRes = await request(app, { method: 'PUT', rawBody: '{invalid' });
    expect(rawRes.status).toBe(400);
  });

  it('fails closed with 403 OTEL_PLAN_REQUIRED when capability gate denies', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({ allow: false, code: 'OTEL_PLAN_REQUIRED', message: 'plan required' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;
    const app = makeApp({
      capabilityGate: {
        enabled: true,
        endpointUrl: 'https://gate.example.com/check',
        fetchImpl,
      },
    });

    const res = await request(app);
    expect(res.status).toBe(403);
    expect(res.json).toEqual({
      error: { code: 'OTEL_PLAN_REQUIRED', message: 'plan required' },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0][1].body));
    expect(body).toEqual({ orgId: 'org-1', capability: OTEL_ADMIN_CAPABILITY });
    expect(db.getOtelExportConfig).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when capability gate is unavailable', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const app = makeApp({
      capabilityGate: {
        enabled: true,
        endpointUrl: 'https://gate.example.com/check',
        fetchImpl,
      },
    });

    const res = await request(app);
    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ error: { code: 'CAPABILITY_GATE_UNAVAILABLE' } });
    expect(db.getOtelExportConfig).not.toHaveBeenCalled();
  });

  it('constructs the org-admin guard from config.baseURL and config.secret when orgAdmin is omitted', async () => {
    auth.createLocalAuth.mockReturnValue({
      api: { getSession: vi.fn(async () => null) },
    });
    const app = new Hono();
    app.route(
      OTEL_ADMIN_BASE_PATH,
      createOtelAdminRoutes({
        prisma: {} as PrismaClient,
        config: { baseURL: 'https://app.example.com', secret: 's'.repeat(32) },
      }),
    );
    const res = await request(app);
    expect(res.status).toBe(401);
    expect(auth.createLocalAuth).toHaveBeenCalledTimes(1);
  });

  it('maps WebhookCredentialConfigurationError to 503 without leaking details', async () => {
    db.upsertOtelExportConfig.mockRejectedValue(new db.WebhookCredentialConfigurationError());
    const app = makeApp();
    const res = await request(app, {
      method: 'PUT',
      body: { endpointUrl: SAFE_URL, headers: { Authorization: 'Bearer secret' } },
    });
    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ error: { code: 'OTEL_CREDENTIAL_UNAVAILABLE' } });
    expect(res.text).not.toContain('CREDENTIAL_ENCRYPTION_KEY');
  });
});
