import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_EGRESS_GATEWAY_URL,
  deriveGatewayTimeoutMs,
  makeHttpEgressClient,
  type EgressClient,
  type EgressForwardArgs,
  type ProviderRequest,
} from './egress-client.js';

type CapturedRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: string;
};

type TestServer = {
  baseUrl: string;
  requests: CapturedRequest[];
  close: () => Promise<void>;
};

const servers: TestServer[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

async function startServer(
  handler: (req: CapturedRequest, res: ServerResponse) => void | Promise<void>,
): Promise<TestServer> {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    res.on('error', () => {});
    void (async () => {
      try {
        let raw = '';
        for await (const chunk of req) raw += chunk as Buffer;
        const recorded: CapturedRequest = {
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body: raw,
        };
        requests.push(recorded);
        await handler(recorded, res);
      } catch {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  const handle: TestServer = {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  servers.push(handle);
  return handle;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

/** Send a response later without keeping the test process alive. */
function later(ms: number, fn: () => void): void {
  const timer = setTimeout(() => {
    try {
      fn();
    } catch {
      // The client may already have aborted and closed the socket.
    }
  }, ms);
  timer.unref();
}

async function withEnv<T>(
  vars: Record<string, string | undefined>,
  fn: () => T | Promise<T>,
): Promise<T> {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key];
    const value = vars[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(vars)) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const REQUEST: ProviderRequest = {
  method: 'POST',
  url: 'https://api.example.com/v1/items',
  headers: { 'content-type': 'application/json', accept: 'application/json' },
  body: '{"a":1}',
};

function args(overrides: Partial<EgressForwardArgs> = {}): EgressForwardArgs {
  return {
    connectionHandle: 'signed-connection-handle',
    requestingUserId: 'user-1',
    request: REQUEST,
    ...overrides,
  };
}

describe('makeHttpEgressClient', () => {
  it('POSTs the forward request with the run JWT and relays the typed success envelope', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, {
        ok: true,
        status: 200,
        body: '{"messages":[]}',
        headers: { 'content-type': 'application/json' },
      }),
    );
    const client: EgressClient = makeHttpEgressClient({
      runJwt: 'egress-jwt',
      baseUrl: `${server.baseUrl}/base/`,
    });

    const result = await client.forward(args());

    expect(result).toEqual({
      ok: true,
      status: 200,
      body: '{"messages":[]}',
      headers: { 'content-type': 'application/json' },
    });
    expect(server.requests).toHaveLength(1);
    const request = server.requests[0]!;
    expect(request.method).toBe('POST');
    expect(request.url).toBe('/base/v1/egress/forward');
    expect(request.headers.authorization).toBe('Bearer egress-jwt');
    expect(request.headers['content-type']).toBe('application/json');
    expect(JSON.parse(request.body)).toEqual(args());
  });

  it('relays a binary success envelope unchanged', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, {
        ok: true,
        status: 206,
        body: 'aGVsbG8=',
        binary: { mediaType: 'image/png' },
      }),
    );
    const client = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: server.baseUrl });

    await expect(client.forward(args())).resolves.toEqual({
      ok: true,
      status: 206,
      body: 'aGVsbG8=',
      binary: { mediaType: 'image/png' },
    });
  });

  it('accepts a success envelope without status and keeps a non-JSON success body as raw text', async () => {
    const envelopeServer = await startServer((_req, res) =>
      sendJson(res, 200, { ok: true, body: '{"items":[1,2]}' }),
    );
    const envelopeClient = makeHttpEgressClient({
      runJwt: 'jwt',
      baseUrl: envelopeServer.baseUrl,
    });
    await expect(envelopeClient.forward(args())).resolves.toEqual({
      ok: true,
      status: 200,
      body: '{"items":[1,2]}',
    });

    const rawServer = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('plain upstream body');
    });
    const rawClient = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: rawServer.baseUrl });
    await expect(rawClient.forward(args())).resolves.toEqual({
      ok: true,
      status: 200,
      body: 'plain upstream body',
    });
  });

  it('serializes only the documented forward fields and never raw credentials', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, { ok: true, status: 200, body: 'ok' }),
    );
    const client = makeHttpEgressClient({ runJwt: 'egress-jwt', baseUrl: server.baseUrl });
    const unsafeArgs = {
      connectionId: 'conn-1',
      requestingUserId: 'user-1',
      request: REQUEST,
      credential: 'raw-credential-secret',
      accessToken: 'raw-access-token',
      secret: 'raw-secret',
    } as unknown as EgressForwardArgs;

    const result = await client.forward(unsafeArgs);

    expect(result).toEqual({ ok: true, status: 200, body: 'ok' });
    const request = server.requests[0]!;
    expect(JSON.parse(request.body)).toEqual({
      connectionId: 'conn-1',
      requestingUserId: 'user-1',
      request: REQUEST,
    });
    expect(request.body).not.toContain('raw-credential-secret');
    expect(request.body).not.toContain('raw-access-token');
    expect(request.body).not.toContain('raw-secret');
    const authLikeHeaders = Object.keys(request.headers).filter((name) =>
      /auth|token|credential|secret/i.test(name),
    );
    expect(authLikeHeaders).toEqual(['authorization']);
    expect(request.headers.authorization).toBe('Bearer egress-jwt');
  });

  it('relays a typed gateway error envelope from a 5xx response', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 504, {
        ok: false,
        code: 'UPSTREAM_TIMEOUT',
        reason: 'upstream timed out',
        retryable: true,
      }),
    );
    const client = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: server.baseUrl });

    await expect(client.forward(args())).resolves.toEqual({
      ok: false,
      code: 'UPSTREAM_TIMEOUT',
      reason: 'upstream timed out',
      retryable: true,
    });
  });

  it('returns a structured HTTP_<status> error for non-JSON 5xx bodies and truncates the reason', async () => {
    const shortServer = await startServer((_req, res) => {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('service unavailable');
    });
    const shortClient = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: shortServer.baseUrl });
    await expect(shortClient.forward(args())).resolves.toEqual({
      ok: false,
      code: 'HTTP_503',
      reason: 'service unavailable',
    });

    const longBody = 'x'.repeat(900);
    const longServer = await startServer((_req, res) => {
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(longBody);
    });
    const longClient = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: longServer.baseUrl });
    const longResult = await longClient.forward(args());
    expect(longResult.ok).toBe(false);
    if (!longResult.ok) {
      expect(longResult.code).toBe('HTTP_502');
      expect(longResult.reason).toBe(longBody.slice(0, 500));
    }
  });

  it('rejects malformed gateway envelopes as structured errors', async () => {
    const cases: string[] = [
      '{"ok":true}',
      '{"ok":true,"status":200,"body":123}',
      '{"ok":true,"status":200,"body":"x","headers":{"a":1}}',
      '{"ok":true,"status":200,"body":"x","binary":{"mediaType":5}}',
      '{"ok":true,"status":200,"body":"x","binary":{"mediaType":null,"extra":1}}',
      '{"ok":"yes","body":"x"}',
      '{"ok":false,"code":"X"}',
      '{"ok":false,"reason":"why"}',
      '{"ok":false,"code":"X","reason":"why","retryable":"yes"}',
    ];
    for (const body of cases) {
      const server = await startServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(body);
      });
      const client = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: server.baseUrl });

      const result = await client.forward(args());

      expect(result.ok, body).toBe(false);
      if (!result.ok) {
        expect(result.code, body).toBe('GATEWAY_MALFORMED');
        expect(result.reason, body).toContain('malformed result envelope');
      }
    }
  });

  it('does not trust a success envelope carried by a non-2xx HTTP status', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 500, { ok: true, status: 200, body: 'lying envelope' }),
    );
    const client = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: server.baseUrl });

    const result = await client.forward(args());

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('HTTP_500');
      expect(result.reason).toContain('lying envelope');
    }
  });

  it('returns a structured error for malformed JSON on an error status', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(500, { 'content-type': 'text/html' });
      res.end('<html>bad gateway</html>');
    });
    const client = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: server.baseUrl });

    await expect(client.forward(args())).resolves.toEqual({
      ok: false,
      code: 'HTTP_500',
      reason: '<html>bad gateway</html>',
    });
  });

  it('times out a hung gateway with GATEWAY_TIMEOUT', async () => {
    const server = await startServer((_req, res) => {
      later(1_000, () => sendJson(res, 200, { ok: true, status: 200, body: 'late' }));
    });
    const client = makeHttpEgressClient({
      runJwt: 'jwt',
      baseUrl: server.baseUrl,
      timeoutMs: 40,
    });

    const startedAt = Date.now();
    const result = await client.forward(args());
    const elapsedMs = Date.now() - startedAt;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('GATEWAY_TIMEOUT');
      expect(result.retryable).toBe(true);
      expect(result.reason).toContain('timed out after 40ms');
    }
    expect(elapsedMs).toBeLessThan(800);
  });

  it('times out a stalled response body with GATEWAY_TIMEOUT', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"ok":true');
      later(1_000, () => res.end('}'));
    });
    const client = makeHttpEgressClient({
      runJwt: 'jwt',
      baseUrl: server.baseUrl,
      timeoutMs: 40,
    });

    const result = await client.forward(args());

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('GATEWAY_TIMEOUT');
    }
  });

  it('derives the default timeout from the same env the gateway reads', async () => {
    expect(deriveGatewayTimeoutMs({})).toBe(135_000);
    expect(
      deriveGatewayTimeoutMs({
        EGRESS_UPSTREAM_BODY_HARD_MS: '1000',
        EGRESS_UPSTREAM_HEADERS_MS: '200',
        EGRESS_GATEWAY_TIMEOUT_MARGIN_MS: '50',
      }),
    ).toBe(1_250);
    expect(
      deriveGatewayTimeoutMs({
        EGRESS_UPSTREAM_BODY_HARD_MS: 'abc',
        EGRESS_UPSTREAM_HEADERS_MS: '-5',
        EGRESS_GATEWAY_TIMEOUT_MARGIN_MS: '0',
      }),
    ).toBe(135_000);

    const server = await startServer((_req, res) => {
      later(300, () => sendJson(res, 200, { ok: true, status: 200, body: 'late' }));
    });
    const client = await withEnv(
      {
        EGRESS_UPSTREAM_BODY_HARD_MS: '30',
        EGRESS_UPSTREAM_HEADERS_MS: '10',
        EGRESS_GATEWAY_TIMEOUT_MARGIN_MS: '10',
      },
      () => makeHttpEgressClient({ runJwt: 'jwt', baseUrl: server.baseUrl }),
    );

    // Env is restored before the request: the derived bound was fixed at construction.
    const result = await client.forward(args());

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('GATEWAY_TIMEOUT');
      expect(result.reason).toContain('timed out after 50ms');
    }
  });

  it('returns GATEWAY_UNREACHABLE when the gateway is down', async () => {
    const dead = await startServer((_req, res) =>
      sendJson(res, 200, { ok: true, status: 200, body: 'ok' }),
    );
    await dead.close();
    const client = makeHttpEgressClient({
      runJwt: 'jwt',
      baseUrl: dead.baseUrl,
      timeoutMs: 500,
    });

    const result = await client.forward(args());

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('GATEWAY_UNREACHABLE');
      expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  it('refuses redirects and never follows the Location header', async () => {
    let redirectTargetHits = 0;
    let serverBaseUrl = '';
    const server = await startServer((request, res) => {
      if (request.url === '/elsewhere') {
        redirectTargetHits += 1;
        sendJson(res, 200, { ok: true, status: 200, body: 'followed' });
        return;
      }
      res.writeHead(302, { location: `${serverBaseUrl}/elsewhere` });
      res.end();
    });
    serverBaseUrl = server.baseUrl;
    const client = makeHttpEgressClient({ runJwt: 'jwt', baseUrl: server.baseUrl });

    const result = await client.forward(args());

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('GATEWAY_UNREACHABLE');
    }
    expect(redirectTargetHits).toBe(0);
    expect(server.requests).toHaveLength(1);
  });
});

describe('makeHttpEgressClient destination safety', () => {
  it('rejects plain HTTP gateway URLs outside loopback', () => {
    for (const baseUrl of [
      'http://egress-gateway:8090',
      'http://evil.example:8090',
      'http://10.0.0.5:8090',
      'http://egress-gateway:8090/v1',
    ]) {
      expect(() => makeHttpEgressClient({ runJwt: 'jwt', baseUrl }), baseUrl).toThrow(
        /https outside loopback/,
      );
    }
  });

  it('accepts HTTPS gateway URLs and loopback HTTP URLs', () => {
    for (const baseUrl of [
      'https://egress-gateway:8090',
      'https://egress.internal/base',
      'http://localhost:8090',
      'http://127.0.0.1:8090',
      'http://[::1]:8090',
    ]) {
      expect(() => makeHttpEgressClient({ runJwt: 'jwt', baseUrl }), baseUrl).not.toThrow();
    }
  });

  it('rejects non-http(s) schemes, URL credentials, query strings and fragments', () => {
    expect(() => makeHttpEgressClient({ runJwt: 'jwt', baseUrl: 'not a url' })).toThrow(
      /not a URL/,
    );
    for (const baseUrl of ['ftp://egress-gateway:8090', 'file:///etc/passwd']) {
      expect(() => makeHttpEgressClient({ runJwt: 'jwt', baseUrl }), baseUrl).toThrow(
        /must be http\(s\)/,
      );
    }
    expect(() =>
      makeHttpEgressClient({ runJwt: 'jwt', baseUrl: 'https://user:pass@egress-gateway:8090' }),
    ).toThrow(/URL credentials/);
    for (const baseUrl of [
      'https://egress-gateway:8090/?x=1',
      'https://egress-gateway:8090/#frag',
      'https://egress-gateway:8090/?',
      'https://egress-gateway:8090/#',
    ]) {
      expect(() => makeHttpEgressClient({ runJwt: 'jwt', baseUrl }), baseUrl).toThrow(
        /query or fragment/,
      );
    }
  });

  it('defaults to the HTTPS gateway URL and reads EGRESS_GATEWAY_URL when set', async () => {
    expect(DEFAULT_EGRESS_GATEWAY_URL).toBe('https://egress-gateway:8090');

    await withEnv({ EGRESS_GATEWAY_URL: undefined }, async () => {
      let seenUrl = '';
      let seenInit: RequestInit | undefined;
      const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
        seenUrl =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        seenInit = init;
        return new Response(JSON.stringify({ ok: true, status: 200, body: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const client = makeHttpEgressClient({ runJwt: 'jwt', fetchImpl });
      const result = await client.forward(args());

      expect(result).toEqual({ ok: true, status: 200, body: 'ok' });
      expect(seenUrl).toBe('https://egress-gateway:8090/v1/egress/forward');
      expect(seenInit?.method).toBe('POST');
      expect(seenInit?.redirect).toBe('error');
      expect(seenInit?.signal).toBeInstanceOf(AbortSignal);
    });

    await withEnv({ EGRESS_GATEWAY_URL: 'http://evil.example:8090' }, () => {
      expect(() => makeHttpEgressClient({ runJwt: 'jwt' })).toThrow(/https outside loopback/);
    });

    const server = await startServer((_req, res) =>
      sendJson(res, 200, { ok: true, status: 200, body: 'via-env' }),
    );
    const envClient = await withEnv({ EGRESS_GATEWAY_URL: server.baseUrl }, () =>
      makeHttpEgressClient({ runJwt: 'jwt' }),
    );
    await expect(envClient.forward(args())).resolves.toEqual({
      ok: true,
      status: 200,
      body: 'via-env',
    });
  });

  it('validates timeoutMs', () => {
    for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        () =>
          makeHttpEgressClient({
            runJwt: 'jwt',
            baseUrl: 'https://egress-gateway:8090',
            timeoutMs,
          }),
        String(timeoutMs),
      ).toThrow(/timeoutMs/);
    }
  });
});

function readRunnerSource(fileName: string): string {
  let dir = process.cwd();
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = resolve(dir, 'apps/agent-runner/src', fileName);
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`could not locate apps/agent-runner/src/${fileName}`);
}

describe('egress-client source hygiene', () => {
  it('has no imports at all, and therefore no proprietary SDK or private-scope imports', () => {
    const source = readRunnerSource('egress-client.ts');
    const imports = [...source.matchAll(/^\s*import\b.*$/gm)].map((match) => match[0]);
    expect(imports).toEqual([]);
    expect(source).not.toMatch(
      /@anthropic-ai|claude-agent-sdk|@modelcontextprotocol|@headways-[a-z0-9-]+\//i,
    );
  });
});
