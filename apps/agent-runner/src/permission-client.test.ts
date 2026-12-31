import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  makeCanUseTool,
  type PermissionCheckArgs as RunnerPermissionCheckArgs,
  type PermissionClient as RunnerPermissionClient,
  type PermissionResponse as RunnerPermissionResponse,
} from './open-runner-tool-turn.js';
import {
  asRunnerPermissionChecker,
  createHttpPermissionClient,
  DEFAULT_PERMISSION_TIMEOUT_MS,
  type PermissionCheckArgs,
  type PermissionClient,
  type PermissionResponse,
} from './permission-client.js';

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

const ARGS: PermissionCheckArgs = {
  toolName: 'Read',
  input: { file_path: '/tmp/example.txt' },
  toolCallSeq: 7,
};

describe('createHttpPermissionClient', () => {
  it('POSTs the check to the run-scoped endpoint, authenticates with the run JWT, and returns the verdict', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, {
        behavior: 'allow',
        updatedInput: { file_path: '/tmp/ok.txt' },
        message: 'allowed',
        actionCardKind: 'tool_approval',
        ignoredExtraField: 'not-forwarded',
      }),
    );
    const client = createHttpPermissionClient({
      baseUrl: `${server.baseUrl}/api/`,
      runJwt: 'run-jwt-123',
    });

    const verdict = await client.check('run/with space', ARGS);

    expect(verdict).toEqual({
      behavior: 'allow',
      updatedInput: { file_path: '/tmp/ok.txt' },
      message: 'allowed',
      actionCardKind: 'tool_approval',
    });
    expect(server.requests).toHaveLength(1);
    const request = server.requests[0]!;
    expect(request.method).toBe('POST');
    expect(request.url).toBe('/api/v1/workspace/runs/run%2Fwith%20space/permission-check');
    expect(request.headers.authorization).toBe('Bearer run-jwt-123');
    expect(request.headers['content-type']).toBe('application/json');
    expect(JSON.parse(request.body)).toEqual(ARGS);
  });

  it('relays a deny verdict with its message', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, { behavior: 'deny', message: 'blocked by policy' }),
    );
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });

    await expect(client.check('run-1', ARGS)).resolves.toEqual({
      behavior: 'deny',
      message: 'blocked by policy',
    });
  });

  it('relays an ask verdict with its action-card hint and null optional fields', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, {
        behavior: 'ask',
        actionCardKind: 'tool_approval',
        message: null,
        updatedInput: null,
      }),
    );
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });

    await expect(client.check('run-1', ARGS)).resolves.toEqual({
      behavior: 'ask',
      actionCardKind: 'tool_approval',
      message: null,
      updatedInput: null,
    });
  });

  it('sends deterministic (runId, toolCallSeq) requests so API-side idempotency replays identically', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, { behavior: 'deny', message: 'nope' }),
    );
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });
    const args: PermissionCheckArgs = {
      toolName: 'Bash',
      input: { command: 'ls' },
      toolCallSeq: 3,
    };

    const first = await client.check('run-1', args);
    const second = await client.check('run-1', { ...args });

    expect(first).toEqual(second);
    expect(server.requests).toHaveLength(2);
    expect(server.requests[0]!.body).toBe(server.requests[1]!.body);
    expect(JSON.parse(server.requests[0]!.body)).toEqual({
      toolName: 'Bash',
      input: { command: 'ls' },
      toolCallSeq: 3,
    });
  });

  it('fails closed (deny) on every malformed or unexpected verdict payload and never returns allow', async () => {
    const cases: Array<{ label: string; body: string; expectMessage: string }> = [
      { label: 'invalid JSON', body: '{not json', expectMessage: 'malformed JSON' },
      { label: 'null payload', body: 'null', expectMessage: 'invalid verdict' },
      { label: 'array payload', body: '[]', expectMessage: 'invalid verdict' },
      { label: 'string payload', body: '"allow"', expectMessage: 'invalid verdict' },
      { label: 'missing behavior', body: '{}', expectMessage: 'invalid verdict' },
      {
        label: 'unexpected behavior',
        body: '{"behavior":"maybe"}',
        expectMessage: 'invalid verdict',
      },
      {
        label: 'unexpected behavior spelling',
        body: '{"behavior":"permit"}',
        expectMessage: 'invalid verdict',
      },
      {
        label: 'non-object updatedInput',
        body: '{"behavior":"allow","updatedInput":["not","an","object"]}',
        expectMessage: 'invalid updatedInput',
      },
      {
        label: 'non-string message',
        body: '{"behavior":"allow","message":42}',
        expectMessage: 'invalid message',
      },
      {
        label: 'non-string actionCardKind',
        body: '{"behavior":"ask","actionCardKind":false}',
        expectMessage: 'invalid actionCardKind',
      },
    ];

    for (const testCase of cases) {
      const server = await startServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(testCase.body);
      });
      const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });

      const verdict = await client.check('run-1', ARGS);

      expect(verdict.behavior, testCase.label).toBe('deny');
      expect(verdict.message, testCase.label).toContain(testCase.expectMessage);
      expect(verdict.updatedInput, testCase.label).toBeUndefined();
    }
  });

  it('fails closed on 4xx and 5xx responses even when the error body claims allow', async () => {
    for (const status of [400, 401, 403, 404, 409, 429, 500, 502, 503]) {
      const server = await startServer((_req, res) =>
        sendJson(res, status, { behavior: 'allow', updatedInput: { injected: true } }),
      );
      const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });

      const verdict = await client.check('run-1', ARGS);

      expect(verdict.behavior, `HTTP ${status}`).toBe('deny');
      expect(verdict.message, `HTTP ${status}`).toContain(`HTTP ${status}`);
      expect(verdict.updatedInput, `HTTP ${status}`).toBeUndefined();
    }
  });

  it('fails closed on timeout and bounds the wait', async () => {
    const server = await startServer((_req, res) => {
      later(1_000, () => sendJson(res, 200, { behavior: 'allow' }));
    });
    const client = createHttpPermissionClient({
      baseUrl: server.baseUrl,
      runJwt: 'jwt',
      timeoutMs: 40,
    });

    const startedAt = Date.now();
    const verdict = await client.check('run-1', ARGS);
    const elapsedMs = Date.now() - startedAt;

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('timed out after 40ms');
    expect(elapsedMs).toBeLessThan(800);
  });

  it('fails closed on timeout while the response body is stalled', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"behavior":');
      later(1_000, () => res.end('"allow"}'));
    });
    const client = createHttpPermissionClient({
      baseUrl: server.baseUrl,
      runJwt: 'jwt',
      timeoutMs: 40,
    });

    const verdict = await client.check('run-1', ARGS);

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('timed out after 40ms');
  });

  it('fails closed when the caller aborts, without waiting for the timeout', async () => {
    const server = await startServer((_req, res) => {
      later(1_000, () => sendJson(res, 200, { behavior: 'allow' }));
    });
    const client = createHttpPermissionClient({
      baseUrl: server.baseUrl,
      runJwt: 'jwt',
      timeoutMs: 5_000,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30);
    timer.unref();

    const verdict = await client.check('run-1', ARGS, controller.signal);

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('aborted');
  });

  it('fails closed for an already-aborted caller signal', async () => {
    const server = await startServer((_req, res) => sendJson(res, 200, { behavior: 'allow' }));
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });

    const verdict = await client.check('run-1', ARGS, AbortSignal.abort());

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('aborted');
  });

  it('refuses redirects and never follows the Location header', async () => {
    let redirectTargetHits = 0;
    let serverBaseUrl = '';
    const server = await startServer((request, res) => {
      if (request.url === '/elsewhere') {
        redirectTargetHits += 1;
        sendJson(res, 200, { behavior: 'allow' });
        return;
      }
      res.writeHead(302, { location: `${serverBaseUrl}/elsewhere` });
      res.end();
    });
    serverBaseUrl = server.baseUrl;
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });

    const verdict = await client.check('run-1', ARGS);

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('unreachable');
    expect(redirectTargetHits).toBe(0);
    expect(server.requests).toHaveLength(1);
  });

  it('fails closed when the permission gate is unreachable', async () => {
    const dead = await startServer((_req, res) => sendJson(res, 200, { behavior: 'allow' }));
    await dead.close();
    const client = createHttpPermissionClient({
      baseUrl: dead.baseUrl,
      runJwt: 'jwt',
      timeoutMs: 500,
    });

    const verdict = await client.check('run-1', ARGS);

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('unreachable');
  });

  it('fails closed for an empty run id without touching the network', async () => {
    const server = await startServer((_req, res) => sendJson(res, 200, { behavior: 'allow' }));
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });

    const verdict = await client.check('', ARGS);

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('no run');
    expect(server.requests).toHaveLength(0);
  });
});

describe('createHttpPermissionClient destination safety', () => {
  it('rejects plain HTTP permission endpoints outside loopback', () => {
    for (const baseUrl of [
      'http://api.example.com',
      'http://api.example.com/v1',
      'http://10.1.2.3:8080',
      'http://api.internal:3000',
    ]) {
      expect(() => createHttpPermissionClient({ baseUrl, runJwt: 'jwt' }), baseUrl).toThrow(
        /https outside loopback/,
      );
    }
  });

  it('accepts HTTPS endpoints and loopback HTTP endpoints', () => {
    for (const baseUrl of [
      'https://api.example.com',
      'https://api.example.com/base/',
      'http://localhost:4000',
      'http://127.0.0.1:4000',
      'http://[::1]:4000',
    ]) {
      expect(() => createHttpPermissionClient({ baseUrl, runJwt: 'jwt' }), baseUrl).not.toThrow();
    }
  });

  it('rejects non-http(s) schemes, URL credentials, query strings and fragments', () => {
    expect(() => createHttpPermissionClient({ baseUrl: 'not a url', runJwt: 'jwt' })).toThrow(
      /not a URL/,
    );
    for (const baseUrl of ['ftp://api.example.com', 'file:///etc/passwd', 'ws://api.example.com']) {
      expect(() => createHttpPermissionClient({ baseUrl, runJwt: 'jwt' }), baseUrl).toThrow(
        /must be http\(s\)/,
      );
    }
    expect(() =>
      createHttpPermissionClient({ baseUrl: 'https://user:pass@api.example.com', runJwt: 'jwt' }),
    ).toThrow(/URL credentials/);
    for (const baseUrl of [
      'https://api.example.com/?tenant=1',
      'https://api.example.com/#frag',
      'https://api.example.com/?',
      'https://api.example.com/#',
    ]) {
      expect(() => createHttpPermissionClient({ baseUrl, runJwt: 'jwt' }), baseUrl).toThrow(
        /query or fragment/,
      );
    }
  });

  it('validates timeoutMs and exposes a bounded default', () => {
    expect(DEFAULT_PERMISSION_TIMEOUT_MS).toBeGreaterThan(0);
    for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        () =>
          createHttpPermissionClient({
            baseUrl: 'https://api.example.com',
            runJwt: 'jwt',
            timeoutMs,
          }),
        String(timeoutMs),
      ).toThrow(/timeoutMs/);
    }
  });
});

describe('asRunnerPermissionChecker', () => {
  it('binds the client to one run and is assignable to the runner PermissionClient', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, { behavior: 'allow', updatedInput: { ok: true } }),
    );
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });
    const checker: RunnerPermissionClient = asRunnerPermissionChecker(client, 'run-42');

    const verdict = await checker.check('run-42', ARGS);

    expect(verdict).toEqual({ behavior: 'allow', updatedInput: { ok: true } });
    expect(server.requests[0]!.url).toBe('/v1/workspace/runs/run-42/permission-check');
  });

  it('keeps its permission types assignable in both directions with open-runner-tool-turn', () => {
    const client = createHttpPermissionClient({
      baseUrl: 'https://api.example.com',
      runJwt: 'jwt',
    });
    const checker = asRunnerPermissionChecker(client, 'run-1');
    const asRunnerClient: RunnerPermissionClient = checker;
    const asOwnClient: PermissionClient = asRunnerClient;
    const asRunnerArgs: RunnerPermissionCheckArgs = ARGS;
    const asOwnArgs: PermissionCheckArgs = asRunnerArgs;
    const asRunnerVerdict: RunnerPermissionResponse = { behavior: 'deny', message: 'no' };
    const asOwnVerdict: PermissionResponse = asRunnerVerdict;

    expect(typeof asOwnClient.check).toBe('function');
    expect(asOwnArgs).toEqual(ARGS);
    expect(asOwnVerdict).toEqual({ behavior: 'deny', message: 'no' });
  });

  it('fails closed without a network request when asked to check another run', async () => {
    const server = await startServer((_req, res) => sendJson(res, 200, { behavior: 'allow' }));
    const checker = asRunnerPermissionChecker(
      createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' }),
      'run-42',
    );

    const verdict = await checker.check('run-99', ARGS);

    expect(verdict.behavior).toBe('deny');
    expect(verdict.message).toContain('different run');
    expect(server.requests).toHaveLength(0);
  });

  it('rejects an empty run id', () => {
    const client = createHttpPermissionClient({
      baseUrl: 'https://api.example.com',
      runJwt: 'jwt',
    });
    expect(() => asRunnerPermissionChecker(client, '')).toThrow(/run id/);
  });

  it('composes with open-runner makeCanUseTool over a real loopback server', async () => {
    const server = await startServer((_req, res) =>
      sendJson(res, 200, {
        behavior: 'allow',
        updatedInput: { file_path: '/tmp/demo.txt' },
      }),
    );
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });
    const canUseTool = makeCanUseTool({
      runId: 'run-42',
      client: asRunnerPermissionChecker(client, 'run-42'),
    });

    const result = await canUseTool('Read', { file_path: '/elsewhere' });

    expect(result).toEqual({
      behavior: 'allow',
      updatedInput: { file_path: '/tmp/demo.txt' },
    });
    expect(JSON.parse(server.requests[0]!.body)).toEqual({
      toolName: 'Read',
      input: { file_path: '/elsewhere' },
      toolCallSeq: 1,
    });
  });

  it('surfaces a fail-closed denial through makeCanUseTool when the gate errors', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"behavior":"allow"}');
    });
    const client = createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'jwt' });
    const canUseTool = makeCanUseTool({
      runId: 'run-42',
      client: asRunnerPermissionChecker(client, 'run-42'),
    });

    const result = await canUseTool('Read', { file_path: '/elsewhere' });

    expect(result.behavior).toBe('deny');
    expect(result.message).toContain('HTTP 500');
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

describe('permission-client source hygiene', () => {
  it('has no imports at all, and therefore no proprietary SDK or private-scope imports', () => {
    const source = readRunnerSource('permission-client.ts');
    const imports = [...source.matchAll(/^\s*import\b.*$/gm)].map((match) => match[0]);
    expect(imports).toEqual([]);
    expect(source).not.toMatch(
      /@anthropic-ai|claude-agent-sdk|@modelcontextprotocol|@headways-[a-z0-9-]+\//i,
    );
  });
});
