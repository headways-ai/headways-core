import http from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@headways/db';
import { startCoreApiServer } from '../../apps/api/src/app.js';
import type {
  PermissionDecision,
  PermissionEvaluationArgs,
  RunTokenClaims,
} from '../../apps/api/src/runs/routes.js';
import {
  computeUsageUsd,
  createBudgetTracker,
  type ModelPricing,
} from '../../apps/agent-runner/src/budget.js';
import { makeHttpEgressClient } from '../../apps/agent-runner/src/egress-client.js';
import {
  RunnerBudgetExceededError,
  runToolTurn,
  type RunnerToolCatalog,
} from '../../apps/agent-runner/src/open-runner-tool-turn.js';
import {
  asRunnerPermissionChecker,
  createHttpPermissionClient,
} from '../../apps/agent-runner/src/permission-client.js';
import {
  createEgressForwarder,
  createSecretStoreCredentialResolver,
} from '../../apps/egress-gateway/src/forward.js';
import { createCoreEgressGatewayServer } from '../../apps/egress-gateway/src/server.js';
import { mintConnectionHandle } from '../../packages/auth/src/connection-handle.js';
import {
  generateDataKey,
  putSecret,
  type SecretStoreClient,
} from '../../packages/auth/src/secret-store.js';
import {
  createLocalFundingAdapter,
  FUNDING_ADAPTER_CONTRACT_VERSION,
} from '../../packages/deployment-mode/src/funding-adapter.js';

const ORG_ID = 'org_core_e2e_01';
const USER_ID = 'usr_core_e2e_01';
const AGENT_USER_ID = 'usr_core_agent_01';
const CONNECTION_ID = 'conn_crm_e2e_01';
const RAW_SECRET = 'sk-upstream-secret-value-NEVER-LEAK-98765';
const HANDLE_SECRET = 'core-e2e-hmac-handle-secret-0123456789abcdef';

const MODEL_PRICING: ModelPricing = {
  inputUsdPerMillion: 3,
  outputUsdPerMillion: 15,
};

type RecordedUpstreamRequest = {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
};

type RecordedBrokerRequest = {
  method: string;
  url: string;
  authorization: string | undefined;
  body: {
    model?: string;
    messages?: Array<{ role: string; content: unknown }>;
    tools?: Array<{ name: string }>;
  };
};

type BrokerScriptStep = {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  >;
  stopReason: string;
  usage: { input_tokens: number; output_tokens: number };
};

type SecretRow = {
  secretRef: string;
  orgId: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
};

function createInMemorySecretStore(): SecretStoreClient {
  const rows = new Map<string, SecretRow>();
  return {
    connectionSecret: {
      async create({ data }) {
        rows.set(data.secretRef, { ...data });
        return data;
      },
      async findUnique({ where }) {
        return rows.get(where.secretRef) ?? null;
      },
      async delete({ where }) {
        rows.delete(where.secretRef);
      },
    },
  };
}

function encodeSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function buildAnthropicSseStream(step: BrokerScriptStep): string {
  const chunks: string[] = [];
  chunks.push(
    encodeSseEvent('message_start', {
      type: 'message_start',
      message: {
        id: 'msg_core_e2e',
        type: 'message',
        role: 'assistant',
        model: 'open-model-e2e',
        content: [],
        stop_reason: null,
        usage: { input_tokens: step.usage.input_tokens, output_tokens: 0 },
      },
    }),
  );
  step.content.forEach((block, index) => {
    if (block.type === 'text') {
      chunks.push(
        encodeSseEvent('content_block_start', {
          type: 'content_block_start',
          index,
          content_block: { type: 'text', text: '' },
        }),
      );
      chunks.push(
        encodeSseEvent('content_block_delta', {
          type: 'content_block_delta',
          index,
          delta: { type: 'text_delta', text: block.text },
        }),
      );
      chunks.push(encodeSseEvent('content_block_stop', { type: 'content_block_stop', index }));
    } else {
      chunks.push(
        encodeSseEvent('content_block_start', {
          type: 'content_block_start',
          index,
          content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} },
        }),
      );
      chunks.push(
        encodeSseEvent('content_block_delta', {
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
        }),
      );
      chunks.push(encodeSseEvent('content_block_stop', { type: 'content_block_stop', index }));
    }
  });
  chunks.push(
    encodeSseEvent('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: step.stopReason },
      usage: { output_tokens: step.usage.output_tokens },
    }),
  );
  chunks.push(encodeSseEvent('message_stop', { type: 'message_stop' }));
  return chunks.join('');
}

function listenServer(server: http.Server): Promise<number> {
  return new Promise((resolvePort, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const addr = server.address() as AddressInfo;
      resolvePort(addr.port);
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolveClose, reject) => {
    server.close((err) => {
      if (err) reject(err);
      else resolveClose();
    });
  });
}

async function readRequestBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('Core open-runner + API + egress-gateway loopback E2E (T202k-S10)', () => {
  const prevHandleSecret = process.env.CONNECTION_HANDLE_SECRET;
  const prevSecretKey = process.env.CONNECTOR_SECRET_KEY;

  const secretStoreDb = createInMemorySecretStore();
  let secretRef = '';

  const tokenDirectory = new Map<string, RunTokenClaims>();
  const permissionCalls: PermissionEvaluationArgs[] = [];
  const upstreamRequests: RecordedUpstreamRequest[] = [];
  const brokerRequests: RecordedBrokerRequest[] = [];
  let gatewayRequestCount = 0;
  let brokerScript: BrokerScriptStep[] = [];
  let permissionPolicy: (args: PermissionEvaluationArgs) => PermissionDecision = () => ({
    behavior: 'allow',
  });

  let apiBaseUrl = '';
  let apiServer: ReturnType<typeof startCoreApiServer>['server'] | null = null;
  let egressBaseUrl = '';
  let egressServer: ReturnType<typeof createCoreEgressGatewayServer> | null = null;
  let upstreamPort = 0;
  let upstreamBaseUrl = '';
  let upstreamServer: http.Server | null = null;
  let brokerBaseUrl = '';
  let brokerServer: http.Server | null = null;

  beforeAll(async () => {
    process.env.CONNECTION_HANDLE_SECRET = HANDLE_SECRET;
    process.env.CONNECTOR_SECRET_KEY = generateDataKey();

    // Encrypt and store the upstream credential in Core's secret store (AES-256-GCM).
    secretRef = await putSecret(secretStoreDb, ORG_ID, RAW_SECRET);

    // 1. Loopback upstream server.
    upstreamServer = http.createServer((req, res) => {
      upstreamRequests.push({
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: { ...req.headers },
      });
      const body = JSON.stringify({
        source: 'upstream-crm',
        items: ['deal-alpha', 'deal-beta'],
      });
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      });
      res.end(body);
    });
    upstreamPort = await listenServer(upstreamServer);
    upstreamBaseUrl = `http://127.0.0.1:${upstreamPort}`;

    // 2. Loopback mock LLM broker (Anthropic Messages-compatible SSE).
    brokerServer = http.createServer(async (req, res) => {
      const raw = await readRequestBody(req);
      const parsed = raw ? (JSON.parse(raw) as RecordedBrokerRequest['body']) : {};
      brokerRequests.push({
        method: req.method ?? 'POST',
        url: req.url ?? '/',
        authorization: req.headers.authorization,
        body: parsed,
      });
      const step = brokerScript.shift();
      if (!step) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'no scripted broker response remaining' }));
        return;
      }
      const sse = buildAnthropicSseStream(step);
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
      });
      res.end(sse);
    });
    const brokerPort = await listenServer(brokerServer);
    brokerBaseUrl = `http://127.0.0.1:${brokerPort}`;

    // 3. Core egress-gateway server with real secret-store resolver & loopback test policy.
    const resolveCredential = createSecretStoreCredentialResolver({
      db: secretStoreDb,
      resolveSecretRef: async (ctx) => {
        if (ctx.connectionId !== CONNECTION_ID || ctx.orgId !== ORG_ID) return null;
        return {
          orgId: ORG_ID,
          secretRef,
          header: 'authorization',
          scheme: 'Bearer',
        };
      },
    });
    const forwardHandler = createEgressForwarder({
      verifyRunAuth: (token) => {
        const claims = tokenDirectory.get(token);
        if (!claims) return { ok: false, reason: 'unknown run token' };
        return {
          ok: true,
          claims: {
            runId: claims.runId,
            principalUserId: claims.userId ?? USER_ID,
            orgId: claims.organizationId,
          },
        };
      },
      authorizeConnection: (ctx) =>
        ctx.connectionId === CONNECTION_ID &&
        ctx.requestingUserId === USER_ID &&
        ctx.orgId === ORG_ID,
      resolveCredential,
      policy: {
        allowLoopbackHttpForTests: true,
        allowedHosts: [`127.0.0.1:${upstreamPort}`],
        allowedMethods: ['GET'],
        allowedPathPatterns: ['^/items$'],
      },
    });
    egressServer = createCoreEgressGatewayServer({
      forwardHandler,
    });
    egressServer.server.on('request', () => {
      gatewayRequestCount += 1;
    });
    const egressAddress = await egressServer.start({ host: '127.0.0.1', port: 0 });
    egressBaseUrl = `http://127.0.0.1:${egressAddress.port}`;

    // 4. Core API server with /v1/workspace/runs backed by createLocalFundingAdapter.
    const fundingAdapter = createLocalFundingAdapter({
      defaultCeilingUsd: 5,
      maxCeilingUsd: 10,
      payerId: 'local-oss-payer',
      reservationTtlMs: 60_000,
    });
    const minimalPrisma = {
      $queryRaw: async () => [{ ok: 1 }],
    } as unknown as PrismaClient;

    const started = startCoreApiServer({
      hostname: '127.0.0.1',
      port: 0,
      prisma: minimalPrisma,
      controlPlane: { enabled: false, organizationLimit: 100 },
      identityReceiver: { enabled: false },
      webhookAdmin: { enabled: false },
      runRuntime: {
        enabled: true,
        verifyRunToken: (token) => tokenDirectory.get(token) ?? null,
        fundingAdapter,
        evaluatePermission: (args) => {
          permissionCalls.push(args);
          return permissionPolicy(args);
        },
      },
    });
    apiServer = started.server;

    await new Promise<void>((resolveReady, reject) => {
      if (apiServer!.listening) {
        const addr = apiServer!.address() as AddressInfo;
        apiBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolveReady();
        return;
      }
      apiServer!.once('listening', () => {
        apiServer!.off('error', reject);
        const addr = apiServer!.address() as AddressInfo;
        apiBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolveReady();
      });
      apiServer!.once('error', reject);
    });
  });

  beforeEach(() => {
    permissionCalls.length = 0;
    upstreamRequests.length = 0;
    brokerRequests.length = 0;
    gatewayRequestCount = 0;
    brokerScript = [];
    permissionPolicy = () => ({ behavior: 'allow' });
  });

  afterAll(async () => {
    if (apiServer) {
      await new Promise<void>((resolveClose) => apiServer!.close(() => resolveClose()));
    }
    if (egressServer) await egressServer.close();
    if (upstreamServer) await closeServer(upstreamServer);
    if (brokerServer) await closeServer(brokerServer);

    if (prevHandleSecret === undefined) delete process.env.CONNECTION_HANDLE_SECRET;
    else process.env.CONNECTION_HANDLE_SECRET = prevHandleSecret;
    if (prevSecretKey === undefined) delete process.env.CONNECTOR_SECRET_KEY;
    else process.env.CONNECTOR_SECRET_KEY = prevSecretKey;
  });

  function registerRun(runId: string): { runJwt: string; connectionHandle: string } {
    const runJwt = `run-jwt-${runId}`;
    tokenDirectory.set(runJwt, {
      runId,
      organizationId: ORG_ID,
      userId: USER_ID,
    });
    const connectionHandle = mintConnectionHandle(
      {
        runId,
        connectionId: CONNECTION_ID,
        principalUserId: USER_ID,
        orgId: ORG_ID,
      },
      { secret: HANDLE_SECRET, ttlSec: 300 },
    );
    return { runJwt, connectionHandle };
  }

  function buildCatalog(runJwt: string, connectionHandle: string): RunnerToolCatalog {
    const egressClient = makeHttpEgressClient({
      baseUrl: egressBaseUrl,
      runJwt,
      timeoutMs: 5_000,
    });
    return {
      definitions: [
        {
          name: 'fetch_crm_items',
          description: 'Fetch CRM items through the Core egress gateway',
          input_schema: {
            type: 'object',
            properties: {
              path: { type: 'string' },
            },
            required: ['path'],
          },
        },
      ],
      handlers: new Map([
        [
          'fetch_crm_items',
          async (args) => {
            const path = typeof args.path === 'string' ? args.path : '/items';
            const forwarded = await egressClient.forward({
              connectionHandle,
              requestingUserId: USER_ID,
              request: {
                method: 'GET',
                url: `${upstreamBaseUrl}${path}`,
                // Deliberately send a spoofed Authorization header to prove the
                // egress gateway strips inbound auth before injecting the secret.
                headers: {
                  accept: 'application/json',
                  authorization: 'Bearer spoofed-caller-token',
                },
              },
            });
            if (!forwarded.ok) {
              return { content: `${forwarded.code}: ${forwarded.reason}`, isError: true };
            }
            return { content: forwarded.body, isError: false };
          },
        ],
      ]),
    };
  }

  it('Scenario 1: happy path admit -> broker -> permission-check allow -> egress secret inject -> settle', async () => {
    const runId = 'run_e2e_happy_01';
    const { runJwt, connectionHandle } = registerRun(runId);

    // Admit funding via Core API.
    const admitRes = await fetch(`${apiBaseUrl}/v1/workspace/runs/${runId}/funding/admit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${runJwt}`,
      },
      body: JSON.stringify({
        apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
        kind: 'FundingAdmissionRequest',
        requestId: 'req_admit_happy_01',
        organizationId: ORG_ID,
        runId,
        actorUserId: USER_ID,
        agentUserId: AGENT_USER_ID,
        startMethod: 'manual',
        credentialMode: 'headways',
        requestedCeilingUsd: 1.0,
      }),
    });
    expect(admitRes.status).toBe(200);
    const admitted = (await admitRes.json()) as {
      ok: true;
      fundingRef: string;
      ceilingUsd: number;
    };
    expect(admitted.ok).toBe(true);
    expect(admitted.ceilingUsd).toBe(1.0);

    brokerScript = [
      {
        content: [
          {
            type: 'tool_use',
            id: 'toolu_happy_01',
            name: 'fetch_crm_items',
            input: { path: '/items' },
          },
        ],
        stopReason: 'tool_use',
        usage: { input_tokens: 1_000, output_tokens: 200 },
      },
      {
        content: [{ type: 'text', text: 'Fetched deal-alpha and deal-beta from CRM.' }],
        stopReason: 'end_turn',
        usage: { input_tokens: 1_500, output_tokens: 300 },
      },
    ];

    const permissionClient = asRunnerPermissionChecker(
      createHttpPermissionClient({ baseUrl: apiBaseUrl, runJwt, timeoutMs: 5_000 }),
      runId,
    );
    const budget = createBudgetTracker({ budgetUsdMax: 1.0, pricing: MODEL_PRICING });

    const turnResult = await runToolTurn({
      credential: {
        baseUrl: brokerBaseUrl,
        apiKey: runJwt,
        model: 'open-model-e2e',
      },
      runId,
      catalog: buildCatalog(runJwt, connectionHandle),
      permission: permissionClient,
      budget,
      prompt: 'List the CRM items.',
    });

    // Runner completed 2 exchanges with the final answer.
    expect(turnResult.turns).toBe(2);
    expect(turnResult.stopReason).toBe('end_turn');
    expect(turnResult.content).toEqual([
      { type: 'text', text: 'Fetched deal-alpha and deal-beta from CRM.' },
    ]);
    expect(turnResult.toolOutcomes).toHaveLength(1);
    expect(turnResult.toolOutcomes[0]).toMatchObject({
      id: 'toolu_happy_01',
      name: 'fetch_crm_items',
      behavior: 'allow',
      isError: false,
    });
    expect(JSON.parse(turnResult.toolOutcomes[0]!.content)).toEqual({
      source: 'upstream-crm',
      items: ['deal-alpha', 'deal-beta'],
    });

    // Permission-check was called once on Core API.
    expect(permissionCalls).toHaveLength(1);
    expect(permissionCalls[0]).toMatchObject({
      runId,
      organizationId: ORG_ID,
      toolName: 'fetch_crm_items',
      toolCallSeq: 1,
    });

    // Egress-gateway forwarded once; upstream received injected secret and NOT spoofed header.
    expect(gatewayRequestCount).toBe(1);
    expect(upstreamRequests).toHaveLength(1);
    expect(upstreamRequests[0]!.method).toBe('GET');
    expect(upstreamRequests[0]!.url).toBe('/items');
    expect(upstreamRequests[0]!.headers.authorization).toBe(`Bearer ${RAW_SECRET}`);
    expect(upstreamRequests[0]!.headers.authorization).not.toContain('spoofed-caller-token');

    // Secret never leaked into runner inputs, broker traffic, or tool outcomes.
    expect(JSON.stringify(turnResult)).not.toContain(RAW_SECRET);
    expect(JSON.stringify(brokerRequests)).not.toContain(RAW_SECRET);
    expect(JSON.stringify(permissionCalls)).not.toContain(RAW_SECRET);

    // Exchange 2 received the upstream JSON as tool_result.
    expect(brokerRequests).toHaveLength(2);
    const secondMessages = brokerRequests[1]!.body.messages ?? [];
    const toolResultMsg = secondMessages.find((m) => m.role === 'user' && Array.isArray(m.content));
    expect(JSON.stringify(toolResultMsg)).toContain('deal-alpha');

    // Settle exact computed usage against Core API.
    const exactUsageUsd = computeUsageUsd(MODEL_PRICING, {
      tokensInput: turnResult.usage.input_tokens,
      tokensOutput: turnResult.usage.output_tokens,
    });
    expect(budget.totalUsd()).toBeCloseTo(exactUsageUsd, 10);

    const settleRes = await fetch(`${apiBaseUrl}/v1/workspace/runs/${runId}/funding/settle`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${runJwt}`,
      },
      body: JSON.stringify({
        apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
        kind: 'FundingSettlementRequest',
        requestId: 'req_settle_happy_01',
        usageEventId: 'evt_happy_01',
        fundingRef: admitted.fundingRef,
        organizationId: ORG_ID,
        runId,
        amountUsd: exactUsageUsd,
        occurredAt: new Date().toISOString(),
      }),
    });
    expect(settleRes.status).toBe(200);
    const settled = (await settleRes.json()) as {
      ok: true;
      settledUsd: number;
      cumulativeSettledUsd: number;
      duplicate: boolean;
    };
    expect(settled.ok).toBe(true);
    expect(settled.duplicate).toBe(false);
    expect(settled.settledUsd).toBeCloseTo(exactUsageUsd, 6);
    expect(settled.cumulativeSettledUsd).toBeCloseTo(exactUsageUsd, 6);
  });

  it('Scenario 2: fail-closed permission denial blocks egress and feeds denial tool_result to broker', async () => {
    const runId = 'run_e2e_deny_02';
    const { runJwt, connectionHandle } = registerRun(runId);

    permissionPolicy = () => ({
      behavior: 'deny',
      message: 'policy forbids crm access',
    });

    brokerScript = [
      {
        content: [
          {
            type: 'tool_use',
            id: 'toolu_deny_01',
            name: 'fetch_crm_items',
            input: { path: '/items' },
          },
        ],
        stopReason: 'tool_use',
        usage: { input_tokens: 500, output_tokens: 100 },
      },
      {
        content: [{ type: 'text', text: 'I cannot access CRM items because permission was denied.' }],
        stopReason: 'end_turn',
        usage: { input_tokens: 600, output_tokens: 100 },
      },
    ];

    const permissionClient = asRunnerPermissionChecker(
      createHttpPermissionClient({ baseUrl: apiBaseUrl, runJwt, timeoutMs: 5_000 }),
      runId,
    );

    const turnResult = await runToolTurn({
      credential: {
        baseUrl: brokerBaseUrl,
        apiKey: runJwt,
        model: 'open-model-e2e',
      },
      runId,
      catalog: buildCatalog(runJwt, connectionHandle),
      permission: permissionClient,
      prompt: 'Try to list CRM items.',
    });

    expect(permissionCalls).toHaveLength(1);
    expect(gatewayRequestCount).toBe(0);
    expect(upstreamRequests).toHaveLength(0);

    expect(turnResult.toolOutcomes).toEqual([
      {
        id: 'toolu_deny_01',
        name: 'fetch_crm_items',
        behavior: 'deny',
        content: 'policy forbids crm access',
        isError: true,
      },
    ]);

    expect(brokerRequests).toHaveLength(2);
    const secondMessages = brokerRequests[1]!.body.messages ?? [];
    const serialized = JSON.stringify(secondMessages);
    expect(serialized).toContain('policy forbids crm access');
    expect(serialized).toContain('"is_error":true');
  });

  it('Scenario 3: mid-turn budget exceeded stops before tool execution and cancels funding reservation', async () => {
    const runId = 'run_e2e_budget_03';
    const { runJwt, connectionHandle } = registerRun(runId);

    const admitRes = await fetch(`${apiBaseUrl}/v1/workspace/runs/${runId}/funding/admit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${runJwt}`,
      },
      body: JSON.stringify({
        apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
        kind: 'FundingAdmissionRequest',
        requestId: 'req_admit_budget_03',
        organizationId: ORG_ID,
        runId,
        actorUserId: USER_ID,
        agentUserId: AGENT_USER_ID,
        startMethod: 'manual',
        credentialMode: 'headways',
        requestedCeilingUsd: 0.5,
      }),
    });
    expect(admitRes.status).toBe(200);
    const admitted = (await admitRes.json()) as { ok: true; fundingRef: string; ceilingUsd: number };
    expect(admitted.ok).toBe(true);

    // Exchange 1 costs (100_000/1e6)*3 + (10_000/1e6)*15 = $0.30 + $0.15 = $0.45,
    // which exceeds budgetUsdMax: $0.20 before any tool call runs.
    brokerScript = [
      {
        content: [
          {
            type: 'tool_use',
            id: 'toolu_budget_01',
            name: 'fetch_crm_items',
            input: { path: '/items' },
          },
        ],
        stopReason: 'tool_use',
        usage: { input_tokens: 100_000, output_tokens: 10_000 },
      },
      {
        content: [{ type: 'text', text: 'MUST NOT BE REACHED' }],
        stopReason: 'end_turn',
        usage: { input_tokens: 100, output_tokens: 50 },
      },
    ];

    const permissionClient = asRunnerPermissionChecker(
      createHttpPermissionClient({ baseUrl: apiBaseUrl, runJwt, timeoutMs: 5_000 }),
      runId,
    );
    const budget = createBudgetTracker({ budgetUsdMax: 0.2, pricing: MODEL_PRICING });

    let thrown: unknown;
    try {
      await runToolTurn({
        credential: {
          baseUrl: brokerBaseUrl,
          apiKey: runJwt,
          model: 'open-model-e2e',
        },
        runId,
        catalog: buildCatalog(runJwt, connectionHandle),
        permission: permissionClient,
        budget,
        prompt: 'Expensive turn.',
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(RunnerBudgetExceededError);
    const budgetErr = thrown as RunnerBudgetExceededError;
    expect(budgetErr.stopStatus).toBe('budget_exceeded');
    expect(budgetErr.cancellationReason).toBe('budget');
    expect(budgetErr.totalUsd).toBeCloseTo(0.45, 6);
    expect(budgetErr.remainingUsd).toBeLessThan(0);

    // No permission-check, no egress-gateway, no upstream, and no exchange 2.
    expect(permissionCalls).toHaveLength(0);
    expect(gatewayRequestCount).toBe(0);
    expect(upstreamRequests).toHaveLength(0);
    expect(brokerRequests).toHaveLength(1);

    // Cancel funding reservation to release the full unused ceiling.
    const cancelRes = await fetch(`${apiBaseUrl}/v1/workspace/runs/${runId}/funding/cancel`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${runJwt}`,
      },
      body: JSON.stringify({
        apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
        kind: 'FundingCancellationRequest',
        requestId: 'req_cancel_budget_03',
        fundingRef: admitted.fundingRef,
        organizationId: ORG_ID,
        runId,
        reason: 'run.terminal',
      }),
    });
    expect(cancelRes.status).toBe(200);
    const cancelled = (await cancelRes.json()) as {
      ok: true;
      releasedUsd: number;
      duplicate: boolean;
    };
    expect(cancelled.ok).toBe(true);
    expect(cancelled.releasedUsd).toBeCloseTo(0.5, 6);
  });

  it('Scenario 4: fail-closed egress policy denial rejects disallowed host and method with 403', async () => {
    const runId = 'run_e2e_egress_policy_04';
    const { runJwt, connectionHandle } = registerRun(runId);

    const egressClient = makeHttpEgressClient({
      baseUrl: egressBaseUrl,
      runJwt,
      timeoutMs: 5_000,
    });

    // Disallowed host.
    const hostDenied = await egressClient.forward({
      connectionHandle,
      requestingUserId: USER_ID,
      request: {
        method: 'GET',
        url: 'https://evil.example.invalid/items',
        headers: { accept: 'application/json' },
      },
    });
    expect(hostDenied).toMatchObject({ ok: false, code: 'POLICY_DENIED' });

    // Disallowed method against the allowed host.
    const methodDenied = await egressClient.forward({
      connectionHandle,
      requestingUserId: USER_ID,
      request: {
        method: 'POST',
        url: `${upstreamBaseUrl}/items`,
        headers: { 'content-type': 'application/json' },
        body: '{}',
      },
    });
    expect(methodDenied).toMatchObject({ ok: false, code: 'POLICY_DENIED' });

    // Verify raw HTTP status is 403 on the wire as well.
    const rawPolicyRes = await fetch(`${egressBaseUrl}/v1/egress/forward`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${runJwt}`,
      },
      body: JSON.stringify({
        connectionHandle,
        requestingUserId: USER_ID,
        request: {
          method: 'DELETE',
          url: `${upstreamBaseUrl}/items`,
          headers: {},
        },
      }),
    });
    expect(rawPolicyRes.status).toBe(403);
    const rawBody = (await rawPolicyRes.json()) as { ok: false; code: string };
    expect(rawBody.ok).toBe(false);
    expect(rawBody.code).toBe('POLICY_DENIED');

    expect(gatewayRequestCount).toBe(3);
    expect(upstreamRequests).toHaveLength(0);
  });

  it('Static check: zero proprietary SDK imports in test and exercised Core modules', () => {
    const repoRoot = resolve(import.meta.dirname, '../..');
    const filesToCheck = [
      'tests/acceptance/core-runner-api-egress-e2e.test.ts',
      'apps/agent-runner/src/open-runner-tool-turn.ts',
      'apps/agent-runner/src/budget.ts',
      'apps/agent-runner/src/permission-client.ts',
      'apps/agent-runner/src/egress-client.ts',
      'apps/agent-runner/src/open-broker-protocol.ts',
      'apps/api/src/app.ts',
      'apps/api/src/runs/routes.ts',
      'apps/api/src/runs/funding.ts',
      'packages/deployment-mode/src/funding-adapter.ts',
      'apps/egress-gateway/src/server.ts',
      'apps/egress-gateway/src/forward.ts',
      'apps/egress-gateway/src/handle-resolver.ts',
      'packages/auth/src/connection-handle.ts',
      'packages/auth/src/secret-store.ts',
    ];
    const forbiddenImportPatterns = [
      /from\s+['"]@anthropic-ai\//,
      /import\s+['"]@anthropic-ai\//,
      /require\(\s*['"]@anthropic-ai\//,
      /from\s+['"][^'"]*claude-agent-sdk/,
      /import\s+['"][^'"]*claude-agent-sdk/,
      /require\(\s*['"][^'"]*claude-agent-sdk/,
      /from\s+['"]@headways\/enterprise-identity/,
      /import\s+['"]@headways\/enterprise-identity/,
      /require\(\s*['"]@headways\/enterprise-identity/,
    ];

    for (const relPath of filesToCheck) {
      const content = readFileSync(resolve(repoRoot, relPath), 'utf8');
      for (const pattern of forbiddenImportPatterns) {
        expect(pattern.test(content), `Forbidden import ${pattern} matched in ${relPath}`).toBe(
          false,
        );
      }
    }
  });
});
