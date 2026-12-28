import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  backoffSeconds,
  classifySourceRelevance,
  DECISIONS_MAX_ATTEMPTS,
  DECISIONS_MAX_RESPONSE_BYTES,
  DECISIONS_TIMEOUT_MS,
} from './index.js';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const args = {
  instructions: 'Is this a client brief?',
  input: 'Source metadata: {}\nSource content:\nPlease prepare a proposal.',
  questionName: 'source_relevance_test',
  endpoint: 'https://semantic.example.test/v1/decisions',
  apiKey: 'test-key',
  model: 'operator-chosen-model',
};

const okBody = {
  model: 'operator-chosen-model',
  answers: [{ type: 'predicate', name: 'source_relevance_test', probability: 0.87 }],
  usage: { input_tokens: 42, total_tokens: 42 },
};

describe('source relevance provider adapter (operator-configured)', () => {
  it('returns a finite named probability and usage using the explicit endpoint and model', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(okBody));
    const result = await classifySourceRelevance({ ...args, fetchImpl });
    expect(result).toEqual({
      kind: 'ok',
      probability: 0.87,
      model: 'operator-chosen-model',
      usage: { input_tokens: 42, total_tokens: 42 },
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(args.endpoint);
    expect(init.redirect).toBe('error');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: 'operator-chosen-model',
      input: args.input,
      questions: [{ type: 'predicate', name: 'source_relevance_test' }],
    });
  });

  it('requires explicit endpoint, model and key and ignores ambient provider environment', async () => {
    const keys = [
      'OPENAI_API_KEY',
      'OPENAI_DECISIONS_MODEL',
      'OPENAI_BASE_URL',
      'DECISIONS_ENDPOINT',
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    process.env.OPENAI_API_KEY = 'ambient-key';
    process.env.OPENAI_DECISIONS_MODEL = 'ambient-model';
    process.env.OPENAI_BASE_URL = 'https://ambient.example.test/v1/decisions';
    process.env.DECISIONS_ENDPOINT = 'https://ambient.example.test/v1/decisions';
    try {
      const fetchImpl = vi.fn();
      for (const missing of [
        { apiKey: undefined },
        { model: undefined },
        { endpoint: undefined },
        { apiKey: '   ' },
        { model: '' },
        { endpoint: '' },
      ]) {
        const result = await classifySourceRelevance({
          ...args,
          ...missing,
          fetchImpl,
        } as never);
        expect(result).toMatchObject({ kind: 'fatal', code: 'provider_unavailable' });
      }
      expect(fetchImpl).not.toHaveBeenCalled();

      const explicit = vi.fn(async () => jsonResponse(okBody));
      expect(await classifySourceRelevance({ ...args, fetchImpl: explicit })).toMatchObject({
        kind: 'ok',
      });
      const [url, init] = explicit.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(args.endpoint);
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
      expect(JSON.parse(String(init.body)).model).toBe('operator-chosen-model');
    } finally {
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  it('validates the operator endpoint before any request', async () => {
    const fetchImpl = vi.fn();
    for (const endpoint of [
      'not a url',
      'ftp://semantic.example.test/v1/decisions',
      'http://semantic.example.test/v1/decisions',
      'https://user:pass@semantic.example.test/v1/decisions',
    ]) {
      expect(
        await classifySourceRelevance({ ...args, endpoint, fetchImpl } as never),
      ).toMatchObject({ kind: 'fatal', code: 'provider_unavailable' });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts a loopback HTTP synthetic endpoint and uses it verbatim', async () => {
    const requests: Array<{ url?: string; auth?: string; body: Record<string, unknown> }> = [];
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      requests.push({
        url: req.url,
        auth: req.headers.authorization,
        body: JSON.parse(raw) as Record<string, unknown>,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(okBody));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const result = await classifySourceRelevance({
        ...args,
        endpoint: `http://127.0.0.1:${port}/v1/decisions`,
      });
      expect(result).toMatchObject({ kind: 'ok', probability: 0.87 });
      expect(requests).toHaveLength(1);
      expect(requests[0]!.url).toBe('/v1/decisions');
      expect(requests[0]!.auth).toBe('Bearer test-key');
      expect(requests[0]!.body['model']).toBe('operator-chosen-model');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('does not follow a redirect to another destination', async () => {
    const targetHits: string[] = [];
    const target = createServer((_req, res) => {
      targetHits.push('hit');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(okBody));
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetAddress = target.address();
    const targetPort = typeof targetAddress === 'object' && targetAddress ? targetAddress.port : 0;
    const redirector = createServer((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${targetPort}/v1/decisions` });
      res.end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, '127.0.0.1', resolve));
    const address = redirector.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const result = await classifySourceRelevance({
        ...args,
        endpoint: `http://127.0.0.1:${port}/v1/decisions`,
      });
      expect(result.kind).toBe('retryable');
      expect(targetHits).toHaveLength(0);
    } finally {
      await new Promise<void>((resolve) => redirector.close(() => resolve()));
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });

  it('preserves 401/403 status when the error body errors or stalls, and cancels it', async () => {
    for (const status of [401, 403]) {
      const errored = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error('body failed'));
        },
      });
      const result = await classifySourceRelevance({
        ...args,
        fetchImpl: async () => new Response(errored, { status }),
      });
      expect(result).toMatchObject({ kind: 'fatal', code: 'provider_auth' });
    }

    let cancelled = 0;
    const stalled = new ReadableStream<Uint8Array>({
      start() {},
      cancel() {
        cancelled += 1;
      },
    });
    const raced = await Promise.race([
      classifySourceRelevance({
        ...args,
        fetchImpl: async () => new Response(stalled, { status: 403 }),
      }),
      new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), 100)),
    ]);
    expect(raced).toMatchObject({ kind: 'fatal', code: 'provider_auth' });
    expect(cancelled).toBe(1);
  });

  it('caps streamed successful response bytes before decoding and JSON parsing', async () => {
    let cancelled = 0;
    const chunk = new TextEncoder().encode('x'.repeat(8 * 1024));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled += 1;
      },
    });
    const result = await classifySourceRelevance({
      ...args,
      fetchImpl: async () =>
        new Response(stream, {
          status: 200,
          headers: { 'content-type': 'application/json', 'content-length': '2' },
        }),
    });
    expect(result).toEqual({
      kind: 'fatal',
      code: 'provider_malformed',
      reason: 'response exceeds size limit',
    });
    expect(cancelled).toBe(1);
    expect(DECISIONS_MAX_RESPONSE_BYTES).toBe(64 * 1024);
  });

  it('distinguishes refusal and malformed responses from a non-match', async () => {
    const refusal = await classifySourceRelevance({
      ...args,
      fetchImpl: async () =>
        jsonResponse({ model: 'operator-chosen-model', answers: [{ type: 'refusal', name: 'x' }] }),
    });
    expect(refusal.kind).toBe('refused');

    const malformed = await classifySourceRelevance({
      ...args,
      fetchImpl: async () => jsonResponse({ model: 'operator-chosen-model', answers: [] }),
    });
    expect(malformed).toEqual({
      kind: 'fatal',
      code: 'provider_malformed',
      reason: 'response failed schema validation',
    });

    const outOfRange = await classifySourceRelevance({
      ...args,
      fetchImpl: async () =>
        jsonResponse({
          model: 'operator-chosen-model',
          answers: [{ type: 'predicate', name: 'x', probability: 1.4 }],
        }),
    });
    expect(outOfRange.kind).toBe('fatal');
  });

  it('maps 429 and 5xx to bounded retry eligibility with Retry-After', async () => {
    const limited = await classifySourceRelevance({
      ...args,
      fetchImpl: async () => jsonResponse({}, 429, { 'retry-after': '7' }),
    });
    expect(limited).toEqual({
      kind: 'retryable',
      reason: 'provider_http_429',
      retryAfterSeconds: 7,
    });

    const server = await classifySourceRelevance({
      ...args,
      fetchImpl: async () => jsonResponse({}, 503),
    });
    expect(server).toMatchObject({ kind: 'retryable', retryAfterSeconds: 5 });
  });

  it('fails hard on auth and rejection without calling another provider', async () => {
    const unauthorized = await classifySourceRelevance({
      ...args,
      fetchImpl: async () => jsonResponse({}, 401),
    });
    expect(unauthorized).toMatchObject({ kind: 'fatal', code: 'provider_auth' });
    const rejected = await classifySourceRelevance({
      ...args,
      fetchImpl: async () => jsonResponse({}, 400),
    });
    expect(rejected).toMatchObject({ kind: 'fatal', code: 'provider_rejected' });
  });

  it('treats oversized input as unsupported without truncation or a provider call', async () => {
    const fetchImpl = vi.fn();
    const result = await classifySourceRelevance({
      ...args,
      input: 'x'.repeat(513 * 1024),
      fetchImpl,
    });
    expect(result).toMatchObject({ kind: 'fatal', code: 'input_too_large' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends input at the 512 KiB boundary intact', async () => {
    const input = 'é'.repeat(256 * 1024);
    const fetchImpl = vi.fn(async () => jsonResponse(okBody));
    expect(await classifySourceRelevance({ ...args, input, fetchImpl })).toMatchObject({
      kind: 'ok',
    });
    expect(
      JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body))
        .input,
    ).toBe(input);
    const rejected = await classifySourceRelevance({ ...args, input: input + 'é', fetchImpl });
    expect(rejected).toMatchObject({ kind: 'fatal', code: 'input_too_large' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not start a provider request when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn();
    expect(
      await classifySourceRelevance({ ...args, signal: controller.signal, fetchImpl }),
    ).toEqual({ kind: 'retryable', reason: 'provider_timeout', retryAfterSeconds: 1 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps aborts to a retryable timeout and never logs input', async () => {
    const error = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const result = await classifySourceRelevance({
      ...args,
      fetchImpl: async () => {
        throw error;
      },
    });
    expect(result).toEqual({ kind: 'retryable', reason: 'provider_timeout', retryAfterSeconds: 1 });
    expect(JSON.stringify(result)).not.toContain('proposal');
  });

  it('uses full-jitter exponential backoff capped at 60s and three logical attempts', () => {
    expect(DECISIONS_MAX_ATTEMPTS).toBe(3);
    expect(backoffSeconds(1, () => 0)).toBe(1);
    expect(backoffSeconds(2, () => 0.999)).toBeLessThanOrEqual(3);
    expect(backoffSeconds(10, () => 0.999)).toBeLessThanOrEqual(61);
    expect(DECISIONS_TIMEOUT_MS).toBe(20_000);
  });
});
