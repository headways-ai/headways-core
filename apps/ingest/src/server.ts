import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { computeEventId, type NormalizedEvent, SourceSystem } from '@headways/otel-schema';

import { normalize } from './normalizer/index.js';

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // 1 MiB
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 0;

const SUPPORTED_SOURCE_SYSTEMS = new Set<SourceSystem>([
  SourceSystem.CLAUDE_CODE,
  SourceSystem.CLAUDE_COWORK,
  SourceSystem.CHATGPT_ENTERPRISE,
]);

export interface CoreIngestServerOptions {
  /** Optional request authenticator for POST /v1/ingest/normalize. Fail-closed on false or throw. */
  verifyAuth?: (req: IncomingMessage) => boolean | Promise<boolean>;
  /** Optional readiness probe for GET /readyz. Returns 503 on false or throw. */
  checkReady?: () => boolean | Promise<boolean>;
  /** Maximum request body size in bytes for POST /v1/ingest/normalize. Defaults to 1 MiB. */
  maxBodyBytes?: number;
}

export interface CoreIngestStartOptions {
  port?: number;
  host?: string;
}

export interface CoreIngestListenAddress {
  host: string;
  port: number;
  url: string;
}

export interface CoreIngestServerHandle {
  server: Server;
  start: (opts?: CoreIngestStartOptions) => Promise<CoreIngestListenAddress>;
  close: () => Promise<void>;
}

export interface SerializedNormalizedEvent extends Omit<NormalizedEvent, 'timestampMs'> {
  timestampMs: string;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    ...extraHeaders,
  });
  res.end(body);
}

function isJsonContentType(headerValue: string | undefined): boolean {
  if (!headerValue) return false;
  const mediaType = headerValue.split(';', 1)[0]?.trim().toLowerCase();
  return mediaType === 'application/json';
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds maximum allowed size');
    this.name = 'PayloadTooLargeError';
  }
}

function readJsonBodyWithLimit(req: IncomingMessage, maxBodyBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers['content-length'];
    if (typeof contentLengthHeader === 'string') {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
        req.resume();
        reject(new PayloadTooLargeError());
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBodyBytes) {
        settled = true;
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      fail(err);
    });

    req.on('aborted', () => {
      fail(new Error('Request aborted'));
    });
  });
}

function serializeEvent(event: NormalizedEvent): SerializedNormalizedEvent {
  return {
    ...event,
    timestampMs: event.timestampMs.toString(),
  };
}

function isSupportedSourceSystem(value: unknown): value is SourceSystem {
  return typeof value === 'string' && SUPPORTED_SOURCE_SYSTEMS.has(value as SourceSystem);
}

/**
 * Creates a standalone node:http server for Core ingest health, readiness, and normalization.
 * Never binds a port on import; call `start()` explicitly to listen.
 */
export function createCoreIngestServer(
  options: CoreIngestServerOptions = {},
): CoreIngestServerHandle {
  const { verifyAuth, checkReady, maxBodyBytes = DEFAULT_MAX_BODY_BYTES } = options;

  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new RangeError('maxBodyBytes must be a positive integer');
  }

  const sockets = new Set<Socket>();

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      sendJson(res, 400, { error: 'invalid_url' });
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();

    if (pathname === '/health') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'GET' });
        return;
      }
      sendJson(res, 200, { status: 'ok' });
      return;
    }

    if (pathname === '/readyz') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'GET' });
        return;
      }
      let ready = true;
      if (checkReady) {
        try {
          ready = Boolean(await checkReady());
        } catch {
          ready = false;
        }
      }
      if (ready) {
        sendJson(res, 200, { status: 'ready' });
      } else {
        sendJson(res, 503, { status: 'not_ready' });
      }
      return;
    }

    if (pathname === '/v1/ingest/normalize') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'POST' });
        return;
      }

      if (verifyAuth) {
        let authorized = false;
        try {
          authorized = Boolean(await verifyAuth(req));
        } catch {
          authorized = false;
        }
        if (!authorized) {
          sendJson(res, 401, { error: 'unauthorized' });
          return;
        }
      }

      if (!isJsonContentType(req.headers['content-type'])) {
        sendJson(res, 415, { error: 'unsupported_media_type' });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readJsonBodyWithLimit(req, maxBodyBytes);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          sendJson(res, 413, { error: 'payload_too_large' }, { connection: 'close' });
          req.resume();
          return;
        }
        sendJson(res, 400, { error: 'invalid_body' });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        sendJson(res, 400, { error: 'invalid_json' });
        return;
      }

      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        sendJson(res, 400, { error: 'invalid_payload' });
        return;
      }

      const body = parsed as Record<string, unknown>;
      if (typeof body.orgId !== 'string' || body.orgId.trim().length === 0) {
        sendJson(res, 400, { error: 'invalid_org_id' });
        return;
      }

      if (!isSupportedSourceSystem(body.sourceSystem)) {
        sendJson(res, 400, { error: 'unsupported_source_system' });
        return;
      }

      if (!body.raw || typeof body.raw !== 'object' || Array.isArray(body.raw)) {
        sendJson(res, 400, { error: 'invalid_raw_event' });
        return;
      }

      const event = normalize(body.orgId, body.sourceSystem, body.raw);
      if (!event) {
        sendJson(res, 400, { error: 'normalization_failed' });
        return;
      }

      sendJson(res, 200, {
        eventId: computeEventId(event),
        event: serializeEvent(event),
      });
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'internal_error' });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
  });

  const start = (opts: CoreIngestStartOptions = {}): Promise<CoreIngestListenAddress> => {
    const port = opts.port ?? DEFAULT_PORT;
    const host = opts.host ?? DEFAULT_HOST;

    return new Promise((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address() as AddressInfo | null;
        if (!addr) {
          reject(new Error('Server listening without an address'));
          return;
        }
        const resolvedHost = addr.address.includes(':') ? `[${addr.address}]` : addr.address;
        resolve({
          host: addr.address,
          port: addr.port,
          url: `http://${resolvedHost}:${addr.port}`,
        });
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });
  };

  const close = (): Promise<void> => {
    if (!server.listening) {
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
    });
  };

  return { server, start, close };
}
