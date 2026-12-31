/**
 * Standalone Core egress-gateway HTTP/CONNECT server (T202k-S7 / T202k-S8).
 *
 * One `node:http` listener serves the unauthenticated health/readiness probes
 * (`GET /health`, `GET /readyz`), the transport-blind L4 CONNECT proxy, and
 * (when explicitly opted in via `forwardHandler`) `POST /v1/egress/forward`.
 * When `forwardHandler` is omitted, `/v1/egress/forward` returns `404`.
 * There is no Slack-verify surface, TLS termination, or process entrypoint here.
 */
import http from 'node:http';
import type { Socket } from 'node:net';
import { configureAllowListStore, type AllowListStore } from './allow-list.js';
import { createConnectProxy, type ConnectProxyDeps } from './connect-proxy.js';
import {
  FORWARD_PATH,
  forwardStatusCode,
  type EgressForwarder,
  type ForwardRequest,
} from './forward.js';

export const HEALTH_PATH = '/health';
export const READYZ_PATH = '/readyz';
export { FORWARD_PATH };

const DEFAULT_MAX_FORWARD_REQUEST_BYTES = 10 * 1024 * 1024;

/**
 * Optional readiness probe (for example a database ping). Throwing/rejecting or
 * returning `false` makes `GET /readyz` report not ready; anything else is ready.
 */
export type ReadinessCheck = () => void | boolean | Promise<void | boolean>;

export type CoreEgressGatewayServerOptions = {
  /**
   * Catalog source installed while the server is running (start → close) via
   * `configureAllowListStore`. Omit it to keep the process-global allow-list
   * configuration untouched; pass `null` for the static-only default.
   */
  allowListStore?: AllowListStore | null;
  /** Forwarded to `createConnectProxy` for ticket auth, allow-list, revalidation and test seams. */
  connectProxyDeps?: ConnectProxyDeps;
  checkReady?: ReadinessCheck;
  /**
   * Optional egress forwarder mounted on `POST /v1/egress/forward`.
   * Default-off: omitting this option leaves `/v1/egress/forward` returning 404.
   */
  forwardHandler?: EgressForwarder | null;
  /** Max accepted JSON request body bytes on `POST /v1/egress/forward`. */
  maxForwardRequestBytes?: number;
};

export type CoreEgressGatewayListenOptions = {
  host?: string;
  port?: number;
};

export type CoreEgressGatewayListeningAddress = {
  host: string;
  port: number;
};

export type CoreEgressGatewayServer = {
  /** The single listener that also handles CONNECT; exposed for tests and ops inspection. */
  server: http.Server;
  start(options?: CoreEgressGatewayListenOptions): Promise<CoreEgressGatewayListeningAddress>;
  close(): Promise<void>;
};

type LifecycleState = 'idle' | 'starting' | 'listening' | 'closing' | 'closed';

function requestPathname(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url, 'http://egress-gateway.invalid').pathname;
  } catch {
    return null;
  }
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

async function readJsonBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; value: unknown } | { ok: false; status: number; reason: string }> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      req.resume();
      return { ok: false, status: 413, reason: `request body exceeded ${maxBytes} bytes` };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks, total).toString('utf8');
  if (!raw.trim()) {
    return { ok: false, status: 400, reason: 'request body must be valid JSON' };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, status: 400, reason: 'request body must be valid JSON' };
  }
}

async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  checkReady: ReadinessCheck | undefined,
  forwardHandler: EgressForwarder | null | undefined,
  maxForwardRequestBytes: number,
): Promise<void> {
  const pathname = requestPathname(req.url);
  if (pathname === FORWARD_PATH) {
    if (!forwardHandler) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'POST' });
      return;
    }
    const parsed = await readJsonBody(req, maxForwardRequestBytes);
    if (!parsed.ok) {
      sendJson(res, parsed.status, {
        ok: false,
        code: 'BAD_REQUEST',
        reason: parsed.reason,
      });
      return;
    }
    const authHeader =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    const result = await forwardHandler.forward(parsed.value as ForwardRequest, {
      ...(authHeader !== undefined ? { authorization: authHeader } : {}),
    });
    sendJson(res, forwardStatusCode(result), result);
    return;
  }
  if (pathname !== HEALTH_PATH && pathname !== READYZ_PATH) {
    sendJson(res, 404, { error: 'not_found' });
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'GET' });
    return;
  }
  if (pathname === HEALTH_PATH) {
    sendJson(res, 200, { status: 'ok' });
    return;
  }
  let ready = true;
  try {
    ready = (await checkReady?.()) !== false;
  } catch {
    ready = false;
  }
  if (ready) sendJson(res, 200, { status: 'ready' });
  else sendJson(res, 503, { status: 'not_ready' });
}

export function createCoreEgressGatewayServer(
  options: CoreEgressGatewayServerOptions = {},
): CoreEgressGatewayServer {
  const {
    allowListStore,
    connectProxyDeps,
    checkReady,
    forwardHandler,
    maxForwardRequestBytes = DEFAULT_MAX_FORWARD_REQUEST_BYTES,
  } = options;

  // The CONNECT factory owns the listener's 'connect' handler and tunnel state;
  // its plain-HTTP 405 handler is replaced by the probe router so the same
  // listener serves both probes and L4 tunneling.
  const server = createConnectProxy(connectProxyDeps);
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    void handleRequest(req, res, checkReady, forwardHandler, maxForwardRequestBytes).catch(() => {
      if (!res.headersSent && !res.destroyed) {
        sendJson(res, 500, { error: 'internal_error' });
      } else {
        res.destroy();
      }
    });
  });

  // CONNECT sockets are detached from the HTTP parser, so track raw connections
  // to terminate active tunnels (and keep-alive probe sockets) on shutdown rather
  // than waiting for the proxy's idle/lifetime timeouts.
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      sockets.delete(socket);
    });
  });

  let state: LifecycleState = 'idle';
  let startPromise: Promise<CoreEgressGatewayListeningAddress> | null = null;
  let closePromise: Promise<void> | null = null;
  let boundAddress: CoreEgressGatewayListeningAddress | null = null;
  let allowListStoreInstalled = false;

  function restoreAllowListStore(): void {
    if (!allowListStoreInstalled) return;
    allowListStoreInstalled = false;
    configureAllowListStore(null);
  }

  function start(
    listenOptions: CoreEgressGatewayListenOptions = {},
  ): Promise<CoreEgressGatewayListeningAddress> {
    if (closePromise || state === 'closing' || state === 'closed') {
      return Promise.reject(new Error('egress gateway server is closed'));
    }
    if (state === 'starting' && startPromise) return startPromise;
    if (state === 'listening' && boundAddress) return Promise.resolve(boundAddress);

    const requestedHost = listenOptions.host ?? '127.0.0.1';
    const port = listenOptions.port ?? 0;
    if (typeof requestedHost !== 'string' || requestedHost.trim() === '') {
      return Promise.reject(new RangeError('host must be a non-empty string'));
    }
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      return Promise.reject(new RangeError('port must be an integer between 0 and 65535'));
    }
    const host = requestedHost.trim();

    state = 'starting';
    if (allowListStore !== undefined) {
      configureAllowListStore(allowListStore);
      allowListStoreInstalled = true;
    }

    startPromise = new Promise<CoreEgressGatewayListeningAddress>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening);
        restoreAllowListStore();
        state = 'idle';
        reject(error);
      };
      const onListening = (): void => {
        server.off('error', onError);
        const address = server.address();
        const actualPort = typeof address === 'object' && address ? address.port : port;
        const actualHost = typeof address === 'object' && address ? address.address : host;
        boundAddress = { host: actualHost, port: actualPort };
        state = 'listening';
        resolve(boundAddress);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      try {
        server.listen(port, host);
      } catch (error) {
        server.off('error', onError);
        server.off('listening', onListening);
        restoreAllowListStore();
        state = 'idle';
        reject(error as Error);
      }
    });
    return startPromise;
  }

  function shutdown(): Promise<void> {
    state = 'closing';
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        boundAddress = null;
        restoreAllowListStore();
        state = 'closed';
        if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
          reject(error);
        } else {
          resolve();
        }
      };
      server.close((error?: Error) => finish(error));
      for (const socket of [...sockets]) socket.destroy();
      server.closeAllConnections?.();
    });
  }

  function close(): Promise<void> {
    if (state === 'closed') return Promise.resolve();
    if (closePromise) return closePromise;
    if (state === 'starting' && startPromise) {
      closePromise = (async () => {
        try {
          await startPromise;
        } catch {
          state = 'closed';
          return;
        }
        await shutdown();
      })();
      return closePromise;
    }
    if (state !== 'listening') {
      state = 'closed';
      return Promise.resolve();
    }
    closePromise = shutdown();
    return closePromise;
  }

  return { server, start, close };
}
