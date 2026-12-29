import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrokerProtocolError,
  runBrokerTurn,
  type BrokerToolDefinition,
  type BrokerUsage,
} from './open-broker-protocol.js';

type CapturedRequest = {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
  body: any;
};

const servers: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()));
});

function sse(events: Array<Record<string, unknown>>): string {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

async function startBroker(
  handler: (req: any, res: ServerResponse, body: any) => void | Promise<void>,
) {
  const requests: CapturedRequest[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body: any = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    requests.push({ method: req.method, url: req.url, headers: req.headers, body });
    await handler(req, res, body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const close = async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  servers.push(close);
  return { baseUrl: `http://127.0.0.1:${port}/v1/model-gateway`, requests, close };
}

function credential(baseUrl: string) {
  return { baseUrl, apiKey: 'broker-run-token', model: 'broker-selected-model' };
}

function textTurn(usage: BrokerUsage = { input_tokens: 11, output_tokens: 7 }) {
  return [
    {
      type: 'message_start',
      message: {
        usage: {
          input_tokens: usage.input_tokens,
          cache_creation_input_tokens: 2,
          cache_read_input_tokens: 3,
        },
      },
    },
    { type: 'ping' },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn' },
      usage: { output_tokens: usage.output_tokens },
    },
    { type: 'message_stop' },
  ];
}

const bashTool: BrokerToolDefinition = {
  name: 'Bash',
  description: 'Run a command in the workspace sandbox',
  input_schema: {
    type: 'object',
    properties: { command: { type: 'string' } },
    required: ['command'],
  },
};

function toolTurn(name: string) {
  return [
    { type: 'message_start', message: { usage: { input_tokens: 5 } } },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'toolu_1', name, input: {} },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: '{"command":"echo ok"}' },
    },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 3 } },
    { type: 'message_stop' },
  ];
}

describe('bounded open broker protocol slice', () => {
  it('exchanges one streaming /v1/messages turn and accumulates usage', async () => {
    const broker = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textTurn()));
    });
    const deltas: string[] = [];
    const result = await runBrokerTurn({
      credential: credential(broker.baseUrl),
      prompt: 'hello',
      onTextDelta: (delta) => deltas.push(delta),
    });

    expect(broker.requests).toHaveLength(1);
    const request = broker.requests[0]!;
    expect(request.method).toBe('POST');
    expect(request.url).toBe('/v1/model-gateway/v1/messages');
    expect(request.headers.authorization).toBe('Bearer broker-run-token');
    expect(request.headers.accept).toBe('text/event-stream');
    expect(request.headers['content-type']).toContain('application/json');
    expect(request.body).toMatchObject({
      model: 'broker-selected-model',
      stream: true,
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(request.body.tools).toBeUndefined();

    expect(deltas).toEqual(['Hel', 'lo']);
    expect(result.stopReason).toBe('end_turn');
    expect(result.content).toEqual([{ type: 'text', text: 'Hello' }]);
    expect(result.usage).toEqual({
      input_tokens: 11,
      output_tokens: 7,
      cache_creation_input_tokens: 2,
      cache_read_input_tokens: 3,
    });
    expect(result.toolRefusals).toEqual([]);
  });

  it('uses only the run-credential endpoint and fails closed without a credential', async () => {
    const decoy = await startBroker((_req, res) => {
      res.writeHead(500);
      res.end();
    });
    const broker = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textTurn()));
    });
    const previousBase = process.env.ANTHROPIC_BASE_URL;
    const previousKey = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_BASE_URL = decoy.baseUrl;
    process.env.ANTHROPIC_API_KEY = 'ambient-env-key';
    try {
      await runBrokerTurn({ credential: credential(broker.baseUrl), prompt: 'hello' });
      expect(broker.requests).toHaveLength(1);
      expect(decoy.requests).toHaveLength(0);
    } finally {
      if (previousBase === undefined) delete process.env.ANTHROPIC_BASE_URL;
      else process.env.ANTHROPIC_BASE_URL = previousBase;
      if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = previousKey;
    }

    const fetchSpy = () => {
      throw new Error('fetch must not be called for a missing destination');
    };
    await expect(
      runBrokerTurn({
        credential: { baseUrl: null, apiKey: 'key', model: 'm' },
        prompt: 'hello',
        fetchImpl: fetchSpy as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'BROKER_ENDPOINT_MISSING' });
    await expect(
      runBrokerTurn({
        credential: { baseUrl: broker.baseUrl, apiKey: '', model: 'm' },
        prompt: 'hello',
        fetchImpl: fetchSpy as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'BROKER_CREDENTIAL_MISSING' });
    await expect(
      runBrokerTurn({
        credential: {
          baseUrl: 'http://broker.example.test/v1/model-gateway',
          apiKey: 'k',
          model: 'm',
        },
        prompt: 'hello',
        fetchImpl: fetchSpy as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'BROKER_ENDPOINT_INSECURE' });
  });

  it('does not follow redirects to another destination', async () => {
    const target = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textTurn()));
    });
    const redirector = await startBroker((_req, res) => {
      res.writeHead(302, { location: `${target.baseUrl}/v1/messages` });
      res.end();
    });
    await expect(
      runBrokerTurn({ credential: credential(redirector.baseUrl), prompt: 'hello' }),
    ).rejects.toBeInstanceOf(Error);
    expect(redirector.requests).toHaveLength(1);
    expect(target.requests).toHaveLength(0);
  });

  it('aborts a streaming exchange with the caller signal and never retries', async () => {
    const controller = new AbortController();
    const broker = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        sse([
          { type: 'message_start', message: { usage: { input_tokens: 1 } } },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'partial' } },
        ]),
      );
      // Leave the stream open; cancellation must end the exchange.
    });
    await expect(
      runBrokerTurn({
        credential: credential(broker.baseUrl),
        prompt: 'hello',
        signal: controller.signal,
        onTextDelta: () => controller.abort(),
      }),
    ).rejects.toBeInstanceOf(Error);
    expect(broker.requests).toHaveLength(1);
  });

  it('does not fall back or retry when the broker answers with an error', async () => {
    const fallback = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textTurn()));
    });
    const broker = await startBroker((_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          type: 'error',
          error: { type: 'permission_error', code: 'budget_exceeded' },
        }),
      );
    });
    await expect(
      runBrokerTurn({ credential: credential(broker.baseUrl), prompt: 'hello' }),
    ).rejects.toMatchObject({ code: 'BROKER_HTTP_ERROR', status: 403 });
    expect(broker.requests).toHaveLength(1);
    expect(fallback.requests).toHaveLength(0);
  });

  it('classifies the run budget marker on HTTP 403 and stops without a fallback request', async () => {
    const broker = await startBroker((_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          type: 'error',
          error: {
            type: 'permission_error',
            code: 'budget_exceeded',
            message: 'HEADWAYS_RUN_BUDGET_EXCEEDED: run spending ceiling reached',
          },
        }),
      );
    });
    await expect(
      runBrokerTurn({ credential: credential(broker.baseUrl), prompt: 'hello' }),
    ).rejects.toMatchObject({ code: 'BROKER_BUDGET_EXCEEDED', status: 403 });
    expect(broker.requests).toHaveLength(1);
  });

  it('advertises only caller-provided tools and refuses tool use without executing anything', async () => {
    const broker = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolTurn('Bash')));
    });
    const toolUses: unknown[] = [];
    const result = await runBrokerTurn({
      credential: credential(broker.baseUrl),
      prompt: 'hello',
      tools: [bashTool],
      onToolUse: (call) => toolUses.push(call),
    });

    expect(broker.requests).toHaveLength(1);
    expect(broker.requests[0]!.body.tools).toEqual([bashTool]);
    expect(toolUses).toEqual([{ id: 'toolu_1', name: 'Bash', input: { command: 'echo ok' } }]);
    expect(result.stopReason).toBe('tool_use');
    expect(result.content).toEqual([
      { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'echo ok' } },
    ]);
    expect(result.toolRefusals).toEqual([
      {
        id: 'toolu_1',
        name: 'Bash',
        behavior: 'deny',
        message: 'tool execution is not enabled in this broker protocol slice',
      },
    ]);
    expect(result.usage).toEqual({ input_tokens: 5, output_tokens: 3 });
  });

  it('refuses an unadvertised tool and validates the injected executor decision', async () => {
    const broker = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolTurn('Write')));
    });
    const executorCalls: unknown[] = [];
    const unadvertised = await runBrokerTurn({
      credential: credential(broker.baseUrl),
      prompt: 'hello',
      executeTool: (call) => {
        executorCalls.push(call);
        return { behavior: 'deny', message: 'never' };
      },
    });
    expect(broker.requests[0]!.body.tools).toBeUndefined();
    expect(executorCalls).toEqual([]);
    expect(unadvertised.toolRefusals[0]).toMatchObject({
      id: 'toolu_1',
      name: 'Write',
      behavior: 'deny',
      message: 'tool was not advertised for this run',
    });

    const injected: unknown[] = [];
    const withExecutor = await runBrokerTurn({
      credential: credential(broker.baseUrl),
      prompt: 'hello',
      tools: [{ ...bashTool, name: 'Write' }],
      executeTool: (call) => {
        injected.push(call);
        return { behavior: 'deny', message: 'refused by injected executor' };
      },
    });
    expect(injected).toEqual([{ id: 'toolu_1', name: 'Write', input: { command: 'echo ok' } }]);
    expect(withExecutor.toolRefusals[0]!.message).toBe('refused by injected executor');

    await expect(
      runBrokerTurn({
        credential: credential(broker.baseUrl),
        prompt: 'hello',
        tools: [{ ...bashTool, name: 'Write' }],
        // An allow decision must carry its explicit text result.
        executeTool: (() => ({ behavior: 'allow' })) as never,
      }),
    ).rejects.toMatchObject({ code: 'BROKER_TOOL_EXECUTION_UNSUPPORTED' });
  });

  it('relays an explicitly allowed tool result without inventing content', async () => {
    const broker = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolTurn('list_routines')));
    });
    const result = await runBrokerTurn({
      credential: credential(broker.baseUrl),
      prompt: 'hello',
      tools: [{ ...bashTool, name: 'list_routines' }],
      executeTool: () => ({ behavior: 'allow', content: '- A — id=r1', isError: false }),
    });
    expect(result.stopReason).toBe('tool_use');
    expect(result.toolRefusals).toEqual([]);
    expect(result.toolOutcomes).toEqual([
      {
        id: 'toolu_1',
        name: 'list_routines',
        behavior: 'allow',
        content: '- A — id=r1',
        isError: false,
      },
    ]);
  });

  it('executes no tool callback until the broker stream is complete and valid', async () => {
    const cases: Array<{ events: Array<Record<string, unknown>>; code: string }> = [
      { events: toolTurn('Bash').slice(0, 4), code: 'BROKER_STREAM_INCOMPLETE' },
      {
        events: [
          ...toolTurn('Bash').slice(0, 5),
          { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
          { type: 'content_block_stop', index: 1 },
          { type: 'message_stop' },
        ],
        code: 'BROKER_SSE_ORDER',
      },
    ];
    for (const { events, code } of cases) {
      const broker = await startBroker((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(sse(events));
      });
      const executorCalls: unknown[] = [];
      const toolUses: unknown[] = [];
      await expect(
        runBrokerTurn({
          credential: credential(broker.baseUrl),
          prompt: 'hello',
          tools: [bashTool],
          executeTool: (call) => {
            executorCalls.push(call);
            return { behavior: 'deny', message: 'never' };
          },
          onToolUse: (call) => toolUses.push(call),
        }),
      ).rejects.toMatchObject({ code });
      expect(executorCalls).toEqual([]);
      expect(toolUses).toEqual([]);
    }
  });

  it('rejects a truncated broker stream instead of reporting a successful result', async () => {
    const broker = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        sse([
          { type: 'message_start', message: { usage: { input_tokens: 1 } } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'partial' } },
        ]),
      );
    });
    await expect(
      runBrokerTurn({ credential: credential(broker.baseUrl), prompt: 'hello' }),
    ).rejects.toBeInstanceOf(BrokerProtocolError);
  });

  it('rejects query or fragment in the broker endpoint instead of rewriting the URL', async () => {
    const fetchSpy = () => {
      throw new Error('fetch must not be called for an invalid destination');
    };
    for (const baseUrl of [
      'https://broker.example.test/v1/model-gateway?tenant=x',
      'https://broker.example.test/v1/model-gateway#frag',
    ]) {
      await expect(
        runBrokerTurn({
          credential: { baseUrl, apiKey: 'k', model: 'm' },
          prompt: 'hello',
          fetchImpl: fetchSpy as typeof fetch,
        }),
      ).rejects.toMatchObject({ code: 'BROKER_ENDPOINT_INVALID' });
    }
  });

  it('requires non-negative safe integer usage on every reported counter', async () => {
    for (const usage of [
      { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 1.5 },
      { input_tokens: -3, output_tokens: 1 },
      { input_tokens: 1, output_tokens: -2 },
      { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: -1 },
      { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      const broker = await startBroker((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(sse([{ type: 'message_start', message: { usage } }, { type: 'message_stop' }]));
      });
      await expect(
        runBrokerTurn({ credential: credential(broker.baseUrl), prompt: 'hello' }),
      ).rejects.toMatchObject({ code: 'BROKER_USAGE_INVALID' });
    }

    const missing = await startBroker((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse([{ type: 'message_start', message: {} }, { type: 'message_stop' }]));
    });
    await expect(
      runBrokerTurn({ credential: credential(missing.baseUrl), prompt: 'hello' }),
    ).rejects.toMatchObject({ code: 'BROKER_USAGE_INVALID' });
  });

  it('rejects malformed SSE ordering instead of reporting an empty success', async () => {
    const cases = [
      [{ type: 'message_stop' }],
      [
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ],
      [
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ],
      [
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'message_stop' },
      ],
      [
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_stop' },
      ],
      [
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_stop' },
      ],
      [
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ],
    ];
    for (const events of cases) {
      const broker = await startBroker((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(sse(events));
      });
      await expect(
        runBrokerTurn({ credential: credential(broker.baseUrl), prompt: 'hello' }),
      ).rejects.toBeInstanceOf(BrokerProtocolError);
    }
  });

  it('cancels the response body on HTTP errors and malformed SSE so the server cleans up', async () => {
    const httpError = { closed: false };
    const httpBroker = await startBroker((_req, res) => {
      res.on('close', () => {
        httpError.closed = true;
      });
      res.writeHead(403, { 'content-type': 'application/json' });
      res.write('{"type":"error"');
    });
    await expect(
      runBrokerTurn({ credential: credential(httpBroker.baseUrl), prompt: 'hello' }),
    ).rejects.toMatchObject({ code: 'BROKER_HTTP_ERROR' });
    await vi.waitFor(() => expect(httpError.closed).toBe(true), { timeout: 500 });

    const badSse = { closed: false };
    const badBroker = await startBroker((_req, res) => {
      res.on('close', () => {
        badSse.closed = true;
      });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message_start\ndata: {not json}\n\n');
    });
    await expect(
      runBrokerTurn({ credential: credential(badBroker.baseUrl), prompt: 'hello' }),
    ).rejects.toMatchObject({ code: 'BROKER_SSE_INVALID' });
    await vi.waitFor(() => expect(badSse.closed).toBe(true), { timeout: 500 });
  });
});
