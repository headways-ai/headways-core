import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBudgetTracker, type ModelPricing } from './budget.js';
import type { BrokerToolDefinition, BrokerUsage } from './open-broker-protocol.js';
import {
  buildRoutineLookupCatalog,
  createHttpPermissionClient,
  createRunRoutineLookupClient,
  routineLookupEligibility,
  RunnerBudgetExceededError,
  runRoutineLookupTurn,
  runToolTurn,
  type ListRoutinesFn,
} from './open-runner-tool-turn.js';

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

async function startServer(
  handler: (req: any, res: ServerResponse, body: any, index: number) => void | Promise<void>,
) {
  const requests: CapturedRequest[] = [];
  let index = 0;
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
    await handler(req, res, body, index++);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const close = async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  servers.push(close);
  return { baseUrl: `http://127.0.0.1:${port}`, requests, close };
}

function sse(events: Array<Record<string, unknown>>): string {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

function jsonResponse(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function usageStart(usage: BrokerUsage): Record<string, number> {
  return {
    input_tokens: usage.input_tokens,
    ...(usage.cache_creation_input_tokens !== undefined
      ? { cache_creation_input_tokens: usage.cache_creation_input_tokens }
      : {}),
    ...(usage.cache_read_input_tokens !== undefined
      ? { cache_read_input_tokens: usage.cache_read_input_tokens }
      : {}),
  };
}

function textEvents(text: string, usage: BrokerUsage): Array<Record<string, unknown>> {
  return [
    { type: 'message_start', message: { usage: usageStart(usage) } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn' },
      usage: { output_tokens: usage.output_tokens },
    },
    { type: 'message_stop' },
  ];
}

function toolEvents(
  name: string,
  input: Record<string, unknown>,
  usage: BrokerUsage = { input_tokens: 5, output_tokens: 3 },
): Array<Record<string, unknown>> {
  return [
    { type: 'message_start', message: { usage: usageStart(usage) } },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'toolu_1', name, input: {} },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'tool_use' },
      usage: { output_tokens: usage.output_tokens },
    },
    { type: 'message_stop' },
  ];
}

function credential(baseUrl: string) {
  return { baseUrl, apiKey: 'broker-run-token', model: 'broker-selected-model' };
}

const BUDGET_PRICING: ModelPricing = {
  inputUsdPerMillion: 2,
  outputUsdPerMillion: 10,
  cacheReadUsdPerMillion: 0.2,
  cacheWriteUsdPerMillion: 2.5,
};

async function startBroker(
  respond: (index: number, body: any, res: ServerResponse) => void | Promise<void>,
) {
  return startServer(async (_req, res, body, index) => respond(index, body, res));
}

async function startPermissionServer(respond: (body: any, res: ServerResponse) => void) {
  return startServer((_req, res, body) => respond(body, res));
}

function allow(_body: any, res: ServerResponse, decision: unknown = { behavior: 'allow' }) {
  jsonResponse(res, decision);
}

const weatherRoutineRows = [
  { id: 'r1', name: 'Weather digest', description: 'Daily forecast', isOwner: true },
  { id: 'r2', name: 'Weather alerts', description: '', isOwner: false },
];

const weatherLines =
  '- Weather digest — id=r1 (you own this): Daily forecast\n- Weather alerts — id=r2';

async function startLookupServer(
  respond?: (req: any, res: ServerResponse) => void | Promise<void>,
) {
  return startServer((req, res) => {
    if (respond) return respond(req, res);
    jsonResponse(res, { routines: weatherRoutineRows });
  });
}

function lookupClient(server: { baseUrl: string }, runId: string): ListRoutinesFn {
  return createRunRoutineLookupClient({
    baseUrl: server.baseUrl,
    runJwt: 'run-jwt',
    runId,
  });
}

function permissionClient(server: { baseUrl: string }) {
  return createHttpPermissionClient({ baseUrl: server.baseUrl, runJwt: 'run-jwt' });
}

describe('routine lookup eligibility', () => {
  it('offers the lookup under the existing authoring and wired diagnostic rules only', () => {
    expect(routineLookupEligibility({ kind: 'user_initiated' })).toEqual({
      authoringTools: true,
      debugWired: false,
      offersListRoutines: true,
    });
    expect(routineLookupEligibility({ kind: 'routine_builder' })).toEqual({
      authoringTools: false,
      debugWired: false,
      offersListRoutines: false,
    });
    expect(
      routineLookupEligibility({ kind: 'routine_builder', subject: { kind: 'routine' } }),
    ).toEqual({ authoringTools: true, debugWired: false, offersListRoutines: true });
    expect(
      routineLookupEligibility({ kind: 'source_triggered', sourceDocumentId: 'doc-1' }),
    ).toEqual({
      authoringTools: false,
      debugWired: false,
      offersListRoutines: false,
    });
    expect(
      routineLookupEligibility({ kind: 'user_initiated', routineDebugEligible: true }),
    ).toEqual({ authoringTools: true, debugWired: false, offersListRoutines: true });
    expect(
      routineLookupEligibility({
        kind: 'user_initiated',
        routineDebugEligible: true,
        debugReadToolsWired: true,
      }),
    ).toEqual({ authoringTools: true, debugWired: true, offersListRoutines: true });
    expect(
      routineLookupEligibility({
        kind: 'routine_builder',
        routineDebugEligible: true,
        debugReadToolsWired: true,
      }),
    ).toEqual({ authoringTools: false, debugWired: true, offersListRoutines: true });
    expect(
      routineLookupEligibility({
        kind: 'routine_builder',
        routineDebugEligible: true,
      }),
    ).toEqual({ authoringTools: false, debugWired: false, offersListRoutines: false });
    expect(
      routineLookupEligibility({
        kind: 'user_initiated',
        routineDebugEligible: true,
        debugReadToolsWired: true,
        sourceDocumentId: 'doc-1',
      }),
    ).toEqual({ authoringTools: true, debugWired: false, offersListRoutines: true });
    expect(
      routineLookupEligibility({
        kind: 'user_initiated',
        routineDebugEligible: true,
        debugReadToolsWired: true,
        replayOfRunId: 'run-old',
      }),
    ).toEqual({ authoringTools: true, debugWired: false, offersListRoutines: true });
    expect(
      routineLookupEligibility({
        kind: 'user_initiated',
        routineDebugEligible: true,
        debugReadToolsWired: true,
        replayWriteMode: 'read_only',
      }),
    ).toEqual({ authoringTools: true, debugWired: false, offersListRoutines: true });
    expect(
      routineLookupEligibility({
        kind: 'user_initiated',
        routineDebugEligible: true,
        debugReadToolsWired: true,
        subject: { kind: 'skill' },
      }),
    ).toEqual({ authoringTools: true, debugWired: false, offersListRoutines: true });
    expect(
      routineLookupEligibility({ kind: 'source_triggered', routineDebugEligible: true }),
    ).toEqual({ authoringTools: false, debugWired: false, offersListRoutines: false });
    expect(routineLookupEligibility({})).toEqual({
      authoringTools: false,
      debugWired: false,
      offersListRoutines: false,
    });
  });

  it('offers nothing when the run has no listRoutines handler even if the policy allows it', () => {
    const catalog = buildRoutineLookupCatalog({
      policy: { kind: 'user_initiated' },
    });
    expect(catalog.definitions).toEqual([]);
    expect(catalog.handlers.size).toBe(0);
  });
});

describe('open runner routine lookup turn', () => {
  it('executes the extracted list_routines handler over the authenticated run lookup contract and reports the tool result and summed usage', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else
        res.end(
          sse(textEvents('Use the Weather digest routine.', { input_tokens: 7, output_tokens: 2 })),
        );
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-1',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-1'),
      permission: permissionClient(permission),
      maxTurns: 2,
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toHaveLength(1);
    expect(lookup.requests[0]).toMatchObject({
      method: 'GET',
      url: '/v1/workspace/runs/run-1/routines?query=weather',
      headers: { authorization: 'Bearer run-jwt' },
    });
    expect(lookup.requests[0]!.headers['content-type']).toBe('application/json');

    expect(permission.requests).toHaveLength(1);
    expect(permission.requests[0]).toMatchObject({
      method: 'POST',
      url: '/v1/workspace/runs/run-1/permission-check',
      headers: { authorization: 'Bearer run-jwt' },
    });
    expect(permission.requests[0]!.body).toEqual({
      toolName: 'list_routines',
      input: { query: 'weather' },
      toolCallSeq: 1,
    });

    expect(broker.requests).toHaveLength(2);
    expect(broker.requests[0]!.body.tools).toEqual([
      {
        name: 'list_routines',
        description: expect.stringContaining('Look up existing routines'),
        input_schema: {
          type: 'object',
          properties: { query: { type: 'string', description: expect.any(String) } },
        },
      },
    ]);
    expect(JSON.stringify(broker.requests[0]!.body.tools)).not.toContain('run-debugging session');

    expect(broker.requests[1]!.body.messages).toEqual([
      { role: 'user', content: 'find the weather routine' },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: 'list_routines',
            input: { query: 'weather' },
          },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: weatherLines, is_error: false },
        ],
      },
    ]);
    expect(broker.requests[1]!.body.tools).toEqual(broker.requests[0]!.body.tools);

    expect(result.turns).toBe(2);
    expect(result.stopReason).toBe('end_turn');
    expect(result.content).toEqual([{ type: 'text', text: 'Use the Weather digest routine.' }]);
    expect(result.usage).toEqual({ input_tokens: 12, output_tokens: 5 });
    expect(result.toolOutcomes).toEqual([
      {
        id: 'toolu_1',
        name: 'list_routines',
        behavior: 'allow',
        content: weatherLines,
        isError: false,
      },
    ]);
  });

  it('uses the diagnostic purpose and hints only with both eligibility and wired debug capability', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Diagnosed.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer((_req, res) =>
      jsonResponse(res, {
        routines: [{ id: 'r1', name: 'Weather digest', description: '', isOwner: true }],
        truncated: false,
      }),
    );

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-2',
      policy: {
        kind: 'user_initiated',
        routineDebugEligible: true,
        debugReadToolsWired: true,
      },
      listRoutines: lookupClient(lookup, 'run-2'),
      permission: permissionClient(permission),
      prompt: 'diagnose my weather routine',
    });

    expect(lookup.requests).toHaveLength(1);
    expect(lookup.requests[0]!.url).toBe(
      '/v1/workspace/runs/run-2/routines?query=weather&purpose=routine_debug',
    );
    expect(JSON.stringify(broker.requests[0]!.body.tools)).toContain('run-debugging session');
    expect(broker.requests[0]!.body.tools[0].input_schema).toEqual({
      type: 'object',
      properties: { query: { type: 'string', description: expect.any(String) } },
    });
    expect(result.toolOutcomes[0]!.content).toBe(
      '- Weather digest — id=r1 (you own this)\n\nExactly one routine matches. Use r1 for the routine the person named.',
    );
    expect(result.usage).toEqual({ input_tokens: 6, output_tokens: 4 });

    const noCapability = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Authoring lookup.', { input_tokens: 1, output_tokens: 1 })));
    });
    const authoringLookup = await startLookupServer();
    const authoring = await runRoutineLookupTurn({
      credential: credential(noCapability.baseUrl),
      runId: 'run-2b',
      policy: { kind: 'user_initiated', routineDebugEligible: true },
      listRoutines: lookupClient(authoringLookup, 'run-2b'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });
    expect(authoringLookup.requests[0]!.url).toBe(
      '/v1/workspace/runs/run-2b/routines?query=weather',
    );
    expect(JSON.stringify(noCapability.requests[0]!.body.tools)).not.toContain(
      'run-debugging session',
    );
    expect(authoring.toolOutcomes[0]!.content).toBe(weatherLines);
  });

  it('never lets a model-supplied purpose argument turn an authoring lookup into a diagnostic lookup', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0)
        res.end(sse(toolEvents('list_routines', { query: 'weather', purpose: 'routine_debug' })));
      else res.end(sse(textEvents('Found.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-3',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-3'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toHaveLength(1);
    expect(lookup.requests[0]!.url).toBe('/v1/workspace/runs/run-3/routines?query=weather');
    expect(JSON.stringify(broker.requests[0]!.body.tools)).not.toContain('run-debugging session');
    expect(result.toolOutcomes[0]!.content).toBe(weatherLines);
    expect(permission.requests[0]!.body.input).toEqual({
      query: 'weather',
      purpose: 'routine_debug',
    });
  });

  it('relays an authenticated lookup HTTP error as an error tool result', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Lookup rejected.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer((_req, res) =>
      jsonResponse(res, { error: 'routine debug tools are not available in this session' }, 403),
    );

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-3b',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-3b'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toHaveLength(1);
    expect(result.toolOutcomes[0]).toMatchObject({
      behavior: 'allow',
      isError: true,
      content:
        'list_routines failed: {"error":"routine debug tools are not available in this session"}',
    });
    expect(broker.requests[1]!.body.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_1',
          content:
            'list_routines failed: {"error":"routine debug tools are not available in this session"}',
          is_error: true,
        },
      ],
    });
  });

  it('passes a denied permission verdict through without executing the handler', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else
        res.end(sse(textEvents('The lookup was denied.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) =>
      allow(body, res, { behavior: 'deny', message: 'not permitted to list routines' }),
    );
    const lookup = await startLookupServer();

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-4',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-4'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toEqual([]);
    expect(result.toolOutcomes).toEqual([
      {
        id: 'toolu_1',
        name: 'list_routines',
        behavior: 'deny',
        content: 'not permitted to list routines',
        isError: true,
      },
    ]);
    expect(broker.requests[1]!.body.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_1',
          content: 'not permitted to list routines',
          is_error: true,
        },
      ],
    });
    expect(result.content).toEqual([{ type: 'text', text: 'The lookup was denied.' }]);
  });

  it('executes the handler with the permission verdict updatedInput', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Found.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) =>
      allow(body, res, { behavior: 'allow', updatedInput: { query: 'alerts' } }),
    );
    const lookup = await startLookupServer();

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-4b',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-4b'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(lookup.requests[0]!.url).toBe('/v1/workspace/runs/run-4b/routines?query=alerts');
    expect(result.toolOutcomes[0]!.content).toBe(weatherLines);
  });

  it('fails closed when the permission gate asks without an approval channel', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Approval is required.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) =>
      allow(body, res, { behavior: 'ask', actionCardKind: 'tool_approval' }),
    );
    const lookup = await startLookupServer();

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-5',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-5'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toEqual([]);
    expect(result.toolOutcomes[0]).toMatchObject({
      behavior: 'deny',
      isError: true,
      content: 'tool requires approval but no input channel is armed',
    });
  });

  it('executes the handler after an approval-channel decision allows an asked tool', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Approved.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) =>
      allow(body, res, { behavior: 'ask', actionCardKind: 'tool_approval' }),
    );
    const lookup = await startLookupServer();
    const approvals: unknown[] = [];

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-5b',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-5b'),
      permission: permissionClient(permission),
      requestApproval: async (args) => {
        approvals.push(args);
        return { decision: 'approve' };
      },
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toHaveLength(1);
    expect(approvals).toEqual([
      {
        toolName: 'list_routines',
        input: { query: 'weather' },
        toolCallSeq: 1,
        actionCardKind: 'tool_approval',
      },
    ]);
    expect(result.toolOutcomes[0]).toMatchObject({ behavior: 'allow', content: weatherLines });
  });

  it('denies when the permission check is unreachable instead of executing the handler', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Gate unreachable.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((_body, res) =>
      jsonResponse(res, { error: 'boom' }, 500),
    );
    const lookup = await startLookupServer();

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-6',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-6'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toEqual([]);
    expect(result.toolOutcomes[0]).toMatchObject({
      behavior: 'deny',
      isError: true,
    });
    expect(result.toolOutcomes[0]!.content).toContain('permission gate unreachable');
  });

  it('denies an allowed tool when no handler is registered for it', async () => {
    const definition: BrokerToolDefinition = {
      name: 'list_routines',
      description: 'advertised without a registered handler',
      input_schema: { type: 'object', properties: { query: { type: 'string' } } },
    };
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('No handler.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    const catalog = buildRoutineLookupCatalog({
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-7'),
    });
    const result = await runToolTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-7',
      catalog: { definitions: [definition], handlers: new Map() },
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(catalog.handlers.size).toBe(1);
    expect(lookup.requests).toEqual([]);
    expect(result.toolOutcomes[0]).toMatchObject({
      behavior: 'deny',
      isError: true,
      content: 'no handler is registered for this tool',
    });
  });

  it('does not advertise or execute the lookup for a policy that does not expose it', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' })));
      else res.end(sse(textEvents('Not available.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-8',
      policy: { kind: 'source_triggered', sourceDocumentId: 'doc-1' },
      listRoutines: lookupClient(lookup, 'run-8'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
    });

    expect(lookup.requests).toEqual([]);
    expect(permission.requests).toEqual([]);
    expect(broker.requests[0]!.body.tools).toBeUndefined();
    expect(result.toolOutcomes[0]).toMatchObject({
      behavior: 'deny',
      isError: true,
      content: 'tool was not advertised for this run',
    });
  });

  it('executes no tool when the broker stream is truncated after a complete tool_use block', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolEvents('list_routines', { query: 'weather' }).slice(0, 4)));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-8b',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-8b'),
        permission: permissionClient(permission),
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'BROKER_STREAM_INCOMPLETE' });

    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
    expect(broker.requests).toHaveLength(1);
  });

  it('executes no tool when the broker stream becomes invalid after a complete tool_use block', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        sse([
          ...toolEvents('list_routines', { query: 'weather' }).slice(0, 5),
          { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
          { type: 'content_block_stop', index: 1 },
          { type: 'message_stop' },
        ]),
      );
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-8c',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-8c'),
        permission: permissionClient(permission),
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'BROKER_SSE_ORDER' });

    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
    expect(broker.requests).toHaveLength(1);
  });

  it('aborts a pending permission check and reaches the loopback connection without running the handler', async () => {
    const controller = new AbortController();
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolEvents('list_routines', { query: 'weather' })));
    });
    const permissionClosed = { state: false };
    const permission = await startPermissionServer((_body, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"behavior":"allow"}');
      res.on('close', () => {
        permissionClosed.state = true;
      });
    });
    const lookup = await startLookupServer();

    const turn = runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-9a',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-9a'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(permission.requests).toHaveLength(1), { timeout: 1000 });
    controller.abort();

    await expect(turn).rejects.toMatchObject({ code: 'BROKER_ABORTED' });
    await vi.waitFor(() => expect(permissionClosed.state).toBe(true), { timeout: 1000 });
    expect(lookup.requests).toEqual([]);
    expect(broker.requests).toHaveLength(1);
  });

  it('aborts a pending lookup request and reaches the loopback connection without a follow-up turn', async () => {
    const controller = new AbortController();
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolEvents('list_routines', { query: 'weather' })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookupClosed = { state: false };
    const lookup = await startLookupServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"routines":[');
      res.on('close', () => {
        lookupClosed.state = true;
      });
    });

    const turn = runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-9b',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-9b'),
      permission: permissionClient(permission),
      prompt: 'find the weather routine',
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(lookup.requests).toHaveLength(1), { timeout: 1000 });
    controller.abort();

    await expect(turn).rejects.toMatchObject({ code: 'BROKER_ABORTED' });
    await vi.waitFor(() => expect(lookupClosed.state).toBe(true), { timeout: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(broker.requests).toHaveLength(1);
    expect(permission.requests).toHaveLength(1);
  });

  it('stops on the broker run-budget rejection and does not continue the loop', async () => {
    const broker = await startBroker((index, _body, res) => {
      if (index === 0) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(sse(toolEvents('list_routines', { query: 'weather' })));
        return;
      }
      jsonResponse(
        res,
        {
          type: 'error',
          error: {
            type: 'permission_error',
            code: 'budget_exceeded',
            message: 'HEADWAYS_RUN_BUDGET_EXCEEDED: run spending ceiling reached',
          },
        },
        403,
      );
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-10',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-10'),
        permission: permissionClient(permission),
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'BROKER_BUDGET_EXCEEDED', status: 403 });

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(lookup.requests).toHaveLength(1);
    expect(permission.requests).toHaveLength(1);
    expect(broker.requests).toHaveLength(2);
  });

  it('does not execute the handler when the first broker call is already budget-rejected', async () => {
    const broker = await startBroker((_index, _body, res) =>
      jsonResponse(
        res,
        {
          type: 'error',
          error: {
            type: 'permission_error',
            code: 'budget_exceeded',
            message: 'HEADWAYS_RUN_BUDGET_EXCEEDED: run spending ceiling reached',
          },
        },
        403,
      ),
    );
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-11',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-11'),
        permission: permissionClient(permission),
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'BROKER_BUDGET_EXCEEDED', status: 403 });

    expect(lookup.requests).toEqual([]);
    expect(permission.requests).toEqual([]);
    expect(broker.requests).toHaveLength(1);
  });

  it('rejects an invalid maxTurns before any broker call', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textEvents('Never called.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    for (const maxTurns of [0, -1, 1.5, Number.NaN]) {
      await expect(
        runRoutineLookupTurn({
          credential: credential(broker.baseUrl),
          runId: 'run-12',
          policy: { kind: 'user_initiated' },
          listRoutines: lookupClient(lookup, 'run-12'),
          permission: permissionClient(permission),
          maxTurns,
          prompt: 'find the weather routine',
        }),
      ).rejects.toMatchObject({ code: 'RUNNER_MAX_TURNS_INVALID' });
    }
    expect(broker.requests).toEqual([]);
    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
  });

  it('does not execute a tool on the terminal exchange when the turn limit leaves no continuation', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolEvents('list_routines', { query: 'weather' })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-13',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-13'),
        permission: permissionClient(permission),
        maxTurns: 1,
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'RUNNER_TURN_LIMIT' });

    expect(broker.requests).toHaveLength(1);
    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
  });

  it('does not execute the tool outcome of an exchange that fills maxTurns two', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolEvents('list_routines', { query: 'weather' })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-14',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-14'),
        permission: permissionClient(permission),
        maxTurns: 2,
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'RUNNER_TURN_LIMIT' });

    expect(broker.requests).toHaveLength(2);
    expect(permission.requests).toHaveLength(1);
    expect(lookup.requests).toHaveLength(1);
  });

  it('bounds the default loop to eight exchanges without running a tool on the terminal exchange', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(toolEvents('list_routines', { query: 'weather' })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-15',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-15'),
        permission: permissionClient(permission),
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'RUNNER_TURN_LIMIT' });

    expect(broker.requests).toHaveLength(8);
    expect(permission.requests).toHaveLength(7);
    expect(lookup.requests).toHaveLength(7);
  });

  it('refuses a plaintext non-loopback permission or lookup endpoint', () => {
    expect(() =>
      createHttpPermissionClient({ baseUrl: 'http://permission.example.com', runJwt: 'run-jwt' }),
    ).toThrow(/https/i);
    expect(() =>
      createRunRoutineLookupClient({
        baseUrl: 'http://lookup.example.com',
        runJwt: 'run-jwt',
        runId: 'run-16',
      }),
    ).toThrow(/https/i);
  });
});

describe('open runner budget enforcement', () => {
  it('accumulates broker usage into the tracker across turns and succeeds within budget', async () => {
    const firstUsage: BrokerUsage = {
      input_tokens: 1000,
      output_tokens: 500,
      cache_read_input_tokens: 200,
      cache_creation_input_tokens: 100,
    };
    const secondUsage: BrokerUsage = {
      input_tokens: 2000,
      output_tokens: 1000,
      cache_read_input_tokens: 300,
      cache_creation_input_tokens: 0,
    };
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) res.end(sse(toolEvents('list_routines', { query: 'weather' }, firstUsage)));
      else res.end(sse(textEvents('Use the Weather digest routine.', secondUsage)));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();
    const budget = createBudgetTracker({ budgetUsdMax: 1, pricing: BUDGET_PRICING });
    let exceeded = 0;
    budget.onExceeded(() => {
      exceeded++;
    });

    const result = await runRoutineLookupTurn({
      credential: credential(broker.baseUrl),
      runId: 'run-budget-a',
      policy: { kind: 'user_initiated' },
      listRoutines: lookupClient(lookup, 'run-budget-a'),
      permission: permissionClient(permission),
      budget,
      prompt: 'find the weather routine',
    });

    expect(broker.requests).toHaveLength(2);
    expect(permission.requests).toHaveLength(1);
    expect(lookup.requests).toHaveLength(1);
    expect(result.turns).toBe(2);
    expect(result.stopReason).toBe('end_turn');
    expect(result.content).toEqual([{ type: 'text', text: 'Use the Weather digest routine.' }]);
    expect(result.usage).toEqual({
      input_tokens: 3000,
      output_tokens: 1500,
      cache_creation_input_tokens: 100,
      cache_read_input_tokens: 500,
    });

    // First exchange: 1000*2 + 500*10 + 200*0.2 + 100*2.5 = 7290 micro-USD.
    // Second exchange: 2000*2 + 1000*10 + 300*0.2 + 0*2.5 = 14060 micro-USD.
    expect(budget.totalUsd()).toBeCloseTo(0.02135, 12);
    expect(budget.tokens()).toEqual({
      input: 3000,
      output: 1500,
      cacheRead: 500,
      cacheWrite: 100,
    });
    expect(budget.isExceeded()).toBe(false);
    expect(exceeded).toBe(0);
  });

  it('stops before contacting the broker or running tools when the supplied budget is already exceeded', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textEvents('Should never be requested.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();
    const budget = createBudgetTracker({
      budgetUsdMax: 0.01,
      pricing: BUDGET_PRICING,
      initialSpentUsd: 0.01,
    });
    let exceeded = 0;
    budget.onExceeded(() => {
      exceeded++;
    });
    const toolUses: unknown[] = [];

    let thrown: unknown;
    try {
      await runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-budget-b',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-budget-b'),
        permission: permissionClient(permission),
        budget,
        onToolUse: (call) => toolUses.push(call),
        prompt: 'find the weather routine',
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(RunnerBudgetExceededError);
    const error = thrown as RunnerBudgetExceededError;
    expect(error.code).toBe('RUNNER_BUDGET_EXCEEDED');
    expect(error.stopStatus).toBe('budget_exceeded');
    expect(error.cancellationReason).toBe('budget');
    expect(error.totalUsd).toBe(0.01);
    expect(error.remainingUsd).toBe(0);
    expect(error.message).toContain('run budget exceeded');

    expect(budget.isExceeded()).toBe(true);
    // The pinned tracker checked initial spend at construction, before this
    // listener could subscribe; the runner must not fire the event either.
    expect(exceeded).toBe(0);
    expect(toolUses).toEqual([]);
    expect(broker.requests).toEqual([]);
    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
  });

  it('does not re-fire onExceeded for a tracker that crossed before the run', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textEvents('Should never be requested.', { input_tokens: 1, output_tokens: 1 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();
    const budget = createBudgetTracker({ budgetUsdMax: 0.01, pricing: BUDGET_PRICING });
    const crossed: number[] = [];
    budget.onExceeded((total) => crossed.push(total));
    budget.addUsd(0.01);
    expect(crossed).toHaveLength(1);

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-budget-b2',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-budget-b2'),
        permission: permissionClient(permission),
        budget,
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'RUNNER_BUDGET_EXCEEDED' });

    expect(crossed).toEqual([0.01]);
    expect(broker.requests).toEqual([]);
    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
  });

  it('stops before executing returned tool calls or starting a second exchange when usage crosses the budget', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) {
        // 1000*2 + 1000*10 = 0.012 >= 0.01 budget cap.
        res.end(
          sse(
            toolEvents(
              'list_routines',
              { query: 'weather' },
              { input_tokens: 1000, output_tokens: 1000 },
            ),
          ),
        );
      } else {
        res.end(
          sse(textEvents('Should never be requested.', { input_tokens: 1, output_tokens: 1 })),
        );
      }
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();
    const budget = createBudgetTracker({ budgetUsdMax: 0.01, pricing: BUDGET_PRICING });
    const crossed: number[] = [];
    budget.onExceeded((total) => crossed.push(total));
    const toolUses: unknown[] = [];

    let thrown: unknown;
    try {
      await runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-budget-c',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-budget-c'),
        permission: permissionClient(permission),
        budget,
        onToolUse: (call) => toolUses.push(call),
        prompt: 'find the weather routine',
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(RunnerBudgetExceededError);
    const error = thrown as RunnerBudgetExceededError;
    expect(error.code).toBe('RUNNER_BUDGET_EXCEEDED');
    expect(error.stopStatus).toBe('budget_exceeded');
    expect(error.cancellationReason).toBe('budget');
    expect(error.totalUsd).toBeCloseTo(0.012, 12);
    expect(error.remainingUsd).toBeCloseTo(-0.002, 12);

    expect(crossed).toHaveLength(1);
    expect(crossed[0]).toBeCloseTo(0.012, 12);
    expect(budget.totalUsd()).toBeCloseTo(0.012, 12);
    expect(budget.tokens()).toEqual({ input: 1000, output: 1000, cacheRead: 0, cacheWrite: 0 });
    expect(budget.isExceeded()).toBe(true);
    // Exchange 1 returned a tool_use block, but the crossing stops before the
    // permission gate, handler/lookup request, or a second broker exchange.
    expect(toolUses).toEqual([]);
    expect(broker.requests).toHaveLength(1);
    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
  });

  it('stops with budget exceeded when the terminal exchange crosses the cap', async () => {
    const broker = await startBroker((_index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(sse(textEvents('Done.', { input_tokens: 1000, output_tokens: 1000 })));
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();
    const budget = createBudgetTracker({ budgetUsdMax: 0.01, pricing: BUDGET_PRICING });
    const crossed: number[] = [];
    budget.onExceeded((total) => crossed.push(total));

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-budget-d',
        policy: { kind: 'user_initiated' },
        listRoutines: lookupClient(lookup, 'run-budget-d'),
        permission: permissionClient(permission),
        budget,
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'RUNNER_BUDGET_EXCEEDED' });

    expect(crossed).toHaveLength(1);
    expect(budget.totalUsd()).toBeCloseTo(0.012, 12);
    expect(broker.requests).toHaveLength(1);
    expect(permission.requests).toEqual([]);
    expect(lookup.requests).toEqual([]);
  });

  it('checks the budget again before starting the next broker exchange after tool execution', async () => {
    const broker = await startBroker((index, _body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (index === 0) {
        res.end(
          sse(
            toolEvents(
              'list_routines',
              { query: 'weather' },
              { input_tokens: 1000, output_tokens: 500 },
            ),
          ),
        );
      } else {
        res.end(
          sse(textEvents('Should never be requested.', { input_tokens: 1, output_tokens: 1 })),
        );
      }
    });
    const permission = await startPermissionServer((body, res) => allow(body, res));
    const lookup = await startLookupServer();
    const budget = createBudgetTracker({ budgetUsdMax: 0.015, pricing: BUDGET_PRICING });
    const crossed: number[] = [];
    budget.onExceeded((total) => crossed.push(total));
    const client = lookupClient(lookup, 'run-budget-e');
    const spendingLookup: ListRoutinesFn = async (query, options) => {
      // Simulate an externally-priced tool spend (e.g. grounded search) that
      // crosses the cap after exchange 1's usage was already under budget.
      budget.addUsd(0.02);
      return client(query, options);
    };

    await expect(
      runRoutineLookupTurn({
        credential: credential(broker.baseUrl),
        runId: 'run-budget-e',
        policy: { kind: 'user_initiated' },
        listRoutines: spendingLookup,
        permission: permissionClient(permission),
        budget,
        prompt: 'find the weather routine',
      }),
    ).rejects.toMatchObject({ code: 'RUNNER_BUDGET_EXCEEDED' });

    expect(crossed).toHaveLength(1);
    expect(budget.isExceeded()).toBe(true);
    expect(broker.requests).toHaveLength(1);
    expect(permission.requests).toHaveLength(1);
    expect(lookup.requests).toHaveLength(1);
  });
});
