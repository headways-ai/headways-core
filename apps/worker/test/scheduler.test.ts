import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkerLoop } from '../src/scheduler.js';
import { drainOtelBatch } from '../src/otel-drain.js';

function startLoopbackServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        handler(req, res, Buffer.concat(chunks).toString('utf8'));
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}/v1/logs`,
        close: () =>
          new Promise<void>((resClose, rejClose) =>
            server.close((err) => (err ? rejClose(err) : resClose())),
          ),
      });
    });
  });
}

describe('worker runtime import invariant', () => {
  it('performs zero timers, fetches, or side effects when importing the worker index', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('fetch must not be called on import');
    });
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    try {
      vi.resetModules();
      const mod = await import('../src/index.js');
      expect(typeof mod.drainOtelBatch).toBe('function');
      expect(typeof mod.createWorkerLoop).toBe('function');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      expect(setIntervalSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      setTimeoutSpy.mockRestore();
      setIntervalSpy.mockRestore();
    }
  });
});

describe('createWorkerLoop', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops cleanly after reaching maxTicks without extra runs', async () => {
    const seen: number[] = [];
    const loop = createWorkerLoop({
      name: 'bounded-test',
      intervalMs: 5,
      maxTicks: 3,
      runTick: async (tick) => {
        seen.push(tick);
      },
    });

    expect(loop.isRunning()).toBe(false);
    loop.start();
    expect(loop.isRunning()).toBe(true);

    await vi.waitFor(() => {
      expect(loop.isRunning()).toBe(false);
    });

    expect(seen).toEqual([1, 2, 3]);
    expect(loop.stats()).toMatchObject({
      name: 'bounded-test',
      running: false,
      inFlight: false,
      ticksStarted: 3,
      ticksCompleted: 3,
      ticksFailed: 0,
    });
    expect(loop.stats().lastTickAt).not.toBeNull();
    expect(loop.stats().lastErrorAt).toBeNull();
  });

  it('never runs overlapping ticks even when a tick exceeds intervalMs', async () => {
    let active = 0;
    let maxActive = 0;
    const loop = createWorkerLoop({
      name: 'no-overlap',
      intervalMs: 1,
      maxTicks: 3,
      runTick: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
      },
    });

    loop.start();
    await vi.waitFor(() => {
      expect(loop.isRunning()).toBe(false);
    }, { timeout: 2000 });

    expect(maxActive).toBe(1);
    expect(loop.stats().ticksCompleted).toBe(3);
  });

  it('catches tick errors, reports them to onError, and keeps looping', async () => {
    const errors: Array<{ message: string; tick: number }> = [];
    const loop = createWorkerLoop({
      name: 'resilient',
      intervalMs: 1,
      maxTicks: 3,
      runTick: async (tick) => {
        if (tick === 2) throw new Error('boom on tick 2');
      },
      onError: (err, ctx) => {
        errors.push({
          message: err instanceof Error ? err.message : String(err),
          tick: ctx.tick,
        });
      },
    });

    loop.start();
    await vi.waitFor(() => {
      expect(loop.isRunning()).toBe(false);
    });

    expect(errors).toEqual([{ message: 'boom on tick 2', tick: 2 }]);
    expect(loop.stats()).toMatchObject({
      ticksStarted: 3,
      ticksCompleted: 2,
      ticksFailed: 1,
    });
    expect(loop.stats().lastErrorAt).not.toBeNull();
  });

  it('stop() cancels pending timers and awaits the in-flight tick cleanly', async () => {
    let tickStarted!: () => void;
    let releaseTick!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      tickStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseTick = resolve;
    });

    let finished = false;
    const loop = createWorkerLoop({
      name: 'stoppable',
      intervalMs: 5,
      runTick: async () => {
        tickStarted();
        await gate;
        finished = true;
      },
    });

    loop.start();
    await startedPromise;
    expect(loop.stats().inFlight).toBe(true);

    const stopPromise = loop.stop();
    expect(loop.isRunning()).toBe(false);
    expect(finished).toBe(false);

    releaseTick();
    await stopPromise;
    expect(finished).toBe(true);
    expect(loop.stats().inFlight).toBe(false);
    expect(loop.stats().ticksCompleted).toBe(1);
  });
});

describe('drainOtelBatch', () => {
  const servers: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await s.close();
    }
  });

  it('is a no-op when disabled and never invokes fetch or decryptHeaders', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const decryptHeaders = vi.fn();

    const result = await drainOtelBatch({
      config: {
        enabled: false,
        endpointUrl: 'http://insecure.example.com/v1/logs',
        encryptedHeaders: 'ciphertext',
      },
      events: [{ id: 'evt-1', type: 'test' }],
      fetchImpl,
      decryptHeaders,
    });

    expect(result).toEqual({ ok: true, status: 204, deliveredCount: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(decryptHeaders).not.toHaveBeenCalled();
  });

  it('enforces HTTPS for non-loopback endpoints', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await drainOtelBatch({
      config: {
        enabled: true,
        endpointUrl: 'http://collector.example.com/v1/logs',
      },
      events: [{ id: 'evt-1', type: 'test' }],
      fetchImpl,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(false);
      expect(result.code).toBe('insecure_endpoint');
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('delivers OTLP JSON over loopback HTTP with decrypted auth headers', async () => {
    let receivedAuth = '';
    let receivedContentType = '';
    let receivedBody = '';

    const server = await startLoopbackServer((req, res, body) => {
      receivedAuth = String(req.headers.authorization ?? '');
      receivedContentType = String(req.headers['content-type'] ?? '');
      receivedBody = body;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    servers.push(server);

    const decryptHeaders = vi.fn(async (cipher: string) => {
      expect(cipher).toBe('enc:secret');
      return { authorization: 'Bearer top-secret-token-value' };
    });

    const result = await drainOtelBatch({
      config: {
        enabled: true,
        endpointUrl: server.url,
        encryptedHeaders: 'enc:secret',
      },
      events: [
        { id: 'evt-1', type: 'message.created', timestamp: '2026-12-31T00:00:00.000Z' },
        { id: 'evt-2', type: 'message.updated' },
      ],
      decryptHeaders,
      timeoutMs: 5000,
    });

    expect(result).toEqual({ ok: true, status: 200, deliveredCount: 2 });
    expect(decryptHeaders).toHaveBeenCalledOnce();
    expect(receivedAuth).toBe('Bearer top-secret-token-value');
    expect(receivedContentType).toContain('application/json');
    const parsed = JSON.parse(receivedBody) as {
      resourceLogs: Array<{ scopeLogs: Array<{ logRecords: unknown[] }> }>;
    };
    expect(parsed.resourceLogs[0]?.scopeLogs[0]?.logRecords).toHaveLength(2);
  });

  it('redacts decrypted header values if network error messages contain them', async () => {
    const secretToken = 'super-secret-otel-token-98765';
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error(`connection failed using Bearer ${secretToken}`);
    });

    const result = await drainOtelBatch({
      config: {
        enabled: true,
        endpointUrl: 'https://collector.example.com/v1/logs',
        encryptedHeaders: 'enc:blob',
      },
      events: [{ id: 'evt-1' }],
      decryptHeaders: async () => ({ authorization: `Bearer ${secretToken}` }),
      fetchImpl,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(true);
      expect(result.code).toBe('network_error');
      expect(result.message).not.toContain(secretToken);
      expect(result.message).toContain('[REDACTED]');
    }
  });

  it('never leaks decryptHeaders failure details', async () => {
    const secret = 'raw-header-secret-xyz';
    const result = await drainOtelBatch({
      config: {
        enabled: true,
        endpointUrl: 'https://collector.example.com/v1/logs',
        encryptedHeaders: 'enc:bad',
      },
      events: [{ id: 'evt-1' }],
      decryptHeaders: async () => {
        throw new Error(`bad cipher containing ${secret}`);
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(false);
      expect(result.code).toBe('headers_decrypt_failed');
      expect(result.message).not.toContain(secret);
    }
  });

  it('uses redirect: error and rejects 3xx responses from a loopback server', async () => {
    const redirectServer = await startLoopbackServer((_req, res) => {
      res.writeHead(302, { location: 'http://127.0.0.1:1/never' });
      res.end();
    });
    servers.push(redirectServer);

    const result = await drainOtelBatch({
      config: {
        enabled: true,
        endpointUrl: redirectServer.url,
      },
      events: [{ id: 'evt-redirect' }],
      timeoutMs: 5000,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(false);
      expect(result.code).toBe('redirect_rejected');
    }
  });

  it('classifies timeouts and 5xx as retryable, and 4xx as non-retryable', async () => {
    const slowServer = await startLoopbackServer((_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end();
        }
      }, 250);
    });
    servers.push(slowServer);

    const timeoutResult = await drainOtelBatch({
      config: { enabled: true, endpointUrl: slowServer.url },
      events: [{ id: 'evt-timeout' }],
      timeoutMs: 30,
    });
    expect(timeoutResult.ok).toBe(false);
    if (!timeoutResult.ok) {
      expect(timeoutResult.retryable).toBe(true);
      expect(timeoutResult.code).toBe('timeout');
    }

    const server503 = await startLoopbackServer((_req, res) => {
      res.writeHead(503);
      res.end('unavailable');
    });
    servers.push(server503);

    const res503 = await drainOtelBatch({
      config: { enabled: true, endpointUrl: server503.url },
      events: [{ id: 'evt-503' }],
    });
    expect(res503).toEqual({
      ok: false,
      retryable: true,
      code: 'http_retryable_error',
      message: 'OTLP endpoint returned HTTP 503',
    });

    const server400 = await startLoopbackServer((_req, res) => {
      res.writeHead(400);
      res.end('bad payload');
    });
    servers.push(server400);

    const res400 = await drainOtelBatch({
      config: { enabled: true, endpointUrl: server400.url },
      events: [{ id: 'evt-400' }],
    });
    expect(res400).toEqual({
      ok: false,
      retryable: false,
      code: 'http_client_error',
      message: 'OTLP endpoint returned HTTP 400',
    });
  });
});
