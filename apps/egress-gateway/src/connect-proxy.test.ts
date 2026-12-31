import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import {
  mintEgressProxyTicket,
  type EgressProxyTicketClaims,
} from '../../../packages/auth/src/egress-proxy-ticket.js';
import { createConnectProxy, MAX_TUNNELS, type AuthResult } from './connect-proxy.js';

const SECRET = 'test-egress-secret';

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

const servers: Array<net.Server | http.Server> = [];
const sockets: net.Socket[] = [];

function remember(socket: net.Socket): void {
  sockets.push(socket);
  socket.once('close', () => {
    const index = sockets.indexOf(socket);
    if (index >= 0) sockets.splice(index, 1);
  });
}

function track(server: net.Server | http.Server): void {
  servers.push(server);
  server.on('connection', (socket: net.Socket) => {
    socket.on('error', () => {});
    remember(socket);
  });
}

function listen(server: net.Server | http.Server): Promise<number> {
  track(server);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as net.AddressInfo).port);
    });
  });
}

function closeServer(server: net.Server | http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function createEchoServer(): net.Server {
  return net.createServer((socket) => {
    socket.pipe(socket);
  });
}

function createProxy(deps: Parameters<typeof createConnectProxy>[0] = {}): Promise<number> {
  return listen(createConnectProxy(deps));
}

type ConnectFailure = Error & { statusCode?: number };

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

async function connectStatus(proxyPort: number, target: string): Promise<number> {
  try {
    const socket = await connectThrough(proxyPort, target);
    socket.destroy();
    return 200;
  } catch (error) {
    return (error as ConnectFailure).statusCode ?? -1;
  }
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
      reject(new Error('expected the open tunnel to close'));
    }, timeoutMs);
    socket.once('close', onClose);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

const allowAuth = (): AuthResult => ({ sandboxId: 'test-sandbox' });

async function loopbackEcho(): Promise<{ echoPort: number }> {
  const echo = createEchoServer();
  const echoPort = await listen(echo);
  return { echoPort };
}

beforeEach(() => {
  restoreSecretEnv();
  process.env.CONNECTION_HANDLE_SECRET = SECRET;
  delete process.env.OAUTH_STATE_SECRET;
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(servers.splice(0).map((server) => closeServer(server)));
  restoreSecretEnv();
  vi.restoreAllMocks();
});

describe('createConnectProxy — allow-list and L4 tunnel', () => {
  it('splices an allowed CONNECT end-to-end and refuses a disallowed host', async () => {
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      authenticate: allowAuth,
    });

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`);
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');

    await expect(connectThrough(proxyPort, `evil.test:${echoPort}`)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('passes raw bytes unchanged without terminating TLS', async () => {
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      authenticate: allowAuth,
    });
    // A TLS ClientHello-like prefix plus every byte value: the L4 proxy must not
    // parse, terminate or rewrite any byte that flows through the tunnel.
    const payload = Buffer.from(Array.from({ length: 256 }, (_, i) => i));

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`);
    const echoed = readExact(socket, payload.length);
    socket.write(payload);
    expect(await echoed).toEqual(payload);
  });

  it('refuses malformed targets without consulting the allow-list', async () => {
    let allowListCalls = 0;
    const proxyPort = await createProxy({
      isAllowed: async () => {
        allowListCalls += 1;
        return true;
      },
      authenticate: allowAuth,
    });

    for (const target of ['no-port', 'host:abc']) {
      await expect(connectThrough(proxyPort, target), target).rejects.toMatchObject({
        statusCode: 403,
      });
    }
    expect(allowListCalls).toBe(0);
  });

  it('fails closed with 403 when the allow-list check throws', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const proxyPort = await createProxy({
      isAllowed: async () => {
        throw new Error('catalog unavailable');
      },
      authenticate: allowAuth,
    });

    await expect(connectThrough(proxyPort, 'api.anthropic.com:443')).rejects.toMatchObject({
      statusCode: 403,
    });
    const events = log.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(events).toEqual([
      expect.objectContaining({
        level: 'warn',
        msg: 'egress.proxy_connect',
        host: 'api.anthropic.com',
        port: 443,
        allowed: false,
        reason: 'allow_list_error',
      }),
    ]);
  });

  it('default policy refuses non-443 ports and disallowed hosts', async () => {
    const proxyPort = await createProxy({ authenticate: allowAuth });

    for (const target of [
      'api.anthropic.com:80',
      'api.anthropic.com:8443',
      'evil.test:443',
      'mcp.linear.app:443', // catalog host: no store is wired, so static-only
    ]) {
      await expect(connectThrough(proxyPort, target), target).rejects.toMatchObject({
        statusCode: 403,
      });
    }
  });

  it('answers plain HTTP requests with 405 CONNECT only', async () => {
    const proxyPort = await createProxy({ authenticate: allowAuth });
    const result = await new Promise<{ statusCode?: number; body: string }>((resolve, reject) => {
      const req = http.get(
        { host: '127.0.0.1', port: proxyPort, path: '/', agent: false },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            body += chunk;
          });
          res.on('end', () => resolve({ statusCode: res.statusCode, body }));
        },
      );
      req.on('error', reject);
    });
    expect(result.statusCode).toBe(405);
    expect(result.body).toBe('CONNECT only');
  });

  it('returns 502 when an allow-listed upstream refuses the connection', async () => {
    const dead = net.createServer();
    const deadPort = await listen(dead);
    await closeServer(dead);
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === deadPort,
      authenticate: allowAuth,
    });

    await expect(connectThrough(proxyPort, `127.0.0.1:${deadPort}`)).rejects.toMatchObject({
      statusCode: 502,
    });
  });
});

describe('createConnectProxy — ticket auth (RM14 B)', () => {
  it('refuses with 407 before any allow-list or upstream work when authentication fails', async () => {
    let allowListCalls = 0;
    const proxyPort = await createProxy({
      isAllowed: async () => {
        allowListCalls += 1;
        return true;
      },
      authenticate: () => null,
    });

    await expect(connectThrough(proxyPort, '127.0.0.1:443')).rejects.toMatchObject({
      statusCode: 407,
    });
    expect(allowListCalls).toBe(0);
  });

  it('accepts a valid per-run ticket via the default verifier and tunnels bytes', async () => {
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
    });
    const ticket = mint({ sandboxId: 'sbx_1', principalUserId: 'u1' }, { now: Date.now() });

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`, bearer(ticket));
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');

    await expect(connectThrough(proxyPort, `127.0.0.1:${echoPort}`)).rejects.toMatchObject({
      statusCode: 407,
    });
  });

  it('refuses tampered, expired and wrong-secret tickets with 407', async () => {
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
    });
    const target = `127.0.0.1:${echoPort}`;
    const ticket = mint({ sandboxId: 'sbx_1', principalUserId: 'u1' }, { now: Date.now() });
    const [body, sig] = ticket.split('.') as [string, string];

    const tamperedSig = `${body}.${sig.slice(0, -1)}${sig.at(-1) === 'A' ? 'B' : 'A'}`;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    payload.sandboxId = 'sbx_attacker';
    const tamperedBody = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
    const expired = mint(
      { sandboxId: 'sbx_1', principalUserId: 'u1' },
      { now: Date.now() - 120_000, ttlSec: 60 },
    );
    const wrongSecret = mint(
      { sandboxId: 'sbx_1', principalUserId: 'u1' },
      { secret: 'other-secret', now: Date.now() },
    );

    for (const [label, presented] of [
      ['tampered signature', tamperedSig],
      ['tampered payload', tamperedBody],
      ['expired', expired],
      ['wrong secret', wrongSecret],
    ] as const) {
      await expect(
        connectThrough(proxyPort, target, bearer(presented)),
        label,
      ).rejects.toMatchObject({ statusCode: 407 });
    }
  });

  it('accepts the ticket as a Basic-auth password (the claude CLI HTTPS_PROXY path)', async () => {
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
    });
    const target = `127.0.0.1:${echoPort}`;
    const ticket = mint({ sandboxId: 'sbx_basic', principalUserId: 'u1' }, { now: Date.now() });
    // Load-bearing invariant for the first-colon split below: a minted ticket must
    // never contain `:`, else Basic extraction truncates it.
    expect(ticket).not.toContain(':');
    const basic = Buffer.from(`run:${ticket}`, 'utf8').toString('base64');

    const socket = await connectThrough(proxyPort, target, {
      'proxy-authorization': `Basic ${basic}`,
    });
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');

    const badPassword = Buffer.from('run:nope.sig', 'utf8').toString('base64');
    const noColon = Buffer.from('no-colon', 'utf8').toString('base64');
    const emptyPassword = Buffer.from('run:', 'utf8').toString('base64');
    for (const [label, header] of [
      ['forged password', `Basic ${badPassword}`],
      ['colon-less Basic', `Basic ${noColon}`],
      ['empty Basic password', `Basic ${emptyPassword}`],
      ['unknown scheme', `Digest ${ticket}`],
    ] as const) {
      await expect(
        connectThrough(proxyPort, target, { 'proxy-authorization': header }),
        label,
      ).rejects.toMatchObject({ statusCode: 407 });
    }
  });

  it('refuses a bootstrap ticket with 403 before the allow-list or upstream', async () => {
    let allowListCalls = 0;
    const proxyPort = await createProxy({
      isAllowed: async () => {
        allowListCalls += 1;
        return true;
      },
    });
    const ticket = mint(
      { sandboxId: 'sbx_warm', principalUserId: 'u1', bootstrap: true },
      { now: Date.now() },
    );

    await expect(connectThrough(proxyPort, '127.0.0.1:443', bearer(ticket))).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(allowListCalls).toBe(0);
  });

  it('emits structured audit events on allow and deny', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
    });
    const ticket = mint({ sandboxId: 'sbx_audit', principalUserId: 'u1' }, { now: Date.now() });
    const bootstrapTicket = mint(
      { sandboxId: 'sbx_warm', principalUserId: 'u1', bootstrap: true },
      { now: Date.now() },
    );

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`, bearer(ticket));
    const echoed = readExact(socket, 4);
    socket.write('ping');
    await echoed;
    await expect(connectThrough(proxyPort, `127.0.0.1:${echoPort}`)).rejects.toMatchObject({
      statusCode: 407,
    });
    await expect(connectThrough(proxyPort, 'evil.test:443', bearer(ticket))).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(
      connectThrough(proxyPort, `127.0.0.1:${echoPort}`, bearer(bootstrapTicket)),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(connectThrough(proxyPort, 'no-port', bearer(ticket))).rejects.toMatchObject({
      statusCode: 403,
    });

    for (const [line] of log.mock.calls) {
      expect(typeof line).toBe('string');
      expect(String(line)).not.toContain('\n');
    }
    const events = log.mock.calls.map(
      ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
    );
    expect(events).toEqual([
      expect.objectContaining({
        level: 'info',
        msg: 'egress.proxy_connect',
        host: '127.0.0.1',
        port: echoPort,
        allowed: true,
        sandbox_id: 'sbx_audit',
      }),
      expect.objectContaining({
        level: 'warn',
        msg: 'egress.proxy_connect',
        host: '127.0.0.1',
        port: echoPort,
        allowed: false,
        reason: 'unauthorized',
      }),
      expect.objectContaining({
        level: 'warn',
        msg: 'egress.proxy_connect',
        host: 'evil.test',
        port: 443,
        allowed: false,
        reason: 'host_not_allowed',
      }),
      expect.objectContaining({
        level: 'warn',
        msg: 'egress.proxy_connect',
        host: '127.0.0.1',
        port: echoPort,
        allowed: false,
        reason: 'bootstrap_control_only',
      }),
      expect.objectContaining({
        level: 'warn',
        msg: 'egress.proxy_connect',
        host: 'no-port',
        port: 0,
        allowed: false,
        reason: 'malformed_target',
      }),
    ]);
    for (const event of events) {
      expect(event.time).toEqual(expect.any(String));
    }
    expect(events[0]).toHaveProperty('sandbox_id', 'sbx_audit');
    for (const event of events.slice(1)) {
      expect(event).not.toHaveProperty('sandbox_id');
    }
  });
});

describe('createConnectProxy — revalidation and tunnel limits', () => {
  it('closes an active tunnel when revalidation returns false', async () => {
    const { echoPort } = await loopbackEcho();
    let stillAllowed = true;
    let revalidateCalls = 0;
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      authenticate: allowAuth,
      revalidate: async () => {
        revalidateCalls += 1;
        return stillAllowed;
      },
      revalidateIntervalMs: 25,
    });

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`);
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');

    stillAllowed = false;
    await waitForClose(socket);
    expect(revalidateCalls).toBeGreaterThanOrEqual(1);
  });

  it('closes an active tunnel when the revalidator throws (fail closed)', async () => {
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      authenticate: allowAuth,
      revalidate: async () => {
        throw new Error('authorization store unavailable');
      },
      revalidateIntervalMs: 25,
    });

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`);
    await waitForClose(socket);
  });

  it('fails closed for human tickets by default when no revalidator is configured', async () => {
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      authenticate: () => ({ sandboxId: 'sbx_human', expiresAt: Date.now() + 60_000 }),
      revalidateIntervalMs: 25,
    });

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`);
    await waitForClose(socket);
  });

  it('passes the authenticated binding to the revalidator', async () => {
    const { echoPort } = await loopbackEcho();
    let seen: AuthResult = null;
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      revalidate: async (auth) => {
        seen = auth;
        return false;
      },
      revalidateIntervalMs: 25,
    });
    const ticket = mint(
      {
        sandboxId: 'sbx_reval',
        principalUserId: 'u1',
        orgId: 'org-1',
        runId: 'run-1',
        actorMembershipGeneration: '42',
      },
      { now: Date.now() },
    );

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`, bearer(ticket));
    await waitForClose(socket);

    expect(seen).toEqual(
      expect.objectContaining({
        sandboxId: 'sbx_reval',
        principalUserId: 'u1',
        orgId: 'org-1',
        runId: 'run-1',
        actorMembershipGeneration: '42',
        expiresAt: expect.any(Number),
      }),
    );
  });

  it('keeps an active tunnel open while the revalidator returns true', async () => {
    const { echoPort } = await loopbackEcho();
    let revalidateCalls = 0;
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      authenticate: allowAuth,
      revalidate: async () => {
        revalidateCalls += 1;
        return true;
      },
      revalidateIntervalMs: 25,
    });

    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`);
    await sleep(100);
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');
    expect(revalidateCalls).toBeGreaterThanOrEqual(2);
  });

  it('keeps NetworkPolicy-only (mode A) tunnels open under the default revalidator', async () => {
    delete process.env.CONNECTION_HANDLE_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      revalidateIntervalMs: 25,
    });

    // No ticket header: mode A authenticates the caller as unattributed.
    const socket = await connectThrough(proxyPort, `127.0.0.1:${echoPort}`);
    await sleep(100);
    const echoed = readExact(socket, 4);
    socket.write('ping');
    expect((await echoed).toString()).toBe('ping');
  });

  it('enforces the pinned 128-tunnel cap and restores capacity when a tunnel closes', async () => {
    expect(MAX_TUNNELS).toBe(128);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { echoPort } = await loopbackEcho();
    const proxyPort = await createProxy({
      isAllowed: async (host, port) => host === '127.0.0.1' && port === echoPort,
      authenticate: allowAuth,
      revalidate: async () => true,
    });
    const target = `127.0.0.1:${echoPort}`;

    const open: net.Socket[] = [];
    for (let index = 0; index < MAX_TUNNELS; index += 1) {
      open.push(await connectThrough(proxyPort, target));
    }
    expect(open).toHaveLength(MAX_TUNNELS);

    await expect(connectThrough(proxyPort, target)).rejects.toMatchObject({ statusCode: 503 });
    const denied = log.mock.calls
      .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
      .filter((event) => event.allowed === false);
    expect(denied).toEqual([
      expect.objectContaining({
        msg: 'egress.proxy_connect',
        host: '127.0.0.1',
        port: echoPort,
        allowed: false,
        reason: 'tunnel_limit',
      }),
    ]);

    open[0]?.destroy();
    const deadline = Date.now() + 3_000;
    let restored = false;
    while (Date.now() < deadline) {
      if ((await connectStatus(proxyPort, target)) === 200) {
        restored = true;
        break;
      }
      await sleep(10);
    }
    expect(restored).toBe(true);
  });
});
