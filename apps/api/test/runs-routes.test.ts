import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PrismaClient } from '@headways/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBudgetTracker, type ModelPricing } from '../../agent-runner/src/budget.js';
import type { BrokerUsage } from '../../agent-runner/src/open-broker-protocol.js';
import {
  RunnerBudgetExceededError,
  runToolTurn,
  type RunnerToolCatalog,
} from '../../agent-runner/src/open-runner-tool-turn.js';
import {
  asRunnerPermissionChecker,
  createHttpPermissionClient,
} from '../../agent-runner/src/permission-client.js';
import {
  createHttpFundingAdapter,
  createLocalFundingAdapter,
} from '../../../packages/deployment-mode/src/funding-adapter.js';
import { createCoreApiApp, startCoreApiServer } from '../src/app.js';
import {
  createCoreRunFundingService,
  FUNDING_ADAPTER_CONTRACT_VERSION,
  type FundingAdapterV1,
} from '../src/runs/funding.js';
import {
  createRunRuntimeRoutes,
  RUN_RUNTIME_BASE_PATH,
  type CoreRunRuntimeApiConfig,
  type RunTokenClaims,
} from '../src/runs/routes.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((close) => close()));
});

function makePrisma(): PrismaClient {
  return {
    $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
  } as unknown as PrismaClient;
}

function makeVerifier(tokens: Record<string, RunTokenClaims>) {
  return vi.fn(async (token: string) => tokens[token] ?? null);
}

function makeApp(runRuntime?: CoreRunRuntimeApiConfig) {
  return createCoreApiApp({
    prisma: makePrisma(),
    controlPlane: { enabled: false, organizationLimit: 10 },
    identityReceiver: { enabled: false },
    webhookAdmin: { enabled: false },
    ...(runRuntime === undefined ? {} : { runRuntime }),
  });
}

function nonAllRoutes(app: ReturnType<typeof createCoreApiApp>): string[] {
  return app.routes
    .filter((route) => route.method !== 'ALL')
    .map((route) => `${route.method} ${route.path}`)
    .sort();
}

function sse(events: Array<Record<string, unknown>>): string {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

function usageStart(usage: BrokerUsage): Record<string, number> {
  return { input_tokens: usage.input_tokens };
}

function toolUseSse(
  name: string,
  input: Record<string, unknown>,
  usage: BrokerUsage = { input_tokens: 100, output_tokens: 50 },
): string {
  return sse([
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
  ]);
}

function textSse(
  text: string,
  usage: BrokerUsage = { input_tokens: 100, output_tokens: 50 },
): string {
  return sse([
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
  ]);
}

async function startNodeServer(
  handler: (url: string, res: ServerResponse) => void | Promise<void>,
): Promise<string> {
  const server = createServer(async (req, res) => {
    await handler(req.url ?? '/', res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  cleanups.push(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${address.port}`;
}

async function startApi(runRuntime: CoreRunRuntimeApiConfig): Promise<string> {
  const { server } = startCoreApiServer({
    prisma: makePrisma(),
    controlPlane: { enabled: false, organizationLimit: 10 },
    identityReceiver: { enabled: false },
    webhookAdmin: { enabled: false },
    runRuntime,
    port: 0,
    hostname: '127.0.0.1',
  });
  if (!server.listening) {
    await new Promise<void>((resolve) => server.once('listening', resolve));
  }
  const address = server.address() as AddressInfo;
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${address.port}`;
}

async function jsonPost(
  app: ReturnType<typeof createCoreApiApp>,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const DEFAULT_ADMISSION = {
  apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
  kind: 'FundingAdmissionRequest' as const,
  requestId: 'req-admit-1',
  organizationId: 'org-1',
  runId: 'run-1',
  actorUserId: 'user-1',
  agentUserId: 'agent-1',
  startMethod: 'manual' as const,
  credentialMode: 'headways' as const,
  requestedCeilingUsd: 1.5,
};

const PRICING: ModelPricing = {
  inputUsdPerMillion: 10,
  outputUsdPerMillion: 20,
};

describe('core api run-runtime routes', () => {
  it('stays default-off (404) when runRuntime is omitted or disabled', async () => {
    const omittedApp = makeApp();
    const disabledApp = makeApp({ enabled: false });

    expect(nonAllRoutes(omittedApp).some((route) => route.includes('/v1/workspace/runs'))).toBe(
      false,
    );
    expect(nonAllRoutes(disabledApp)).toEqual(nonAllRoutes(omittedApp));

    for (const app of [omittedApp, disabledApp]) {
      for (const path of [
        `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
        `${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`,
        `${RUN_RUNTIME_BASE_PATH}/run-1/funding/settle`,
        `${RUN_RUNTIME_BASE_PATH}/run-1/funding/cancel`,
      ]) {
        const res = await jsonPost(app, path, {}, { authorization: 'Bearer tok' });
        expect(res.status).toBe(404);
      }
    }
  });

  it('rejects missing, invalid, throwing, and wrong-run bearer tokens before reading body', async () => {
    const evaluatePermission = vi.fn(() => ({ behavior: 'allow' as const }));
    const adapter = createLocalFundingAdapter({ defaultCeilingUsd: 2 });
    const verifyRunToken = vi.fn(async (token: string) => {
      if (token === 'throw') throw new Error('boom');
      if (token === 'missing-org') return { runId: 'run-1', organizationId: '' };
      if (token === 'wrong-run') return { runId: 'run-other', organizationId: 'org-1' };
      return null;
    });
    const app = makeApp({
      enabled: true,
      verifyRunToken,
      fundingAdapter: adapter,
      evaluatePermission,
    });

    const paths = [
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/settle`,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/cancel`,
    ];

    for (const path of paths) {
      const noHeader = await app.request(path, { method: 'POST', body: '{not-json' });
      expect(noHeader.status).toBe(401);

      const badScheme = await app.request(path, {
        method: 'POST',
        headers: { authorization: 'Basic abc' },
        body: '{not-json',
      });
      expect(badScheme.status).toBe(401);

      const invalid = await app.request(path, {
        method: 'POST',
        headers: { authorization: 'Bearer unknown' },
        body: '{not-json',
      });
      expect(invalid.status).toBe(401);

      const throwing = await app.request(path, {
        method: 'POST',
        headers: { authorization: 'Bearer throw' },
        body: '{not-json',
      });
      expect(throwing.status).toBe(401);

      const missingOrg = await app.request(path, {
        method: 'POST',
        headers: { authorization: 'Bearer missing-org' },
        body: '{not-json',
      });
      expect(missingOrg.status).toBe(401);

      const wrongRun = await app.request(path, {
        method: 'POST',
        headers: { authorization: 'Bearer wrong-run' },
        body: '{not-json',
      });
      expect(wrongRun.status).toBe(403);
    }

    expect(evaluatePermission).not.toHaveBeenCalled();
  });

  it('validates permission-check request bodies strictly', async () => {
    const evaluatePermission = vi.fn(() => ({ behavior: 'allow' as const }));
    const app = makeApp({
      enabled: true,
      verifyRunToken: makeVerifier({ tok: { runId: 'run-1', organizationId: 'org-1' } }),
      fundingAdapter: createLocalFundingAdapter({ defaultCeilingUsd: 2 }),
      evaluatePermission,
    });
    const auth = { authorization: 'Bearer tok' };

    const badJson = await app.request(`${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth },
      body: '{invalid',
    });
    expect(badJson.status).toBe(400);

    const arrayBody = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      [],
      auth,
    );
    expect(arrayBody.status).toBe(400);

    const emptyTool = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: '   ', input: {}, toolCallSeq: 0 },
      auth,
    );
    expect(emptyTool.status).toBe(400);

    const negativeSeq = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: 'read_file', input: {}, toolCallSeq: -1 },
      auth,
    );
    expect(negativeSeq.status).toBe(400);

    const floatSeq = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: 'read_file', input: {}, toolCallSeq: 1.5 },
      auth,
    );
    expect(floatSeq.status).toBe(400);

    expect(evaluatePermission).not.toHaveBeenCalled();
  });

  it('enforces deterministic (runId, toolCallSeq) idempotency, replay, and 409 conflict', async () => {
    const evaluatePermission = vi.fn(async ({ toolName, toolCallSeq }) => {
      if (toolName === 'echo') {
        return {
          behavior: 'allow' as const,
          updatedInput: { seq: toolCallSeq },
          message: 'allowed',
        };
      }
      if (toolName === 'approve_me') {
        return {
          behavior: 'ask' as const,
          message: 'needs approval',
          actionCardKind: 'approval_card',
        };
      }
      return { behavior: 'deny' as const, message: 'denied' };
    });

    const app = makeApp({
      enabled: true,
      verifyRunToken: makeVerifier({
        tok1: { runId: 'run-1', organizationId: 'org-1' },
        tok2: { runId: 'run-2', organizationId: 'org-1' },
      }),
      fundingAdapter: createLocalFundingAdapter({ defaultCeilingUsd: 2 }),
      evaluatePermission,
    });

    const first = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: 'echo', input: { text: 'hi' }, toolCallSeq: 0 },
      { authorization: 'Bearer tok1' },
    );
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody).toEqual({
      behavior: 'allow',
      updatedInput: { seq: 0 },
      message: 'allowed',
    });

    // Replay returns identical decision without re-invoking evaluator.
    const replay = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: 'echo', input: { text: 'different' }, toolCallSeq: 0 },
      { authorization: 'Bearer tok1' },
    );
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(firstBody);
    expect(evaluatePermission).toHaveBeenCalledTimes(1);

    // Same seq with different toolName returns 409 conflict.
    const conflict = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: 'delete_all', input: {}, toolCallSeq: 0 },
      { authorization: 'Bearer tok1' },
    );
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe('TOOL_CALL_SEQ_CONFLICT');

    // Same seq on a different run is evaluated independently (ask decision).
    const otherRun = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-2/permission-check`,
      { toolName: 'approve_me', input: {}, toolCallSeq: 0 },
      { authorization: 'Bearer tok2' },
    );
    expect(otherRun.status).toBe(200);
    expect(await otherRun.json()).toEqual({
      behavior: 'ask',
      message: 'needs approval',
      actionCardKind: 'approval_card',
    });
    expect(evaluatePermission).toHaveBeenCalledTimes(2);
  });

  it('fails closed to deny when evaluatePermission is omitted, throws, or returns invalid data', async () => {
    const adapter = createLocalFundingAdapter({ defaultCeilingUsd: 2 });
    const verifyRunToken = makeVerifier({ tok: { runId: 'run-1', organizationId: 'org-1' } });
    const auth = { authorization: 'Bearer tok' };

    const defaultApp = makeApp({ enabled: true, verifyRunToken, fundingAdapter: adapter });
    const defaultRes = await jsonPost(
      defaultApp,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: 'bash', input: {}, toolCallSeq: 0 },
      auth,
    );
    expect(defaultRes.status).toBe(200);
    expect((await defaultRes.json()).behavior).toBe('deny');

    const throwingApp = makeApp({
      enabled: true,
      verifyRunToken,
      fundingAdapter: adapter,
      evaluatePermission: () => {
        throw new Error('evaluator down');
      },
    });
    const throwingRes = await jsonPost(
      throwingApp,
      `${RUN_RUNTIME_BASE_PATH}/run-1/permission-check`,
      { toolName: 'bash', input: {}, toolCallSeq: 0 },
      auth,
    );
    expect(throwingRes.status).toBe(200);
    expect((await throwingRes.json()).behavior).toBe('deny');

    const invalidRoutes = createRunRuntimeRoutes({
      enabled: true,
      verifyRunToken,
      fundingAdapter: adapter,
      evaluatePermission: (() => ({ behavior: 'maybe' })) as never,
    });
    const invalidRes = await invalidRoutes.request('/run-1/permission-check', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ toolName: 'bash', input: {}, toolCallSeq: 0 }),
    });
    expect(invalidRes.status).toBe(200);
    expect((await invalidRes.json()).behavior).toBe('deny');
  });

  it('proves end-to-end loopback runToolTurn + createBudgetTracker + createHttpPermissionClient', async () => {
    const baseUrl = await startApi({
      enabled: true,
      verifyRunToken: makeVerifier({
        'run-jwt-allow': { runId: 'run-e2e-allow', organizationId: 'org-1' },
        'run-jwt-deny': { runId: 'run-e2e-deny', organizationId: 'org-1' },
        'run-jwt-budget': { runId: 'run-e2e-budget', organizationId: 'org-1' },
      }),
      fundingAdapter: createLocalFundingAdapter({ defaultCeilingUsd: 5 }),
      evaluatePermission: ({ toolName, input }) => {
        if (toolName === 'echo') {
          return {
            behavior: 'allow',
            updatedInput: { ...(input as Record<string, unknown>), audited: true },
          };
        }
        return { behavior: 'deny', message: 'blocked by policy' };
      },
    });

    const allowPermissionClient = asRunnerPermissionChecker(
      createHttpPermissionClient({ baseUrl, runJwt: 'run-jwt-allow' }),
      'run-e2e-allow',
    );
    const denyPermissionClient = asRunnerPermissionChecker(
      createHttpPermissionClient({ baseUrl, runJwt: 'run-jwt-deny' }),
      'run-e2e-deny',
    );
    const budgetPermissionClient = asRunnerPermissionChecker(
      createHttpPermissionClient({ baseUrl, runJwt: 'run-jwt-budget' }),
      'run-e2e-budget',
    );
    const echoHandler = vi.fn(async (args: Record<string, unknown>) => ({
      content: JSON.stringify(args),
    }));
    const catalog: RunnerToolCatalog = {
      definitions: [
        { name: 'echo', description: 'Echo input', input_schema: { type: 'object' } },
        { name: 'forbidden', description: 'Denied tool', input_schema: { type: 'object' } },
      ],
      handlers: new Map([
        ['echo', echoHandler],
        ['forbidden', vi.fn(async () => ({ content: 'should never run' }))],
      ]),
    };

    // Allowed tool call with updatedInput + budget tracker
    const allowResponses = [
      toolUseSse('echo', { text: 'hello' }, { input_tokens: 100, output_tokens: 50 }),
      textSse('done', { input_tokens: 50, output_tokens: 25 }),
    ];
    let allowTurn = 0;
    const allowBudget = createBudgetTracker({ budgetUsdMax: 1, pricing: PRICING });
    const allowResult = await runToolTurn({
      credential: {
        baseUrl: 'https://broker.example.test',
        apiKey: 'broker-tok',
        model: 'claude-sonnet-4-20250514',
      },
      runId: 'run-e2e-allow',
      catalog,
      permission: allowPermissionClient,
      budget: allowBudget,
      prompt: 'say hello',
      fetchImpl: vi.fn(async () => {
        return new Response(allowResponses[allowTurn++] ?? '', {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }),
    });
    expect(echoHandler).toHaveBeenCalledWith({ text: 'hello', audited: true }, expect.anything());
    expect(allowResult.toolOutcomes).toHaveLength(1);
    expect(allowResult.toolOutcomes[0]).toMatchObject({ behavior: 'allow', isError: false });
    expect(allowBudget.totalUsd()).toBeGreaterThan(0);

    // Denied tool call never invokes handler
    const forbiddenHandler = catalog.handlers.get('forbidden')!;
    const denyResponses = [
      toolUseSse('forbidden', { danger: true }, { input_tokens: 100, output_tokens: 50 }),
      textSse('blocked', { input_tokens: 10, output_tokens: 10 }),
    ];
    let denyTurn = 0;
    const denyResult = await runToolTurn({
      credential: {
        baseUrl: 'https://broker.example.test',
        apiKey: 'broker-tok',
        model: 'claude-sonnet-4-20250514',
      },
      runId: 'run-e2e-deny',
      catalog,
      permission: denyPermissionClient,
      budget: createBudgetTracker({ budgetUsdMax: 1, pricing: PRICING }),
      prompt: 'try forbidden',
      fetchImpl: vi.fn(async () => {
        return new Response(denyResponses[denyTurn++] ?? '', {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }),
    });
    expect(forbiddenHandler).not.toHaveBeenCalled();
    expect(denyResult.toolOutcomes[0]).toMatchObject({
      behavior: 'deny',
      content: 'blocked by policy',
      isError: true,
    });

    // Budget exceeded stops before executing tool call
    const budgetHandler = vi.fn(async () => ({ content: 'never' }));
    const tightBudget = createBudgetTracker({ budgetUsdMax: 0.001, pricing: PRICING });
    await expect(
      runToolTurn({
        credential: {
          baseUrl: 'https://broker.example.test',
          apiKey: 'broker-tok',
          model: 'claude-sonnet-4-20250514',
        },
        runId: 'run-e2e-budget',
        catalog: {
          definitions: catalog.definitions,
          handlers: new Map([['echo', budgetHandler]]),
        },
        permission: budgetPermissionClient,
        budget: tightBudget,
        prompt: 'exceed budget',
        fetchImpl: vi.fn(async () => {
          return new Response(
            toolUseSse('echo', { text: 'expensive' }, { input_tokens: 1000, output_tokens: 1000 }),
            { status: 200, headers: { 'content-type': 'text/event-stream' } },
          );
        }),
      }),
    ).rejects.toBeInstanceOf(RunnerBudgetExceededError);
    expect(budgetHandler).not.toHaveBeenCalled();
  });

  it('runs local OSS FundingAdapterV1 admit -> settle -> cancel lifecycle and reconcile', async () => {
    const adapter = createLocalFundingAdapter({ defaultCeilingUsd: 2 });
    const app = makeApp({
      enabled: true,
      verifyRunToken: makeVerifier({ tok: { runId: 'run-1', organizationId: 'org-1' } }),
      fundingAdapter: adapter,
    });
    const auth = { authorization: 'Bearer tok' };

    const admitRes = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`,
      DEFAULT_ADMISSION,
      auth,
    );
    expect(admitRes.status).toBe(200);
    const admitted = await admitRes.json();
    expect(admitted).toMatchObject({
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingAdmissionResult',
      ok: true,
      requestId: 'req-admit-1',
      organizationId: 'org-1',
      runId: 'run-1',
      ceilingUsd: 1.5,
    });

    const settlePayload = {
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingSettlementRequest',
      requestId: 'req-settle-1',
      usageEventId: 'usage-1',
      fundingRef: admitted.fundingRef,
      organizationId: 'org-1',
      runId: 'run-1',
      amountUsd: 0.4,
      occurredAt: new Date().toISOString(),
    };
    const settleRes = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/settle`,
      settlePayload,
      auth,
    );
    expect(settleRes.status).toBe(200);
    const settled = await settleRes.json();
    expect(settled).toMatchObject({
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingSettlementResult',
      ok: true,
      settledUsd: 0.4,
      cumulativeSettledUsd: 0.4,
      duplicate: false,
    });

    // Duplicate replay
    const replayRes = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/settle`,
      settlePayload,
      auth,
    );
    expect(replayRes.status).toBe(200);
    expect((await replayRes.json()).duplicate).toBe(true);

    // Cancel releases remaining ceiling
    const cancelRes = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/cancel`,
      {
        apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
        kind: 'FundingCancellationRequest',
        requestId: 'req-cancel-1',
        fundingRef: admitted.fundingRef,
        organizationId: 'org-1',
        runId: 'run-1',
        reason: 'run.terminal',
      },
      auth,
    );
    expect(cancelRes.status).toBe(200);
    expect(await cancelRes.json()).toMatchObject({
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingCancellationResult',
      ok: true,
      releasedUsd: 1.1,
      duplicate: false,
    });

    // Reconcile via service confirms final state
    const service = createCoreRunFundingService({ adapter });
    const reconciled = await service.reconcile(
      {
        apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
        kind: 'FundingReconciliationRequest',
        requestId: 'req-reconcile-1',
        fundingRef: admitted.fundingRef,
        organizationId: 'org-1',
        runId: 'run-1',
      },
      { runId: 'run-1', organizationId: 'org-1' },
    );
    expect(reconciled).toMatchObject({
      ok: true,
      state: 'released',
      settledUsd: 0.4,
      ceilingUsd: 1.5,
    });
  });

  it('rejects run/org binding mismatches and invalid envelopes without calling the adapter', async () => {
    const adapter: FundingAdapterV1 = {
      admit: vi.fn(),
      settle: vi.fn(),
      cancel: vi.fn(),
      reconcile: vi.fn(),
    };
    const app = makeApp({
      enabled: true,
      verifyRunToken: makeVerifier({ tok: { runId: 'run-1', organizationId: 'org-1' } }),
      fundingAdapter: adapter,
    });
    const auth = { authorization: 'Bearer tok' };

    const wrongRunBody = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`,
      { ...DEFAULT_ADMISSION, runId: 'run-other' },
      auth,
    );
    expect(wrongRunBody.status).toBe(403);
    expect(await wrongRunBody.json()).toMatchObject({
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingAdmissionResult',
      ok: false,
      code: 'funding.binding_mismatch',
    });

    const wrongOrgBody = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`,
      { ...DEFAULT_ADMISSION, organizationId: 'org-other' },
      auth,
    );
    expect(wrongOrgBody.status).toBe(403);
    expect((await wrongOrgBody.json()).code).toBe('funding.binding_mismatch');

    const badVersion = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`,
      { ...DEFAULT_ADMISSION, apiVersion: 'v0' },
      auth,
    );
    expect(badVersion.status).toBe(400);
    expect((await badVersion.json()).code).toBe('funding.invalid_request');

    const badJson = await app.request(`${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth },
      body: '{invalid',
    });
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).code).toBe('funding.invalid_request');

    expect(adapter.admit).not.toHaveBeenCalled();
  });

  it('fails closed with funding.unavailable on hosted HTTP adapter outage without local fallback', async () => {
    const outageBaseUrl = await startNodeServer((_url, res) => {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'downstream outage' }));
    });
    const httpAdapter = createHttpFundingAdapter({
      baseUrl: outageBaseUrl,
      getAuthHeader: () => 'Bearer cloud-adapter-token',
      timeoutMs: 2_000,
    });
    const app = makeApp({
      enabled: true,
      verifyRunToken: makeVerifier({ tok: { runId: 'run-1', organizationId: 'org-1' } }),
      fundingAdapter: httpAdapter,
    });

    const res = await jsonPost(
      app,
      `${RUN_RUNTIME_BASE_PATH}/run-1/funding/admit`,
      DEFAULT_ADMISSION,
      { authorization: 'Bearer tok' },
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingAdmissionResult',
      ok: false,
      requestId: 'req-admit-1',
      code: 'funding.unavailable',
      retryable: true,
    });

    // Throwing adapter and malformed envelope also fail closed.
    const throwingService = createCoreRunFundingService({
      adapter: {
        admit: async () => {
          throw new Error('boom');
        },
        settle: async () => ({ invalid: true }) as never,
        cancel: async () => {
          throw new Error('boom');
        },
        reconcile: async () => {
          throw new Error('boom');
        },
      },
    });
    expect(
      await throwingService.admit(DEFAULT_ADMISSION, { runId: 'run-1', organizationId: 'org-1' }),
    ).toMatchObject({ ok: false, code: 'funding.unavailable', retryable: true });
    expect(
      await throwingService.settle(
        {
          apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
          kind: 'FundingSettlementRequest',
          requestId: 'req-s',
          usageEventId: 'u-1',
          fundingRef: 'f-1',
          organizationId: 'org-1',
          runId: 'run-1',
          amountUsd: 0.1,
          occurredAt: new Date().toISOString(),
        },
        { runId: 'run-1', organizationId: 'org-1' },
      ),
    ).toMatchObject({ ok: false, code: 'funding.unavailable', retryable: true });
  });
});
