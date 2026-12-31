import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mintConnectionHandle } from '../../../packages/auth/src/connection-handle.js';
import {
  generateDataKey,
  putSecret,
  type SecretStoreClient,
} from '../../../packages/auth/src/secret-store.js';
import { EgressLimiter } from './agent-run-limits.js';
import {
  createEgressForwarder,
  createSecretStoreCredentialResolver,
  forwardStatusCode,
  hostAllowed,
  type ConnectionAuthContext,
  type RunAuthClaims,
} from './forward.js';

const HANDLE_SECRET = 'test-forward-handle-secret';
const SECRET_VALUE = 'super-secret-upstream-token-9f8e7d6c';

const ORIGINAL_ENV = {
  CONNECTION_HANDLE_SECRET: process.env.CONNECTION_HANDLE_SECRET,
  OAUTH_STATE_SECRET: process.env.OAUTH_STATE_SECRET,
  CONNECTOR_SECRET_KEY: process.env.CONNECTOR_SECRET_KEY,
  EGRESS_REDIRECT_ONLY_HOSTS: process.env.EGRESS_REDIRECT_ONLY_HOSTS,
};

function restoreEnv(): void {
  for (const key of Object.keys(ORIGINAL_ENV) as Array<keyof typeof ORIGINAL_ENV>) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const DEFAULT_CLAIMS: RunAuthClaims = {
  runId: 'run-1',
  principalUserId: 'user-1',
  orgId: 'org-1',
  assignmentId: 'asg-1',
};

function mintHandle(overrides: Partial<Parameters<typeof mintConnectionHandle>[0]> = {}, ttlSec = 3600): string {
  return mintConnectionHandle(
    {
      runId: 'run-1',
      connectionId: 'conn-1',
      principalUserId: 'user-1',
      orgId: 'org-1',
      assignmentId: 'asg-1',
      ...overrides,
    },
    { secret: HANDLE_SECRET, ttlSec },
  );
}

function makeMemorySecretStore(): SecretStoreClient {
  const rows = new Map<string, Parameters<SecretStoreClient['connectionSecret']['create']>[0]['data']>();
  return {
    connectionSecret: {
      create: async ({ data }) => {
        rows.set(data.secretRef, data);
      },
      findUnique: async ({ where }) => rows.get(where.secretRef) ?? null,
      delete: async ({ where }) => {
        rows.delete(where.secretRef);
      },
    },
  };
}

const servers: http.Server[] = [];

async function startUpstream(
  handler: http.RequestListener,
): Promise<{ url: string; port: number }> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, port };
}

function auditLines(spy: ReturnType<typeof vi.spyOn>): Array<Record<string, unknown>> {
  return spy.mock.calls.map((args: unknown[]) => JSON.parse(String(args[0])) as Record<string, unknown>);
}

let consoleSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  restoreEnv();
  process.env.CONNECTION_HANDLE_SECRET = HANDLE_SECRET;
  delete process.env.OAUTH_STATE_SECRET;
  process.env.CONNECTOR_SECRET_KEY = generateDataKey();
  delete process.env.EGRESS_REDIRECT_ONLY_HOSTS;
  consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  for (const s of servers.splice(0)) {
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  restoreEnv();
  vi.restoreAllMocks();
});

describe('hostAllowed', () => {
  it('matches exact hosts and single-level wildcard subdomains', () => {
    expect(hostAllowed('api.example.com', ['api.example.com'])).toBe(true);
    expect(hostAllowed('API.EXAMPLE.COM', ['api.example.com'])).toBe(true);
    expect(hostAllowed('contoso.sharepoint.com', ['*.sharepoint.com'])).toBe(true);
    expect(hostAllowed('a.b.sharepoint.com', ['*.sharepoint.com'])).toBe(false);
    expect(hostAllowed('evilsharepoint.com', ['*.sharepoint.com'])).toBe(false);
  });
});

describe('createEgressForwarder', () => {
  it('injects secret-store credential onto outbound loopback upstream and never echoes it', async () => {
    const db = makeMemorySecretStore();
    const secretRef = await putSecret(db, 'org-1', SECRET_VALUE);

    let seenAuth: string | undefined;
    let seenCustom: string | undefined;
    let seenConnection: string | undefined;
    const upstream = await startUpstream((req, res) => {
      seenAuth = req.headers.authorization;
      seenCustom = req.headers['x-caller'] as string | undefined;
      seenConnection = req.headers['x-hop'] as string | undefined;
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'sid=nope' });
      res.end(JSON.stringify({ ok: true, echoed: false }));
    });

    const forwarder = createEgressForwarder({
      verifyRunAuth: (token) =>
        token === 'valid-run-jwt' ? { ok: true, claims: DEFAULT_CLAIMS } : { ok: false },
      authorizeConnection: () => true,
      resolveCredential: createSecretStoreCredentialResolver({
        db,
        resolveSecretRef: async (ctx: ConnectionAuthContext) =>
          ctx.connectionId === 'conn-1' && ctx.orgId === 'org-1'
            ? { orgId: 'org-1', secretRef }
            : null,
      }),
      limiter: new EgressLimiter(),
      policy: { allowLoopbackHttpForTests: true },
    });

    const result = await forwarder.forward(
      {
        connectionHandle: mintHandle(),
        requestingUserId: 'user-1',
        request: {
          method: 'GET',
          url: `${upstream.url}/v1/items`,
          headers: {
            authorization: 'Bearer caller-spoofed',
            'x-caller': 'ok',
            connection: 'keep-alive',
          },
        },
      },
      { authorization: 'Bearer valid-run-jwt' },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe(200);
      expect(result.headers['set-cookie']).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain(SECRET_VALUE);
    }
    expect(seenAuth).toBe(`Bearer ${SECRET_VALUE}`);
    expect(seenCustom).toBe('ok');
    expect(seenConnection).toBeUndefined();

    const logs = auditLines(consoleSpy);
    expect(logs.some((l) => l.msg === 'egress.decision' && l.allowed === true)).toBe(true);
    expect(JSON.stringify(logs)).not.toContain(SECRET_VALUE);
  });

  it('rejects missing, invalid, and throwing run auth without resolving credentials', async () => {
    const resolveCredential = vi.fn(async () => ({ value: SECRET_VALUE }));
    const authorizeConnection = vi.fn(() => true);
    const forwarder = createEgressForwarder({
      verifyRunAuth: (token) => {
        if (token === 'throw') throw new Error('boom');
        return { ok: false, reason: 'bad jwt' };
      },
      authorizeConnection,
      resolveCredential,
      limiter: new EgressLimiter(),
    });

    for (const auth of [undefined, 'Basic abc', 'Bearer bad', 'Bearer throw']) {
      const res = await forwarder.forward(
        {
          connectionHandle: mintHandle(),
          request: { method: 'GET', url: 'https://api.example.com/v1/x' },
        },
        auth !== undefined ? { authorization: auth } : undefined,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe('AUTHORIZATION_DENIED');
      expect(forwardStatusCode(res)).toBe(401);
    }
    expect(authorizeConnection).not.toHaveBeenCalled();
    expect(resolveCredential).not.toHaveBeenCalled();
  });

  it('rejects invalid, expired, and mismatched connection handles', async () => {
    const resolveCredential = vi.fn(async () => ({ value: SECRET_VALUE }));
    const forwarder = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => true,
      resolveCredential,
      limiter: new EgressLimiter(),
    });

    const cases: Array<[string, string, 'HANDLE_INVALID' | 'HANDLE_EXPIRED']> = [
      ['forged', 'bad.handle', 'HANDLE_INVALID'],
      ['expired', mintHandle({}, -10), 'HANDLE_EXPIRED'],
      ['wrong runId', mintHandle({ runId: 'run-other' }), 'HANDLE_INVALID'],
      ['wrong principal', mintHandle({ principalUserId: 'user-other' }), 'HANDLE_INVALID'],
      ['wrong org', mintHandle({ orgId: 'org-other' }), 'HANDLE_INVALID'],
      ['wrong assignment', mintHandle({ assignmentId: 'asg-other' }), 'HANDLE_INVALID'],
    ];

    for (const [label, handle, expectedCode] of cases) {
      const res = await forwarder.forward(
        {
          connectionHandle: handle,
          request: { method: 'GET', url: 'https://api.example.com/v1/x' },
        },
        { authorization: 'Bearer ok' },
      );
      expect(res.ok, label).toBe(false);
      if (!res.ok) expect(res.code, label).toBe(expectedCode);
    }

    const idMismatch = await forwarder.forward(
      {
        connectionHandle: mintHandle({ connectionId: 'conn-1' }),
        connectionId: 'conn-2',
        request: { method: 'GET', url: 'https://api.example.com/v1/x' },
      },
      { authorization: 'Bearer ok' },
    );
    expect(idMismatch).toMatchObject({ ok: false, code: 'HANDLE_INVALID' });
    expect(resolveCredential).not.toHaveBeenCalled();
  });

  it('enforces destination policy, non-HTTPS, loopback, metadata, redirect-only, and allow-lists', async () => {
    process.env.EGRESS_REDIRECT_ONLY_HOSTS = 'redirect.example.com';
    const resolveCredential = vi.fn(async () => ({ value: SECRET_VALUE }));
    const forwarder = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => true,
      resolveCredential,
      limiter: new EgressLimiter(),
      policy: {
        allowedHosts: ['api.example.com'],
        allowedMethods: ['GET'],
        allowedPathPatterns: ['/v1/.*'],
        destinationLookup: async (host) =>
          host === 'private.example.com' ? [{ address: '10.0.0.5' }] : [{ address: '93.184.216.34' }],
      },
    });

    const cases: Array<[string, string, string, string]> = [
      ['http scheme', 'GET', 'http://api.example.com/v1/a', 'UNSAFE_DESTINATION'],
      ['loopback default off', 'GET', 'https://127.0.0.1/v1/a', 'UNSAFE_DESTINATION'],
      ['localhost default off', 'GET', 'https://localhost/v1/a', 'UNSAFE_DESTINATION'],
      ['metadata host', 'GET', 'https://169.254.169.254/latest/meta-data', 'UNSAFE_DESTINATION'],
      ['private ip', 'GET', 'https://192.168.1.1/v1/a', 'UNSAFE_DESTINATION'],
      ['private dns', 'GET', 'https://private.example.com/v1/a', 'UNSAFE_DESTINATION'],
      ['url creds', 'GET', 'https://user:pass@api.example.com/v1/a', 'UNSAFE_DESTINATION'],
      ['redirect-only host', 'GET', 'https://redirect.example.com/v1/a', 'REDIRECT_ONLY_ORIGIN'],
      ['disallowed host', 'GET', 'https://evil.example.com/v1/a', 'POLICY_DENIED'],
      ['disallowed method', 'POST', 'https://api.example.com/v1/a', 'POLICY_DENIED'],
      ['disallowed path', 'GET', 'https://api.example.com/admin/secret', 'POLICY_DENIED'],
    ];

    for (const [label, method, url, code] of cases) {
      const res = await forwarder.forward(
        { connectionHandle: mintHandle(), request: { method, url } },
        { authorization: 'Bearer ok' },
      );
      expect(res, label).toMatchObject({ ok: false, code });
    }
    expect(resolveCredential).not.toHaveBeenCalled();
  });

  it('fails closed when authorizeConnection returns false or throws without resolving credentials', async () => {
    const resolveCredential = vi.fn(async () => ({ value: SECRET_VALUE }));
    const denied = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => false,
      resolveCredential,
      limiter: new EgressLimiter(),
    });
    const res1 = await denied.forward(
      { connectionHandle: mintHandle(), request: { method: 'GET', url: 'https://api.example.com/x' } },
      { authorization: 'Bearer ok' },
    );
    expect(res1).toMatchObject({ ok: false, code: 'USE_DENIED' });

    const throwing = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => {
        throw new Error(`authz failed ${SECRET_VALUE}`);
      },
      resolveCredential,
      limiter: new EgressLimiter(),
    });
    const res2 = await throwing.forward(
      { connectionHandle: mintHandle(), request: { method: 'GET', url: 'https://api.example.com/x' } },
      { authorization: 'Bearer ok' },
    );
    expect(res2).toMatchObject({ ok: false, code: 'AUTHORIZATION_DENIED' });
    expect(JSON.stringify(res2)).not.toContain(SECRET_VALUE);
    expect(resolveCredential).not.toHaveBeenCalled();
  });

  it('enforces concurrency/rate limits via EgressLimiter and releases slots on completion', async () => {
    const upstream = await startUpstream((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    const limiter = new EgressLimiter({
      assignmentConcurrent: 1,
      tenantConcurrent: 2,
      fleetConcurrent: 2,
      assignmentPerMinute: 2,
      tenantPerMinute: 2,
    });
    const forwarder = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => true,
      resolveCredential: () => ({ value: SECRET_VALUE }),
      limiter,
      policy: { allowLoopbackHttpForTests: true },
    });

    const args = {
      connectionHandle: mintHandle(),
      request: { method: 'GET', url: `${upstream.url}/ok` },
    };
    const r1 = await forwarder.forward(args, { authorization: 'Bearer ok' });
    const r2 = await forwarder.forward(args, { authorization: 'Bearer ok' });
    const r3 = await forwarder.forward(args, { authorization: 'Bearer ok' });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3).toMatchObject({ ok: false, code: 'LIMIT_EXCEEDED', retryable: true });
    expect(forwardStatusCode(r3)).toBe(429);
  });

  it('fails closed on upstream redirects and redacts secrets from fetch errors', async () => {
    const target = await startUpstream((_req, res) => {
      res.writeHead(200);
      res.end('should-not-follow');
    });
    const redirector = await startUpstream((_req, res) => {
      res.writeHead(302, { location: `${target.url}/secret` });
      res.end();
    });

    const forwarder = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => true,
      resolveCredential: () => ({ value: SECRET_VALUE }),
      limiter: new EgressLimiter(),
      policy: { allowLoopbackHttpForTests: true },
    });

    const redirRes = await forwarder.forward(
      { connectionHandle: mintHandle(), request: { method: 'GET', url: `${redirector.url}/go` } },
      { authorization: 'Bearer ok' },
    );
    expect(redirRes.ok).toBe(false);
    expect(JSON.stringify(redirRes)).not.toContain(SECRET_VALUE);

    const leakyFetch: typeof fetch = async () => {
      throw new Error(`upstream failed with bearer ${SECRET_VALUE}`);
    };
    const leakyForwarder = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => true,
      resolveCredential: () => ({ value: SECRET_VALUE }),
      limiter: new EgressLimiter(),
      fetchImpl: leakyFetch,
      policy: { allowLoopbackHttpForTests: true },
    });
    const errRes = await leakyForwarder.forward(
      { connectionHandle: mintHandle(), request: { method: 'GET', url: `${target.url}/x` } },
      { authorization: 'Bearer ok' },
    );
    expect(errRes).toMatchObject({ ok: false, code: 'UPSTREAM_UNREACHABLE' });
    expect(JSON.stringify(errRes)).not.toContain(SECRET_VALUE);
    expect(JSON.stringify(auditLines(consoleSpy))).not.toContain(SECRET_VALUE);
  });

  it('bounds upstream headers timeout, maxBodyBytes, and wraps binary bodies in base64 envelope', async () => {
    const slow = await startUpstream(() => {
      // Never respond within headersMs.
    });
    const big = await startUpstream((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('x'.repeat(2048));
    });
    const binBytes = Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x42]);
    const bin = await startUpstream((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(binBytes);
    });

    const forwarder = createEgressForwarder({
      verifyRunAuth: () => ({ ok: true, claims: DEFAULT_CLAIMS }),
      authorizeConnection: () => true,
      resolveCredential: () => ({ value: SECRET_VALUE }),
      limiter: new EgressLimiter(),
      policy: {
        allowLoopbackHttpForTests: true,
        headersMs: 120,
        bodyHardMs: 500,
        maxBodyBytes: 1024,
      },
    });

    const timeoutRes = await forwarder.forward(
      { connectionHandle: mintHandle(), request: { method: 'GET', url: `${slow.url}/slow` } },
      { authorization: 'Bearer ok' },
    );
    expect(timeoutRes).toMatchObject({ ok: false, code: 'UPSTREAM_TIMEOUT', retryable: true });
    expect(forwardStatusCode(timeoutRes)).toBe(504);

    const bigRes = await forwarder.forward(
      { connectionHandle: mintHandle(), request: { method: 'GET', url: `${big.url}/big` } },
      { authorization: 'Bearer ok' },
    );
    expect(bigRes).toMatchObject({ ok: false, code: 'UPSTREAM_TOO_LARGE', retryable: false });

    const binRes = await forwarder.forward(
      { connectionHandle: mintHandle(), request: { method: 'GET', url: `${bin.url}/bin` } },
      { authorization: 'Bearer ok' },
    );
    expect(binRes.ok).toBe(true);
    if (binRes.ok) {
      expect(binRes.binary).toEqual({ mediaType: 'application/octet-stream' });
      const envelope = JSON.parse(binRes.body) as {
        binary: boolean;
        encoding: string;
        mediaType: string;
        data: string;
      };
      expect(envelope.binary).toBe(true);
      expect(envelope.encoding).toBe('base64');
      expect(Buffer.from(envelope.data, 'base64').equals(binBytes)).toBe(true);
    }
  });
});
