import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import {
  CAPABILITY_GATE_DEFAULT_TIMEOUT_MS,
  CAPABILITY_GATE_DENIED_FALLBACK_CODE,
  CAPABILITY_GATE_MAX_TIMEOUT_MS,
  CAPABILITY_GATE_UNAVAILABLE,
  CAPABILITY_GATE_UNAVAILABLE_MESSAGE,
  CapabilityGateConfigurationError,
  createCapabilityGate,
  createCapabilityGateMiddleware,
  isLoopbackHost,
  validateCapabilityGateEndpointUrl,
} from '../src/capability-gate.js';
import {
  WebhookAdminApiConfigurationError,
  loadCapabilityGateConfig,
  loadWebhookAdminApiConfig,
} from '../src/config.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

describe('Optional capability gate seam', () => {
  it('allows authorized local admins immediately with zero network calls when disabled or unconfigured', async () => {
    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.fn(async () => jsonResponse({ allow: false }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      for (const config of [undefined, { enabled: false } as const]) {
        const gate = createCapabilityGate(config);
        expect(await gate.check({ orgId: 'org-1', capability: 'webhooks.admin' })).toEqual({
          status: 'allowed',
        });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('requires HTTPS for non-loopback endpoints and permits loopback HTTP only', () => {
    expect(validateCapabilityGateEndpointUrl('https://gate.example.test/check').href).toBe(
      'https://gate.example.test/check',
    );
    expect(validateCapabilityGateEndpointUrl('http://127.0.0.1:4100/check').href).toBe(
      'http://127.0.0.1:4100/check',
    );
    expect(validateCapabilityGateEndpointUrl('http://localhost:4100/check').href).toBe(
      'http://localhost:4100/check',
    );
    expect(validateCapabilityGateEndpointUrl('http://[::1]:4100/check').href).toBe(
      'http://[::1]:4100/check',
    );

    for (const unsafe of [
      'http://gate.example.test/check',
      'http://10.0.0.8/check',
      'https://user:pass@gate.example.test/check',
      'ftp://gate.example.test/check',
      'not-an-absolute-url',
    ]) {
      expect(() => validateCapabilityGateEndpointUrl(unsafe), unsafe).toThrow(
        CapabilityGateConfigurationError,
      );
    }
    expect(() =>
      createCapabilityGate({ enabled: true, endpointUrl: 'http://gate.example.test/check' }),
    ).toThrow(CapabilityGateConfigurationError);
  });

  it('bounds the timeout and rejects non-integer or out-of-range values', () => {
    for (const timeoutMs of [0, -1, 1.5, CAPABILITY_GATE_MAX_TIMEOUT_MS + 1, Number.NaN]) {
      expect(() =>
        createCapabilityGate({
          enabled: true,
          endpointUrl: 'https://gate.example.test/check',
          timeoutMs,
        }),
      ).toThrow(CapabilityGateConfigurationError);
    }
    expect(() =>
      createCapabilityGate({
        enabled: true,
        endpointUrl: 'https://gate.example.test/check',
        timeoutMs: CAPABILITY_GATE_MAX_TIMEOUT_MS,
      }),
    ).not.toThrow();
  });

  it('posts the minimal { orgId, capability } body with bearer token, redirect refusal, and a bounded abort signal', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ allow: true }));
    const gate = createCapabilityGate({
      enabled: true,
      endpointUrl: 'http://127.0.0.1:4100/check',
      bearerToken: '  gate-token  ',
      timeoutMs: 250,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    expect(await gate.check({ orgId: 'org-1', capability: 'webhooks.admin' })).toEqual({
      status: 'allowed',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [input, init] = fetchSpy.mock.calls[0]! as [string | URL | Request, RequestInit];
    expect(String(input)).toBe('http://127.0.0.1:4100/check');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(init.headers);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('authorization')).toBe('Bearer gate-token');
    expect(JSON.parse(String(init.body))).toEqual({
      orgId: 'org-1',
      capability: 'webhooks.admin',
    });
  });

  it('omits authorization when no bearer token is configured', async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ allow: true }));
    const gate = createCapabilityGate({
      enabled: true,
      endpointUrl: 'https://gate.example.test/check',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    await gate.check({ orgId: 'org-1', capability: 'webhooks.admin' });
    const [, init] = fetchSpy.mock.calls[0]! as [string | URL | Request, RequestInit];
    expect(new Headers(init.headers).has('authorization')).toBe(false);
  });

  it('maps an adapter allow:false decision to a typed denial and falls back only when code/message are absent', async () => {
    const deniedFetch = vi.fn(async () =>
      jsonResponse({ allow: false, code: 'WEBHOOK_PLAN_REQUIRED', message: 'Enterprise plan required' }),
    );
    const deniedGate = createCapabilityGate({
      enabled: true,
      endpointUrl: 'http://127.0.0.1:4100/check',
      fetchImpl: deniedFetch as unknown as typeof fetch,
    });
    expect(await deniedGate.check({ orgId: 'org-team', capability: 'webhooks.admin' })).toEqual({
      status: 'denied',
      code: 'WEBHOOK_PLAN_REQUIRED',
      message: 'Enterprise plan required',
    });

    const fallbackFetch = vi.fn(async () => jsonResponse({ allow: false }));
    const fallbackGate = createCapabilityGate({
      enabled: true,
      endpointUrl: 'http://127.0.0.1:4100/check',
      fetchImpl: fallbackFetch as unknown as typeof fetch,
    });
    expect(await fallbackGate.check({ orgId: 'org-team', capability: 'webhooks.admin' })).toEqual({
      status: 'denied',
      code: CAPABILITY_GATE_DENIED_FALLBACK_CODE,
      message: 'capability denied',
    });
  });

  it('fails closed for network errors, timeouts, non-2xx responses, and malformed decisions', async () => {
    const responses: Array<() => Promise<Response>> = [
      async () => jsonResponse({ allow: true }, 500),
      async () => jsonResponse({ allow: false, code: 'DENIED' }, 403),
      async () => jsonResponse({ allow: true }, 302),
      async () => new Response('not-json', { status: 200 }),
      async () => jsonResponse([], 200),
      async () => jsonResponse({}, 200),
      async () => jsonResponse({ allow: 'true' }, 200),
      async () => Promise.reject(new TypeError('network down')),
      async () => Promise.reject(new DOMException('operation aborted', 'TimeoutError')),
    ];
    for (const [index, respond] of responses.entries()) {
      const fetchSpy = vi.fn(async () => respond());
      const gate = createCapabilityGate({
        enabled: true,
        endpointUrl: 'https://gate.example.test/check',
        fetchImpl: fetchSpy as unknown as typeof fetch,
      });
      expect(
        await gate.check({ orgId: 'org-1', capability: 'webhooks.admin' }),
        `case ${index}`,
      ).toEqual({ status: 'unavailable' });
    }
  });

  it('aborts a hanging real loopback gate within the bounded timeout', async () => {
    const sockets = new Set<Socket>();
    const server: Server = createServer((_request, _response) => {
      // Intentionally never respond; the caller must time out and fail closed.
    });
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const gate = createCapabilityGate({
        enabled: true,
        endpointUrl: `http://127.0.0.1:${port}/check`,
        timeoutMs: 100,
      });
      const startedAt = Date.now();
      expect(await gate.check({ orgId: 'org-1', capability: 'webhooks.admin' })).toEqual({
        status: 'unavailable',
      });
      expect(Date.now() - startedAt).toBeLessThan(2_000);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('performs a real loopback HTTP decision including the minimal request and bearer token', async () => {
    const requests: Array<{ body: unknown; authorization: string | undefined }> = [];
    const allowOrg = 'org-enterprise';
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { orgId?: string };
        requests.push({ body, authorization: request.headers.authorization });
        const allow = body.orgId === allowOrg;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify(
            allow
              ? { allow: true }
              : { allow: false, code: 'WEBHOOK_PLAN_REQUIRED', message: 'Enterprise plan required' },
          ),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const gate = createCapabilityGate({
        enabled: true,
        endpointUrl: `http://127.0.0.1:${port}/v1/capability-check`,
        bearerToken: 'loopback-token',
      });
      expect(await gate.check({ orgId: 'org-enterprise', capability: 'webhooks.admin' })).toEqual({
        status: 'allowed',
      });
      expect(await gate.check({ orgId: 'org-team', capability: 'webhooks.admin' })).toEqual({
        status: 'denied',
        code: 'WEBHOOK_PLAN_REQUIRED',
        message: 'Enterprise plan required',
      });
      expect(requests).toEqual([
        {
          body: { orgId: 'org-enterprise', capability: 'webhooks.admin' },
          authorization: 'Bearer loopback-token',
        },
        {
          body: { orgId: 'org-team', capability: 'webhooks.admin' },
          authorization: 'Bearer loopback-token',
        },
      ]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('maps gate outcomes to 200/403/503 on the guarded route only, never affecting /health', async () => {
    function appFor(fetchImpl: typeof fetch | undefined, capabilityGate?: boolean) {
      const gate = createCapabilityGate(
        capabilityGate === false
          ? { enabled: false }
          : {
              enabled: true,
              endpointUrl: 'http://127.0.0.1:4100/check',
              ...(fetchImpl ? { fetchImpl } : {}),
            },
      );
      const app = new Hono();
      app.get('/health', (c) => c.json({ ok: true }));
      app.use(
        '/protected/*',
        createCapabilityGateMiddleware({
          gate,
          capability: 'webhooks.admin',
          resolveOrgId: (c) => c.req.header('x-org-id') || undefined,
        }),
      );
      app.get('/protected/resource', (c) => c.json({ ok: true }));
      return app;
    }

    const allowFetch = vi.fn(async () => jsonResponse({ allow: true }));
    const allowed = appFor(allowFetch as unknown as typeof fetch);
    const allowedResponse = await allowed.request('/protected/resource', {
      headers: { 'x-org-id': 'org-enterprise' },
    });
    expect(allowedResponse.status).toBe(200);
    expect(await allowedResponse.json()).toEqual({ ok: true });

    const denyFetch = vi.fn(async () =>
      jsonResponse({ allow: false, code: 'WEBHOOK_PLAN_REQUIRED', message: 'Enterprise plan required' }),
    );
    const denied = appFor(denyFetch as unknown as typeof fetch);
    const deniedResponse = await denied.request('/protected/resource', {
      headers: { 'x-org-id': 'org-team' },
    });
    expect(deniedResponse.status).toBe(403);
    expect(await deniedResponse.json()).toEqual({
      error: { code: 'WEBHOOK_PLAN_REQUIRED', message: 'Enterprise plan required' },
    });

    const unavailableFetch = vi.fn(async () => jsonResponse({ error: 'outage' }, 500));
    const unavailable = appFor(unavailableFetch as unknown as typeof fetch);
    const unavailableResponse = await unavailable.request('/protected/resource', {
      headers: { 'x-org-id': 'org-enterprise' },
    });
    expect(unavailableResponse.status).toBe(503);
    expect(await unavailableResponse.json()).toEqual({
      error: {
        code: CAPABILITY_GATE_UNAVAILABLE,
        message: CAPABILITY_GATE_UNAVAILABLE_MESSAGE,
      },
    });
    const health = await unavailable.request('/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });
    expect(unavailableFetch).toHaveBeenCalledTimes(1);

    const disabledFetch = vi.fn(async () => jsonResponse({ allow: false }));
    const oss = appFor(disabledFetch as unknown as typeof fetch, false);
    const ossResponse = await oss.request('/protected/resource', {
      headers: { 'x-org-id': 'org-any' },
    });
    expect(ossResponse.status).toBe(200);
    expect(disabledFetch).not.toHaveBeenCalled();

    const missingOrg = await oss.request('/protected/resource');
    expect(missingOrg.status).toBe(403);
    expect(await missingOrg.json()).toMatchObject({
      error: { code: 'ACTIVE_ORGANIZATION_REQUIRED' },
    });
  });
});

describe('Capability gate and webhook admin configuration', () => {
  it('keeps the capability gate off unless CAPABILITY_GATE_ENABLED is exactly true', () => {
    expect(loadCapabilityGateConfig({})).toEqual({ enabled: false });
    for (const raw of ['TRUE', '1', 'yes', ' false ']) {
      expect(loadCapabilityGateConfig({ CAPABILITY_GATE_ENABLED: raw }).enabled).toBe(false);
    }
    expect(
      loadCapabilityGateConfig({
        CAPABILITY_GATE_ENABLED: 'false',
        CAPABILITY_GATE_URL: 'http://gate.example.test/check',
      }),
    ).toEqual({ enabled: false });
  });

  it('loads a configured loopback gate with token and bounded timeout', () => {
    expect(
      loadCapabilityGateConfig({
        CAPABILITY_GATE_ENABLED: 'true',
        CAPABILITY_GATE_URL: ' http://127.0.0.1:4100/v1/capability-check ',
        CAPABILITY_GATE_BEARER_TOKEN: ' gate-token ',
        CAPABILITY_GATE_TIMEOUT_MS: ' 250 ',
      }),
    ).toEqual({
      enabled: true,
      endpointUrl: 'http://127.0.0.1:4100/v1/capability-check',
      bearerToken: 'gate-token',
      timeoutMs: 250,
    });
    expect(
      loadCapabilityGateConfig({
        CAPABILITY_GATE_ENABLED: 'true',
        CAPABILITY_GATE_URL: 'https://gate.example.test/v1/capability-check',
      }),
    ).toEqual({
      enabled: true,
      endpointUrl: 'https://gate.example.test/v1/capability-check',
      timeoutMs: CAPABILITY_GATE_DEFAULT_TIMEOUT_MS,
    });
  });

  it('refuses incomplete or unsafe enabled gate configuration', () => {
    expect(() => loadCapabilityGateConfig({ CAPABILITY_GATE_ENABLED: 'true' })).toThrow(
      CapabilityGateConfigurationError,
    );
    expect(() =>
      loadCapabilityGateConfig({
        CAPABILITY_GATE_ENABLED: 'true',
        CAPABILITY_GATE_URL: 'http://gate.example.test/check',
      }),
    ).toThrow(CapabilityGateConfigurationError);
    for (const raw of ['0', '-1', 'abc', '10001', '1.5']) {
      expect(() =>
        loadCapabilityGateConfig({
          CAPABILITY_GATE_ENABLED: 'true',
          CAPABILITY_GATE_URL: 'https://gate.example.test/check',
          CAPABILITY_GATE_TIMEOUT_MS: raw,
        }),
      ).toThrow(CapabilityGateConfigurationError);
    }
  });

  it('keeps webhook admin routes off by default and reuses the shared Web session configuration when enabled', () => {
    expect(loadWebhookAdminApiConfig({})).toEqual({ enabled: false });
    expect(
      loadWebhookAdminApiConfig({
        WEBHOOK_ADMIN_API_ENABLED: 'false',
        CAPABILITY_GATE_ENABLED: 'true',
        CAPABILITY_GATE_URL: 'http://invalid.example.test/check',
      }),
    ).toEqual({ enabled: false });

    expect(() =>
      loadWebhookAdminApiConfig({ WEBHOOK_ADMIN_API_ENABLED: 'true' }),
    ).toThrow(WebhookAdminApiConfigurationError);
    expect(() =>
      loadWebhookAdminApiConfig({
        WEBHOOK_ADMIN_API_ENABLED: 'true',
        APP_URL: 'http://127.0.0.1:3100',
        HOST: '0.0.0.0',
        BETTER_AUTH_SECRET: 'synthetic-webhook-admin-secret-0123456789',
      }),
    ).toThrow('APP_URL must use https');

    expect(
      loadWebhookAdminApiConfig({
        WEBHOOK_ADMIN_API_ENABLED: 'true',
        APP_URL: 'http://127.0.0.1:3100',
        HOST: '127.0.0.1',
        BETTER_AUTH_SECRET: 'synthetic-webhook-admin-secret-0123456789',
      }),
    ).toEqual({
      enabled: true,
      baseURL: 'http://127.0.0.1:3100',
      secret: 'synthetic-webhook-admin-secret-0123456789',
      capabilityGate: { enabled: false },
    });

    expect(
      loadWebhookAdminApiConfig({
        WEBHOOK_ADMIN_API_ENABLED: 'true',
        APP_URL: 'http://127.0.0.1:3100',
        HOST: '127.0.0.1',
        BETTER_AUTH_SECRET: 'synthetic-webhook-admin-secret-0123456789',
        CAPABILITY_GATE_ENABLED: 'true',
        CAPABILITY_GATE_URL: 'http://127.0.0.1:4100/v1/capability-check',
        CAPABILITY_GATE_TIMEOUT_MS: '400',
      }),
    ).toEqual({
      enabled: true,
      baseURL: 'http://127.0.0.1:3100',
      secret: 'synthetic-webhook-admin-secret-0123456789',
      capabilityGate: {
        enabled: true,
        endpointUrl: 'http://127.0.0.1:4100/v1/capability-check',
        timeoutMs: 400,
      },
    });
  });

  it('keeps Core free of commercial entitlement logic and unsafe defaults', () => {
    const files = [
      '../src/capability-gate.ts',
      '../src/webhooks/routes.ts',
      '../src/middleware/org-admin.ts',
      '../src/app.ts',
      '../src/config.ts',
    ];
    const combined = files.map((file) => source(file)).join('\n');
    expect(combined).not.toMatch(/isEnterprise|stripe|billing|WEBHOOK_PLAN_REQUIRED/i);
    expect(combined).not.toMatch(/headways-cloud|@headways\/cloud|enterprise-services/i);

    const gateSource = source('../src/capability-gate.ts');
    expect(gateSource).toContain('AbortSignal.timeout');
    expect(gateSource).toContain("redirect: 'error'");
    expect(gateSource).toContain("'POST'");
    expect(gateSource).toContain('CAPABILITY_GATE_UNAVAILABLE');
  });

  it('recognizes loopback hosts without treating private or public addresses as loopback', () => {
    for (const host of ['localhost', '127.0.0.1', '127.9.9.9', '::1', '[::1]', '0:0:0:0:0:0:0:1']) {
      expect(isLoopbackHost(host), host).toBe(true);
    }
    for (const host of ['10.0.0.1', '192.168.1.2', 'example.test', '::ffff:127.0.0.1', '']) {
      expect(isLoopbackHost(host), host).toBe(false);
    }
  });
});
