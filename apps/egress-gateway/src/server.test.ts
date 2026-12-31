import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import {
  mintEgressProxyTicket,
  type EgressProxyTicketClaims,
} from '../../../packages/auth/src/egress-proxy-ticket.js';
import { mintConnectionHandle } from '../../../packages/auth/src/connection-handle.js';
import { makeHttpEgressClient } from '../../agent-runner/src/egress-client.js';
import {
  __resetAllowListCache,
  configureAllowListStore,
  getAllowedHosts,
  isHostAllowed,
  STATIC_ALLOWED_HOSTS,
  type AllowListStore,
} from './allow-list.js';
import { EgressLimiter } from './agent-run-limits.js';
import { createEgressForwarder } from './forward.js';
import {
  createCoreEgressGatewayServer,
  type CoreEgressGatewayListenOptions,
  type CoreEgressGatewayServer,
  type CoreEgressGatewayServerOptions,
} from './server.js';

const SECRET = 'test-egress-server-secret';

const ORIGINAL_ENV = {
  CONNECTION_HANDLE_SECRET: process.env.CONNECTION_HANDLE_SECRET,
  OAUTH_STATE_SECRET: process.env.OAUTH_STATE_SECRET,
};

function restoreSecretEnv(): void {
  for (const key of ['CONNECTION_HANDLE_SECRET', 'OAUTH_STATE_SECRET'] as const) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const gateways: CoreEgressGatewayServer[] = [];
const servers: net.Server[] = [];
const sockets: net.Socket[] = [];

function remember(socket: net.Socket): void {
  sockets.push(socket);
  socket.once('close', () => {
    const index = sockets.indexOf(socket);
    if (index >= 0) sockets.splice(index, 1);
  });
}

function track(server: net.Server): void {
  servers.push(server);
  server.on('connection', (socket: net.Socket) => {
    socket.on('error', () => {});
    remember(socket);
  });
}

function listen(server: net.Server): Promise<number> {
  track(server);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as net.AddressInfo).port);
    });
  });
}

function closeServer(server: net.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function createGateway(options: CoreEgressGatewayServerOptions = {}): CoreEgressGatewayServer {
  const gateway = createCoreEgressGatewayServer(options);
  gateways.push(gateway);
  return gateway;
}

async function startGateway(
  options: CoreEgressGatewayServerOptions = {},
  listenOptions: CoreEgressGatewayListenOptions = { host: '127.0.0.1', port: 0 },
): Promise<{ gateway: CoreEgressGatewayServer; host: string; port: number }> {
  const gateway = createGateway(options);
  const address = await gateway.start(listenOptions);
  return { gateway, ...address };
}

async function loopbackEcho(): Promise<number> {
  const echo = net.createServer((socket) => {
    socket.pipe(socket);
  });
  return listen(echo);
}

type HttpResult = {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
};

function request(port: number, method: string, path: string): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode ?? 0, headers: res.headers, body });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function connectThrough(
  proxyPort: number,
  target: string,
  headers: Record<string, string> = {},
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: proxyPort,
      method: 'CONNECT',
      path: target,
      headers,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode === 200) {
        socket.on('error', () => {});
        remember(socket);
        resolve(socket);
      } else {
        socket.destroy();
        reject(
          Object.assign(new Error(`status ${res.statusCode}`), { statusCode: res.statusCode }),
        );
      }
    });
    req.on('error', reject);
    req.end();
  });
}

function readExact(socket: net.Socket, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      received += chunk.length;
      if (received >= length) {
        cleanup();
        resolve(Buffer.concat(chunks));
      }
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('socket closed before the expected bytes arrived'));
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

function waitForClose(socket: net.Socket, timeoutMs = 3_000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (socket.destroyed) {
      resolve();
      return;
    }
    const onClose = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      socket.off('close', onClose);
      reject(new Error('expected the socket to close'));
    }, timeoutMs);
    socket.once('close', onClose);
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs = 3_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for promise')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function expectConnectionRefused(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      reject(new Error('expected the closed listener to refuse connections'));
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      socket.destroy();
      if (error.code === 'ECONNREFUSED') resolve();
      else reject(error);
    });
  });
}

function mint(
  claims: EgressProxyTicketClaims,
  opts: { secret?: string; ttlSec?: number; now?: number } = {},
): string {
  return mintEgressProxyTicket(claims, {
    secret: opts.secret ?? SECRET,
    ...(opts.ttlSec !== undefined ? { ttlSec: opts.ttlSec } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
  });
}

function bearer(ticket: string): Record<string, string> {
  return { 'proxy-authorization': `Bearer ${ticket}` };
}

function parseJson(body: string): unknown {
  return JSON.parse(body) as unknown;
}

beforeEach(() => {
  restoreSecretEnv();
  process.env.CONNECTION_HANDLE_SECRET = SECRET;
  delete process.env.OAUTH_STATE_SECRET;
  configureAllowListStore(null);
  __resetAllowListCache();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  for (const gateway of gateways.splice(0)) {
    await gateway.close();
  }
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(servers.splice(0).map((server) => closeServer(server)));
  configureAllowListStore(null);
  __resetAllowListCache();
  restoreSecretEnv();
  vi.restoreAllMocks();
});

describe('createCoreEgressGatewayServer — health and readiness probes', () => {
  it('answers GET /health with 200 without running the readiness check', async () => {
    const checkReady = vi.fn((): void => {
      throw new Error('health must not run checkReady');
    });
    const { port } = await startGateway({ checkReady });

    const res = await request(port, 'GET', '/health');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(parseJson(res.body)).toEqual({ status: 'ok' });
    expect(checkReady).not.toHaveBeenCalled();

    const withQuery = await request(port, 'GET', '/health?verbose=1');
    expect(withQuery.statusCode).toBe(200);
    expect(parseJson(withQuery.body)).toEqual({ status: 'ok' });
  });

  it('answers GET /readyz with 200 after checkReady resolves, and when none is configured', async () => {
    const checkReady = vi.fn(async (): Promise<void> => {});
    const withCheck = await startGateway({ checkReady });
    const ready = await request(withCheck.port, 'GET', '/readyz');
    expect(ready.statusCode).toBe(200);
    expect(ready.headers['content-type']).toMatch(/^application\/json/);
    expect(parseJson(ready.body)).toEqual({ status: 'ready' });
    expect(checkReady).toHaveBeenCalledTimes(1);

    const withoutCheck = await startGateway();
    const bareReady = await request(withoutCheck.port, 'GET', '/readyz');
    expect(bareReady.statusCode).toBe(200);
    expect(parseJson(bareReady.body)).toEqual({ status: 'ready' });
  });

  it('answers GET /readyz with 503 when checkReady throws or rejects', async () => {
    const checks: Array<[string, CoreEgressGatewayServerOptions['checkReady']]> = [
      [
        'throws synchronously',
        () => {
          throw new Error('database ping failed');
        },
      ],
      [
        'rejects asynchronously',
        async () => {
          throw new Error('database ping failed');
        },
      ],
    ];
    for (const [label, checkReady] of checks) {
      const { port } = await startGateway({ checkReady });
      const res = await request(port, 'GET', '/readyz');
      expect(res.statusCode, label).toBe(503);
      expect(parseJson(res.body), label).toEqual({ status: 'not_ready' });
    }
  });

  it('answers GET /readyz with 503 when checkReady returns false and 200 when it returns true', async () => {
    const notReady = await startGateway({ checkReady: async () => false });
    const denied = await request(notReady.port, 'GET', '/readyz');
    expect(denied.statusCode).toBe(503);
    expect(parseJson(denied.body)).toEqual({ status: 'not_ready' });

    const ready = await startGateway({ checkReady: () => true });
    const allowed = await request(ready.port, 'GET', '/readyz');
    expect(allowed.statusCode).toBe(200);
    expect(parseJson(allowed.body)).toEqual({ status: 'ready' });
  });

  it('rejects unknown HTTP routes with 404, including paths that are not part of this slice', async () => {
    const { port } = await startGateway();
    const cases: Array<[string, string]> = [
      ['GET', '/'],
      ['GET', '/nope'],
      ['GET', '/health/'],
      ['GET', '/readyz/extra'],
      ['POST', '/v1/egress/forward'],
      ['GET', '/v1/egress/forward'],
    ];
    for (const [method, path] of cases) {
      const res = await request(port, method, path);
      expect(res.statusCode, `${method} ${path}`).toBe(404);
      expect(parseJson(res.body), `${method} ${path}`).toEqual({ error: 'not_found' });
    }
  });

  it('rejects non-GET methods on health and readyz with 405 and never runs checkReady', async () => {
    const checkReady = vi.fn(async (): Promise<void> => {});
    const { port } = await startGateway({ checkReady });
    const cases: Array<[string, string]> = [
      ['POST', '/health'],
      ['PUT', '/health'],
      ['HEAD', '/health'],
      ['POST', '/readyz'],
      ['DELETE', '/readyz'],
      ['PATCH', '/readyz'],
    ];
    for (const [method, path] of cases) {
      const res = await request(port, method, path);
      expect(res.statusCode, `${method} ${path}`).toBe(405);
      expect(res.headers.allow, `${method} ${path}`).toBe('GET');
    }
    expect(checkReady).not.toHaveBeenCalled();
  });
});

describe('createCoreEgressGatewayServer — CONNECT over the same listener', () => {
  it('serves an allowed ticket-authenticated CONNECT tunnel and probes on one port', async () => {
    const echoPort = await loopbackEcho();
    const { port } = await startGateway({
      connectProxyDeps: {
        isAllowed: async (host, targetPort) => host === '127.0.0.1' && targetPort === echoPort,
        revalidateIntervalMs: 60_000,
      },
    });

    const health = await request(port, 'GET', '/health');
    expect(health.statusCode).toBe(200);

    const ticket = mint({ sandboxId: 'sbx_server', principalUserId: 'u1' }, { now: Date.now() });
    const socket = await connectThrough(port, `127.0.0.1:${echoPort}`, bearer(ticket));
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');

    const ready = await request(port, 'GET', '/readyz');
    expect(ready.statusCode).toBe(200);
    expect(parseJson(ready.body)).toEqual({ status: 'ready' });

    const again = readExact(socket, 4);
    socket.write('pong');
    expect((await again).toString()).toBe('pong');
  });

  it('answers a CONNECT without a ticket with 407 through the combined listener', async () => {
    const echoPort = await loopbackEcho();
    const { port } = await startGateway({
      connectProxyDeps: {
        isAllowed: async (host, targetPort) => host === '127.0.0.1' && targetPort === echoPort,
        revalidateIntervalMs: 60_000,
      },
    });

    await expect(connectThrough(port, `127.0.0.1:${echoPort}`)).rejects.toMatchObject({
      statusCode: 407,
    });
    const health = await request(port, 'GET', '/health');
    expect(health.statusCode).toBe(200);
  });

  it('answers a disallowed CONNECT target with 403 through the combined listener', async () => {
    const echoPort = await loopbackEcho();
    let allowListCalls = 0;
    const { port } = await startGateway({
      connectProxyDeps: {
        isAllowed: async (host, targetPort) => {
          allowListCalls += 1;
          return host === '127.0.0.1' && targetPort === echoPort;
        },
        revalidateIntervalMs: 60_000,
      },
    });
    const ticket = mint({ sandboxId: 'sbx_denied', principalUserId: 'u1' }, { now: Date.now() });

    await expect(connectThrough(port, 'evil.test:443', bearer(ticket))).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(allowListCalls).toBe(1);
  });

  it('keeps the fail-closed default allow-list and 443-only policy active', async () => {
    const { port } = await startGateway();
    const ticket = mint({ sandboxId: 'sbx_default', principalUserId: 'u1' }, { now: Date.now() });

    for (const target of ['api.anthropic.com:80', 'api.anthropic.com:8443', 'evil.test:443']) {
      await expect(connectThrough(port, target, bearer(ticket)), target).rejects.toMatchObject({
        statusCode: 403,
      });
    }
  });

  it('refuses a bootstrap ticket with 403 before the allow-list or upstream', async () => {
    let allowListCalls = 0;
    const { port } = await startGateway({
      connectProxyDeps: {
        isAllowed: async () => {
          allowListCalls += 1;
          return true;
        },
        revalidateIntervalMs: 60_000,
      },
    });
    const bootstrap = mint(
      { sandboxId: 'sbx_warm', principalUserId: 'u1', bootstrap: true },
      { now: Date.now() },
    );

    await expect(
      connectThrough(port, 'api.anthropic.com:443', bearer(bootstrap)),
    ).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(allowListCalls).toBe(0);
  });
});

describe('createCoreEgressGatewayServer — lifecycle', () => {
  it('closes active CONNECT tunnels and stops accepting connections on close()', async () => {
    const echoPort = await loopbackEcho();
    const gateway = createGateway({
      connectProxyDeps: {
        isAllowed: async (host, targetPort) => host === '127.0.0.1' && targetPort === echoPort,
        revalidateIntervalMs: 60_000,
      },
    });
    const { port } = await gateway.start({ host: '127.0.0.1', port: 0 });
    const ticket = mint({ sandboxId: 'sbx_shutdown', principalUserId: 'u1' }, { now: Date.now() });

    const socket = await connectThrough(port, `127.0.0.1:${echoPort}`, bearer(ticket));
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');

    await withTimeout(gateway.close());
    expect(gateway.server.listening).toBe(false);
    await waitForClose(socket);
    await expectConnectionRefused(port);
    await expect(gateway.close()).resolves.toBeUndefined();
  });

  it('resolves close() before start() and rejects start() after close()', async () => {
    const gateway = createGateway();
    await expect(gateway.close()).resolves.toBeUndefined();
    await expect(gateway.start({ host: '127.0.0.1', port: 0 })).rejects.toThrow(
      'egress gateway server is closed',
    );
    await expect(gateway.close()).resolves.toBeUndefined();
  });

  it('binds loopback ephemeral by default when start() is called without options', async () => {
    const gateway = createGateway();
    const address = await gateway.start();
    expect(address.host).toBe('127.0.0.1');
    expect(address.port).toBeGreaterThan(0);
    expect(gateway.server.listening).toBe(true);
    const health = await request(address.port, 'GET', '/health');
    expect(health.statusCode).toBe(200);
    expect(parseJson(health.body)).toEqual({ status: 'ok' });
  });

  it('returns the bound address from start() and is idempotent while listening', async () => {
    const gateway = createGateway();
    const first = await gateway.start({ host: '127.0.0.1', port: 0 });
    expect(first.host).toBe('127.0.0.1');
    expect(first.port).toBeGreaterThan(0);

    const second = await gateway.start({ host: '127.0.0.1', port: 0 });
    expect(second).toEqual(first);
    expect(gateway.server.listening).toBe(true);
  });

  it('rejects invalid bind options without changing lifecycle state', async () => {
    const gateway = createGateway();
    const invalid: Array<[string, CoreEgressGatewayListenOptions]> = [
      ['negative port', { host: '127.0.0.1', port: -1 }],
      ['too-large port', { host: '127.0.0.1', port: 70_000 }],
      ['fractional port', { host: '127.0.0.1', port: 1.5 }],
      ['empty host', { host: '', port: 0 }],
    ];
    for (const [label, options] of invalid) {
      await expect(gateway.start(options), label).rejects.toBeInstanceOf(RangeError);
    }

    const address = await gateway.start({ host: '127.0.0.1', port: 0 });
    expect(address.port).toBeGreaterThan(0);
    const health = await request(address.port, 'GET', '/health');
    expect(health.statusCode).toBe(200);
  });

  it('reports a bind failure and stays startable on a free port', async () => {
    const blocker = net.createServer();
    const blockedPort = await listen(blocker);
    const gateway = createGateway();

    await expect(gateway.start({ host: '127.0.0.1', port: blockedPort })).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });

    await closeServer(blocker);
    const address = await gateway.start({ host: '127.0.0.1', port: 0 });
    expect(address.port).toBeGreaterThan(0);
    const health = await request(address.port, 'GET', '/health');
    expect(health.statusCode).toBe(200);
  });

  it('installs allowListStore for the running server and restores the static-only default on close', async () => {
    const calls: Array<string | undefined> = [];
    const store: AllowListStore = {
      listRemoteMcpConnectors: async (orgId) => {
        calls.push(orgId);
        return [{ configTemplate: { url: 'https://mcp.linear.app/sse' } }];
      },
    };
    const gateway = createGateway({ allowListStore: store });
    expect(await isHostAllowed('mcp.linear.app')).toBe(false);

    await gateway.start({ host: '127.0.0.1', port: 0 });
    const hosts = await getAllowedHosts();
    expect(hosts.has('mcp.linear.app')).toBe(true);
    for (const host of STATIC_ALLOWED_HOSTS) expect(hosts.has(host)).toBe(true);
    expect(calls).toEqual([undefined]);

    await gateway.close();
    expect(gateway.server.listening).toBe(false);
    expect(await isHostAllowed('mcp.linear.app')).toBe(false);
    expect(await getAllowedHosts()).toEqual(new Set<string>(STATIC_ALLOWED_HOSTS));
  });

  it('leaves an externally configured allow-list store in place when allowListStore is omitted', async () => {
    const store: AllowListStore = {
      listRemoteMcpConnectors: async () => [
        { configTemplate: { url: 'https://mcp.asana.com/v2/mcp' } },
      ],
    };
    configureAllowListStore(store);
    const gateway = createGateway();

    await gateway.start({ host: '127.0.0.1', port: 0 });
    expect((await getAllowedHosts()).has('mcp.asana.com')).toBe(true);

    await gateway.close();
    expect((await getAllowedHosts()).has('mcp.asana.com')).toBe(true);
  });
});

describe('createCoreEgressGatewayServer — opt-in POST /v1/egress/forward', () => {
  it('returns 405 for non-POST methods when forwardHandler is configured', async () => {
    const forwardHandler = createEgressForwarder({
      verifyRunAuth: () => ({ ok: false }),
      authorizeConnection: () => false,
      resolveCredential: () => null,
      limiter: new EgressLimiter(),
    });
    const { port } = await startGateway({ forwardHandler });
    const res = await request(port, 'GET', '/v1/egress/forward');
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe('POST');
  });

  it('forwards makeHttpEgressClient end-to-end and injects credential without exposing it to the runner', async () => {
    const injectedToken = 'upstream-only-secret-token-xyz';
    let seenUpstreamAuth: string | undefined;
    let seenUpstreamBody = '';
    const upstream = http.createServer((req, res) => {
      seenUpstreamAuth = req.headers.authorization;
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => {
        seenUpstreamBody += chunk;
      });
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ upstream: 'ok', method: req.method, path: req.url }));
      });
    });
    const upstreamPort = await listen(upstream);

    const forwardHandler = createEgressForwarder({
      verifyRunAuth: (token) =>
        token === 'runner-jwt-1'
          ? {
              ok: true,
              claims: { runId: 'run-e2e', principalUserId: 'user-e2e', orgId: 'org-e2e' },
            }
          : { ok: false },
      authorizeConnection: (ctx) => ctx.connectionId === 'conn-e2e',
      resolveCredential: (ctx) =>
        ctx.connectionId === 'conn-e2e' ? { value: injectedToken, scheme: 'Bearer' } : null,
      limiter: new EgressLimiter(),
      policy: { allowLoopbackHttpForTests: true },
    });

    const { port } = await startGateway({ forwardHandler });
    const client = makeHttpEgressClient({
      runJwt: 'runner-jwt-1',
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 5_000,
    });
    const handle = mintConnectionHandle(
      {
        runId: 'run-e2e',
        connectionId: 'conn-e2e',
        principalUserId: 'user-e2e',
        orgId: 'org-e2e',
      },
      { secret: SECRET },
    );

    const result = await client.forward({
      connectionHandle: handle,
      requestingUserId: 'user-e2e',
      request: {
        method: 'POST',
        url: `http://127.0.0.1:${upstreamPort}/v1/messages`,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ hello: 'world' }),
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.status).toBe(200);
      expect(parseJson(result.body)).toEqual({
        upstream: 'ok',
        method: 'POST',
        path: '/v1/messages',
      });
    }
    expect(seenUpstreamAuth).toBe(`Bearer ${injectedToken}`);
    expect(seenUpstreamBody).toBe(JSON.stringify({ hello: 'world' }));
    expect(JSON.stringify(result)).not.toContain(injectedToken);

    // Health and readiness stay available on the same listener.
    const health = await request(port, 'GET', '/health');
    expect(health.statusCode).toBe(200);
  });

  it('fails closed through makeHttpEgressClient on invalid auth, mismatched handle, and unauthorized connection', async () => {
    const injectedToken = 'must-never-leak-token';
    const resolveCredential = vi.fn(() => ({ value: injectedToken }));
    const forwardHandler = createEgressForwarder({
      verifyRunAuth: (token) =>
        token === 'runner-jwt-1'
          ? {
              ok: true,
              claims: { runId: 'run-e2e', principalUserId: 'user-e2e', orgId: 'org-e2e' },
            }
          : { ok: false, reason: 'bad token' },
      authorizeConnection: (ctx) => ctx.connectionId !== 'conn-denied',
      resolveCredential,
      limiter: new EgressLimiter(),
      policy: { allowLoopbackHttpForTests: true },
    });
    const { port } = await startGateway({ forwardHandler });

    const badAuthClient = makeHttpEgressClient({
      runJwt: 'wrong-jwt',
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 5_000,
    });
    const authRes = await badAuthClient.forward({
      connectionHandle: mintConnectionHandle(
        { runId: 'run-e2e', connectionId: 'conn-1', principalUserId: 'user-e2e' },
        { secret: SECRET },
      ),
      requestingUserId: 'user-e2e',
      request: { method: 'GET', url: 'https://api.example.com/v1/x', headers: {} },
    });
    expect(authRes).toMatchObject({ ok: false, code: 'AUTHORIZATION_DENIED' });

    const okClient = makeHttpEgressClient({
      runJwt: 'runner-jwt-1',
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 5_000,
    });
    const mismatchRes = await okClient.forward({
      connectionHandle: mintConnectionHandle(
        { runId: 'run-other', connectionId: 'conn-1', principalUserId: 'user-e2e' },
        { secret: SECRET },
      ),
      requestingUserId: 'user-e2e',
      request: { method: 'GET', url: 'https://api.example.com/v1/x', headers: {} },
    });
    expect(mismatchRes).toMatchObject({ ok: false, code: 'HANDLE_INVALID' });

    const deniedRes = await okClient.forward({
      connectionHandle: mintConnectionHandle(
        { runId: 'run-e2e', connectionId: 'conn-denied', principalUserId: 'user-e2e' },
        { secret: SECRET },
      ),
      requestingUserId: 'user-e2e',
      request: { method: 'GET', url: 'https://api.example.com/v1/x', headers: {} },
    });
    expect(deniedRes).toMatchObject({ ok: false, code: 'USE_DENIED' });
    expect(resolveCredential).not.toHaveBeenCalled();
    expect(JSON.stringify([authRes, mismatchRes, deniedRes])).not.toContain(injectedToken);
  });
});
