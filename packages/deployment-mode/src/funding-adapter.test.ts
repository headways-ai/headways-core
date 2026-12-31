import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { describe, expect, test, vi } from 'vitest';
import {
  createHttpFundingAdapter,
  createLocalFundingAdapter,
  FUNDING_ADAPTER_CONTRACT_VERSION,
  FUNDING_ADAPTER_ENDPOINTS,
  FUNDING_CANCELLATION_REASONS,
  FUNDING_CREDENTIAL_MODES,
  FUNDING_ERROR_CODES,
  FUNDING_START_METHODS,
  FUNDING_STATES,
  type FundingAdapterV1,
  type FundingAdmissionAccepted,
  type FundingAdmissionRequest,
  type FundingAdmissionResult,
  type FundingCancellationAccepted,
  type FundingCancellationRequest,
  type FundingCancellationResult,
  type FundingReconciliationAccepted,
  type FundingReconciliationRequest,
  type FundingReconciliationResult,
  type FundingSettlementAccepted,
  type FundingSettlementRequest,
  type FundingSettlementResult,
  type HttpFundingAdapterOptions,
  type LocalFundingAdapterOptions,
} from './funding-adapter';

const TEST_NOW = new Date('2026-12-30T12:00:00.000Z');

function isoAt(offsetMs: number): string {
  return new Date(TEST_NOW.getTime() + offsetMs).toISOString();
}

type JsonSchema = {
  $ref?: string;
  oneOf?: JsonSchema[];
  $defs?: Record<string, JsonSchema>;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  multipleOf?: number;
  items?: JsonSchema;
  uniqueItems?: boolean;
  format?: string;
};

type SchemaFailure = { path: string; message: string };

const fundingSchema = JSON.parse(
  readFileSync(
    new URL('../../../contracts/extensions/v1/funding-adapter.v1.schema.json', import.meta.url),
    'utf8',
  ),
) as JsonSchema;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function isMicroAligned(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(value));
  if (!match) return false;
  const fraction = match[2] ?? '';
  const exponent = match[3] ? Number(match[3]) : 0;
  return fraction.length - exponent <= 6;
}

function isDateTimeText(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function resolveRef(root: JsonSchema, ref: string): JsonSchema {
  if (!ref.startsWith('#/$defs/')) return {};
  return root.$defs?.[ref.slice('#/$defs/'.length)] ?? {};
}

function checkSchema(
  schema: JsonSchema,
  value: unknown,
  root: JsonSchema,
  path: string,
  failures: SchemaFailure[],
): void {
  if (schema.$ref) {
    checkSchema(resolveRef(root, schema.$ref), value, root, path, failures);
    return;
  }
  if (schema.oneOf) {
    const matching = schema.oneOf.filter((branch) => {
      const branchFailures: SchemaFailure[] = [];
      checkSchema(branch, value, root, path, branchFailures);
      return branchFailures.length === 0;
    });
    if (matching.length !== 1) failures.push({ path, message: `oneOf matched ${matching.length}` });
    return;
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    if (!types.includes(actual)) {
      failures.push({ path, message: `expected ${types.join('|')}, got ${actual}` });
      return;
    }
  }
  if ('const' in schema && !Object.is(value, schema.const)) {
    failures.push({ path, message: `expected const ${JSON.stringify(schema.const)}` });
  }
  if (schema.enum && !schema.enum.some((entry) => Object.is(entry, value))) {
    failures.push({ path, message: `expected one of ${schema.enum.join(', ')}` });
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      failures.push({ path, message: `shorter than ${schema.minLength}` });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      failures.push({ path, message: `longer than ${schema.maxLength}` });
    }
    if (schema.format === 'date-time' && !isDateTimeText(value)) {
      failures.push({ path, message: 'is not a date-time' });
    }
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) failures.push({ path, message: 'is not finite' });
    if (schema.minimum !== undefined && value < schema.minimum) {
      failures.push({ path, message: `below minimum ${schema.minimum}` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      failures.push({ path, message: `above maximum ${schema.maximum}` });
    }
    if (schema.multipleOf !== undefined) {
      const aligned =
        schema.multipleOf === 0.000001
          ? isMicroAligned(value)
          : Number.isInteger(value / schema.multipleOf);
      if (!aligned) failures.push({ path, message: `not a multiple of ${schema.multipleOf}` });
    }
  }
  if (Array.isArray(value)) {
    if (schema.items) {
      value.forEach((entry, index) =>
        checkSchema(schema.items as JsonSchema, entry, root, `${path}[${index}]`, failures),
      );
    }
    if (schema.uniqueItems) {
      const seen = new Set<string>();
      value.forEach((entry, index) => {
        const key = canonicalJson(entry);
        if (seen.has(key)) failures.push({ path: `${path}[${index}]`, message: 'is a duplicate' });
        seen.add(key);
      });
    }
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (schema.required) {
      for (const key of schema.required) {
        if (!(key in record)) failures.push({ path: `${path}.${key}`, message: 'is required' });
      }
    }
    if (schema.properties) {
      for (const [key, propertySchema] of Object.entries(schema.properties)) {
        if (key in record) {
          checkSchema(propertySchema, record[key], root, `${path}.${key}`, failures);
        }
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      const extras = Object.keys(record).filter((key) => !(key in (schema.properties ?? {})));
      if (extras.length > 0) {
        failures.push({ path, message: `unexpected properties: ${extras.join(', ')}` });
      }
    }
  }
}

function schemaFailures(value: unknown): SchemaFailure[] {
  const failures: SchemaFailure[] = [];
  checkSchema(fundingSchema, value, fundingSchema, '$', failures);
  return failures;
}

function assertSchemaValid(label: string, value: unknown): void {
  const failures = schemaFailures(value);
  if (failures.length > 0) {
    throw new Error(
      `${label} violates funding-adapter.v1 schema: ${failures
        .map((failure) => `${failure.path} ${failure.message}`)
        .join('; ')}`,
    );
  }
}

function admissionRequest(
  overrides: Partial<FundingAdmissionRequest> = {},
): FundingAdmissionRequest {
  const request: FundingAdmissionRequest = {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingAdmissionRequest',
    requestId: 'req-admit-1',
    organizationId: 'org-1',
    runId: 'run-1',
    actorUserId: 'user-1',
    agentUserId: 'agent-1',
    startMethod: 'manual',
    credentialMode: 'headways',
    requestedCeilingUsd: 5,
    ...overrides,
  };
  assertSchemaValid('admission request', request);
  return request;
}

function settlementRequest(
  fundingRef: string,
  overrides: Partial<FundingSettlementRequest> = {},
): FundingSettlementRequest {
  const request: FundingSettlementRequest = {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingSettlementRequest',
    requestId: 'req-settle-1',
    usageEventId: 'usage-1',
    fundingRef,
    organizationId: 'org-1',
    runId: 'run-1',
    amountUsd: 1,
    occurredAt: isoAt(1_000),
    ...overrides,
  };
  assertSchemaValid('settlement request', request);
  return request;
}

function cancelRequest(
  fundingRef: string,
  overrides: Partial<FundingCancellationRequest> = {},
): FundingCancellationRequest {
  const request: FundingCancellationRequest = {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingCancellationRequest',
    requestId: 'req-cancel-1',
    fundingRef,
    organizationId: 'org-1',
    runId: 'run-1',
    reason: 'run.terminal',
    ...overrides,
  };
  assertSchemaValid('cancellation request', request);
  return request;
}

function reconcileRequest(
  fundingRef: string,
  overrides: Partial<FundingReconciliationRequest> = {},
): FundingReconciliationRequest {
  const request: FundingReconciliationRequest = {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingReconciliationRequest',
    requestId: 'req-reconcile-1',
    fundingRef,
    organizationId: 'org-1',
    runId: 'run-1',
    ...overrides,
  };
  assertSchemaValid('reconciliation request', request);
  return request;
}

type AnyFundingResult =
  | FundingAdmissionResult
  | FundingSettlementResult
  | FundingCancellationResult
  | FundingReconciliationResult;

function accept<T extends AnyFundingResult>(label: string, result: T): Extract<T, { ok: true }> {
  assertSchemaValid(label, result);
  if (!result.ok) {
    throw new Error(`${label}: expected acceptance, got ${result.code}: ${result.message ?? ''}`);
  }
  return result as Extract<T, { ok: true }>;
}

function reject<T extends AnyFundingResult>(label: string, result: T): Extract<T, { ok: false }> {
  assertSchemaValid(label, result);
  if (result.ok) throw new Error(`${label}: expected a denial result`);
  return result as Extract<T, { ok: false }>;
}

function localAdapter(options: Partial<LocalFundingAdapterOptions> = {}): {
  adapter: FundingAdapterV1;
  advance: (ms: number) => void;
} {
  let current = new Date(TEST_NOW.getTime());
  const adapter = createLocalFundingAdapter({
    defaultCeilingUsd: 5,
    reservationTtlMs: 60_000,
    now: () => current,
    ...options,
  });
  return {
    adapter,
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

async function admitOk(
  adapter: FundingAdapterV1,
  overrides: Partial<FundingAdmissionRequest> = {},
): Promise<FundingAdmissionAccepted> {
  return accept('admission', await adapter.admit(admissionRequest(overrides)));
}

async function settleOk(
  adapter: FundingAdapterV1,
  fundingRef: string,
  overrides: Partial<FundingSettlementRequest> = {},
): Promise<FundingSettlementAccepted> {
  return accept('settlement', await adapter.settle(settlementRequest(fundingRef, overrides)));
}

async function cancelOk(
  adapter: FundingAdapterV1,
  fundingRef: string,
  overrides: Partial<FundingCancellationRequest> = {},
): Promise<FundingCancellationAccepted> {
  return accept('cancellation', await adapter.cancel(cancelRequest(fundingRef, overrides)));
}

async function reconcileOk(
  adapter: FundingAdapterV1,
  fundingRef: string,
  overrides: Partial<FundingReconciliationRequest> = {},
): Promise<FundingReconciliationAccepted> {
  return accept('reconciliation', await adapter.reconcile(reconcileRequest(fundingRef, overrides)));
}

type CapturedRequest = {
  method: string;
  url: string;
  authorization: string | undefined;
  body: unknown;
};

type ServerHandler = (request: CapturedRequest, response: ServerResponse) => void | Promise<void>;

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
    ...headers,
  });
  response.end(text);
}

async function withServer<T>(
  handler: ServerHandler,
  run: (baseUrl: string, captured: CapturedRequest[]) => Promise<T>,
): Promise<T> {
  const captured: CapturedRequest[] = [];
  const server = createServer((incoming: IncomingMessage, outgoing: ServerResponse) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    incoming.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: unknown = raw;
      if (raw.length > 0) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
      }
      const record: CapturedRequest = {
        method: incoming.method ?? '',
        url: incoming.url ?? '',
        authorization: incoming.headers.authorization,
        body,
      };
      captured.push(record);
      try {
        void Promise.resolve(handler(record, outgoing)).catch(() => {
          if (!outgoing.writableEnded) {
            outgoing.writeHead(500);
            outgoing.end();
          }
        });
      } catch {
        if (!outgoing.writableEnded) {
          outgoing.writeHead(500);
          outgoing.end();
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('loopback server has no port');
  try {
    return await run(`http://127.0.0.1:${address.port}`, captured);
  } finally {
    (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function withHttpAdapter<T>(
  handler: ServerHandler,
  run: (adapter: FundingAdapterV1, captured: CapturedRequest[]) => Promise<T>,
  options: {
    getAuthHeader?: HttpFundingAdapterOptions['getAuthHeader'];
    timeoutMs?: number;
    fetchImpl?: HttpFundingAdapterOptions['fetchImpl'];
    now?: () => Date;
    basePath?: string;
  } = {},
): Promise<T> {
  return withServer(handler, async (serverBase, captured) => {
    const adapter = createHttpFundingAdapter({
      baseUrl: `${serverBase}${options.basePath ?? ''}`,
      getAuthHeader: options.getAuthHeader ?? (() => 'Bearer test-token'),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
      now: options.now ?? (() => new Date(TEST_NOW.getTime())),
    });
    return run(adapter, captured);
  });
}

function admissionAcceptedFor(
  body: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const request = body as FundingAdmissionRequest;
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingAdmissionResult',
    ok: true,
    requestId: request.requestId,
    fundingRef: 'fund-hosted-1',
    organizationId: request.organizationId,
    runId: request.runId,
    payerRef: 'payer-hosted-1',
    ceilingUsd: request.requestedCeilingUsd,
    expiresAt: isoAt(60_000),
    ...overrides,
  };
}

function settlementAcceptedFor(
  body: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const request = body as FundingSettlementRequest;
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingSettlementResult',
    ok: true,
    requestId: request.requestId,
    usageEventId: request.usageEventId,
    fundingRef: request.fundingRef,
    receiptId: 'rcpt-hosted-1',
    settledUsd: request.amountUsd,
    cumulativeSettledUsd: request.amountUsd,
    duplicate: false,
    ...overrides,
  };
}

function cancellationAcceptedFor(
  body: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const request = body as FundingCancellationRequest;
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingCancellationResult',
    ok: true,
    requestId: request.requestId,
    fundingRef: request.fundingRef,
    receiptId: 'cxl-hosted-1',
    releasedUsd: 5,
    duplicate: false,
    ...overrides,
  };
}

function reconciliationAcceptedFor(
  body: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const request = body as FundingReconciliationRequest;
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingReconciliationResult',
    ok: true,
    requestId: request.requestId,
    fundingRef: request.fundingRef,
    organizationId: request.organizationId,
    runId: request.runId,
    state: 'reserved',
    ceilingUsd: 5,
    settledUsd: 0,
    expiresAt: isoAt(60_000),
    receipts: [],
    ...overrides,
  };
}

function admissionDeniedFor(
  body: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const request = body as { requestId?: string };
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingAdmissionResult',
    ok: false,
    requestId: request.requestId,
    code: 'funding.denied',
    retryable: false,
    message: 'hosted denial',
    ...overrides,
  };
}

describe('funding adapter contract schema', () => {
  test('the test schema validator rejects non-conforming messages', () => {
    expect(schemaFailures(admissionRequest())).toEqual([]);
    expect(schemaFailures(admissionAcceptedFor(admissionRequest()))).toEqual([]);
    expect(
      schemaFailures({ ...admissionRequest(), apiVersion: 'funding.headways.dev/v1' }),
    ).not.toEqual([]);
    expect(schemaFailures({ ...admissionRequest(), unexpected: true })).not.toEqual([]);
    expect(
      schemaFailures({ ...admissionAcceptedFor(admissionRequest()), ceilingUsd: 1.0000001 }),
    ).not.toEqual([]);
    expect(
      schemaFailures({ ...admissionAcceptedFor(admissionRequest()), expiresAt: 'not-a-date' }),
    ).not.toEqual([]);
    expect(
      schemaFailures({ ...admissionAcceptedFor(admissionRequest()), payerRef: '' }),
    ).not.toEqual([]);
    expect(FUNDING_ERROR_CODES).toContain('funding.idempotency_conflict');
    expect(FUNDING_START_METHODS).toContain('manual');
    expect(FUNDING_CREDENTIAL_MODES).toContain('headways');
    expect(FUNDING_CANCELLATION_REASONS).toContain('run.terminal');
    expect(FUNDING_STATES).toContain('released');
  });
});

describe('createLocalFundingAdapter configuration', () => {
  test('rejects non-positive, over-precise, and unbounded configuration', () => {
    expect(() =>
      createLocalFundingAdapter(undefined as unknown as LocalFundingAdapterOptions),
    ).toThrow();
    expect(() => createLocalFundingAdapter({ defaultCeilingUsd: 0 })).toThrow();
    expect(() => createLocalFundingAdapter({ defaultCeilingUsd: -1 })).toThrow();
    expect(() => createLocalFundingAdapter({ defaultCeilingUsd: 0.0000001 })).toThrow();
    expect(() => createLocalFundingAdapter({ defaultCeilingUsd: 1_000_000_001 })).toThrow();
    expect(() => createLocalFundingAdapter({ defaultCeilingUsd: 5, maxCeilingUsd: 0 })).toThrow();
    expect(() => createLocalFundingAdapter({ defaultCeilingUsd: 5, maxCeilingUsd: 4 })).toThrow();
    expect(() =>
      createLocalFundingAdapter({ defaultCeilingUsd: 5, maxCeilingUsd: 1.0000001 }),
    ).toThrow();
    expect(() => createLocalFundingAdapter({ defaultCeilingUsd: 5, payerId: '   ' })).toThrow();
    expect(() =>
      createLocalFundingAdapter({ defaultCeilingUsd: 5, reservationTtlMs: 0 }),
    ).toThrow();
    expect(() =>
      createLocalFundingAdapter({ defaultCeilingUsd: 5, reservationTtlMs: 86_400_001 }),
    ).toThrow();
    expect(() =>
      createLocalFundingAdapter({
        defaultCeilingUsd: 5,
        now: 'not-a-function' as unknown as () => Date,
      }),
    ).toThrow();
  });

  test('fails loudly when an injected clock returns an invalid date', async () => {
    const adapter = createLocalFundingAdapter({
      defaultCeilingUsd: 5,
      now: () => new Date('invalid'),
    });
    await expect(adapter.admit(admissionRequest({ requestId: 'req-bad-clock' }))).rejects.toThrow(
      /valid Date/,
    );
  });

  test('accepts a fixed Date or an epoch-millisecond clock', async () => {
    const fixedDate = createLocalFundingAdapter({
      defaultCeilingUsd: 5,
      reservationTtlMs: 1_000,
      now: TEST_NOW,
    });
    expect((await admitOk(fixedDate, { requestId: 'req-fixed-date' })).expiresAt).toBe(
      isoAt(1_000),
    );
    const epochClock = createLocalFundingAdapter({
      defaultCeilingUsd: 5,
      reservationTtlMs: 1_000,
      now: () => TEST_NOW.getTime(),
    });
    expect((await admitOk(epochClock, { requestId: 'req-epoch-clock' })).expiresAt).toBe(
      isoAt(1_000),
    );
  });
});

describe('createLocalFundingAdapter admission', () => {
  test('admits within the configured ceiling and binds the exact request', async () => {
    const { adapter } = localAdapter({ payerId: 'payer-local-1' });
    const accepted = await admitOk(adapter, {
      requestId: 'req-a',
      organizationId: 'org-a',
      runId: 'run-a',
      routineId: 'routine-a',
      actorUserId: 'actor-a',
      agentUserId: 'agent-a',
      startMethod: 'schedule',
      credentialMode: 'byok',
      requestedCeilingUsd: 3,
    });
    expect(accepted.kind).toBe('FundingAdmissionResult');
    expect(accepted.requestId).toBe('req-a');
    expect(accepted.organizationId).toBe('org-a');
    expect(accepted.runId).toBe('run-a');
    expect(accepted.payerRef).toBe('payer-local-1');
    expect(accepted.ceilingUsd).toBe(3);
    expect(accepted.expiresAt).toBe(isoAt(60_000));
    expect(accepted.fundingRef.length).toBeGreaterThan(0);
    const state = await reconcileOk(adapter, accepted.fundingRef, {
      organizationId: 'org-a',
      runId: 'run-a',
    });
    expect(state.state).toBe('reserved');
    expect(state.ceilingUsd).toBe(3);
    expect(state.settledUsd).toBe(0);
    expect(state.expiresAt).toBe(accepted.expiresAt);
    expect(state.receipts).toEqual([]);
  });

  test('clamps requested ceilings to the operator cap and denies non-positive requests', async () => {
    const defaultCapped = localAdapter({ defaultCeilingUsd: 5 });
    const clamped = await admitOk(defaultCapped.adapter, {
      requestId: 'req-clamp',
      requestedCeilingUsd: 10,
    });
    expect(clamped.ceilingUsd).toBe(5);
    const below = await admitOk(defaultCapped.adapter, {
      requestId: 'req-below',
      requestedCeilingUsd: 2.5,
    });
    expect(below.ceilingUsd).toBe(2.5);
    const zero = reject(
      'zero ceiling',
      await defaultCapped.adapter.admit(
        admissionRequest({ requestId: 'req-zero', requestedCeilingUsd: 0 }),
      ),
    );
    expect(zero.code).toBe('funding.denied');
    expect(zero.retryable).toBe(false);
    const maxCapped = localAdapter({ defaultCeilingUsd: 5, maxCeilingUsd: 8 });
    const between = await admitOk(maxCapped.adapter, {
      requestId: 'req-between',
      requestedCeilingUsd: 7,
    });
    expect(between.ceilingUsd).toBe(7);
    const above = await admitOk(maxCapped.adapter, {
      requestId: 'req-above',
      requestedCeilingUsd: 20,
    });
    expect(above.ceilingUsd).toBe(8);
  });

  const invalidAdmissionCases: Array<{ name: string; request: unknown }> = [
    {
      name: 'wrong apiVersion',
      request: { ...admissionRequest(), apiVersion: 'funding.headways.dev/v1' },
    },
    { name: 'wrong kind', request: { ...admissionRequest(), kind: 'FundingSettlementRequest' } },
    { name: 'extra property', request: { ...admissionRequest(), extra: 'x' } },
    { name: 'empty organizationId', request: { ...admissionRequest(), organizationId: '' } },
    { name: 'overlong runId', request: { ...admissionRequest(), runId: 'x'.repeat(201) } },
    { name: 'bad routineId', request: { ...admissionRequest(), routineId: 7 } },
    { name: 'bad startMethod', request: { ...admissionRequest(), startMethod: 'cron' } },
    { name: 'bad credentialMode', request: { ...admissionRequest(), credentialMode: 'hosted' } },
    { name: 'negative ceiling', request: { ...admissionRequest(), requestedCeilingUsd: -1 } },
    {
      name: 'over-precise ceiling',
      request: { ...admissionRequest(), requestedCeilingUsd: 0.0000001 },
    },
    {
      name: 'ceiling above schema max',
      request: { ...admissionRequest(), requestedCeilingUsd: 1_000_000_001 },
    },
    { name: 'missing requestId', request: { ...admissionRequest(), requestId: undefined } },
    { name: 'overlong requestId', request: { ...admissionRequest(), requestId: 'r'.repeat(201) } },
  ];
  for (const entry of invalidAdmissionCases) {
    test(`rejects invalid admission request: ${entry.name}`, async () => {
      const { adapter } = localAdapter();
      const denied = reject(
        `invalid admission ${entry.name}`,
        await adapter.admit(entry.request as unknown as FundingAdmissionRequest),
      );
      expect(denied.code).toBe('funding.invalid_request');
      expect(denied.retryable).toBe(false);
    });
  }

  test('replays identical admission requests and rejects conflicting reuse', async () => {
    const { adapter } = localAdapter();
    const first = await admitOk(adapter, { requestId: 'req-idem' });
    const second = await admitOk(adapter, { requestId: 'req-idem' });
    expect(second).toEqual(first);
    expect(second.fundingRef).toBe(first.fundingRef);
    const conflict = reject(
      'admission conflict',
      await adapter.admit(admissionRequest({ requestId: 'req-idem', requestedCeilingUsd: 4 })),
    );
    expect(conflict.code).toBe('funding.idempotency_conflict');
    expect(conflict.retryable).toBe(false);
    const conflictActor = reject(
      'admission actor conflict',
      await adapter.admit(admissionRequest({ requestId: 'req-idem', actorUserId: 'user-2' })),
    );
    expect(conflictActor.code).toBe('funding.idempotency_conflict');
    const state = await reconcileOk(adapter, first.fundingRef);
    expect(state.ceilingUsd).toBe(5);
    expect(state.state).toBe('reserved');
  });

  test('treats expiresAt as a hard deadline and never extends it', async () => {
    const { adapter, advance } = localAdapter({ reservationTtlMs: 1_000 });
    const admitted = await admitOk(adapter, { requestId: 'req-exp' });
    advance(999);
    expect((await reconcileOk(adapter, admitted.fundingRef)).state).toBe('reserved');
    advance(1);
    const expired = await reconcileOk(adapter, admitted.fundingRef);
    expect(expired.state).toBe('expired');
    expect(expired.expiresAt).toBe(admitted.expiresAt);
    const settleDenied = reject(
      'expired settle',
      await adapter.settle(settlementRequest(admitted.fundingRef)),
    );
    expect(settleDenied.code).toBe('funding.expired');
    expect(settleDenied.retryable).toBe(false);
    const cancelDenied = reject(
      'expired cancel',
      await adapter.cancel(cancelRequest(admitted.fundingRef, { reason: 'expiry' })),
    );
    expect(cancelDenied.code).toBe('funding.expired');
    const replayed = await admitOk(adapter, { requestId: 'req-exp' });
    expect(replayed).toEqual(admitted);
    const stillExpired = await reconcileOk(adapter, admitted.fundingRef);
    expect(stillExpired.state).toBe('expired');
    expect(stillExpired.expiresAt).toBe(admitted.expiresAt);
  });
});

describe('createLocalFundingAdapter settlement', () => {
  test('settles metered usage cumulatively and transitions reservation states', async () => {
    const { adapter } = localAdapter({ defaultCeilingUsd: 5 });
    const admitted = await admitOk(adapter, { requestId: 'req-s' });
    const first = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-s1',
      usageEventId: 'usage-1',
      amountUsd: 1.25,
    });
    expect(first.kind).toBe('FundingSettlementResult');
    expect(first.receiptId.length).toBeGreaterThan(0);
    expect(first.settledUsd).toBe(1.25);
    expect(first.cumulativeSettledUsd).toBe(1.25);
    expect(first.duplicate).toBe(false);
    let state = await reconcileOk(adapter, admitted.fundingRef);
    expect(state.state).toBe('partially_settled');
    expect(state.settledUsd).toBe(1.25);
    expect(state.ceilingUsd).toBe(5);
    expect(state.receipts).toEqual([
      { usageEventId: 'usage-1', receiptId: first.receiptId, amountUsd: 1.25 },
    ]);
    const zero = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-s0',
      usageEventId: 'usage-zero',
      amountUsd: 0,
    });
    expect(zero.settledUsd).toBe(0);
    expect(zero.cumulativeSettledUsd).toBe(1.25);
    expect(zero.duplicate).toBe(false);
    state = await reconcileOk(adapter, admitted.fundingRef);
    expect(state.state).toBe('partially_settled');
    expect(state.receipts).toHaveLength(2);
    const second = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-s2',
      usageEventId: 'usage-2',
      amountUsd: 3.75,
    });
    expect(second.cumulativeSettledUsd).toBe(5);
    state = await reconcileOk(adapter, admitted.fundingRef);
    expect(state.state).toBe('settled');
    expect(state.receipts).toHaveLength(3);
    const over = reject(
      'over ceiling',
      await adapter.settle(
        settlementRequest(admitted.fundingRef, {
          requestId: 'req-s3',
          usageEventId: 'usage-3',
          amountUsd: 0.000001,
        }),
      ),
    );
    expect(over.code).toBe('funding.ceiling_exceeded');
    const zeroAfterSettled = reject(
      'zero after settled',
      await adapter.settle(
        settlementRequest(admitted.fundingRef, {
          requestId: 'req-s4',
          usageEventId: 'usage-4',
          amountUsd: 0,
        }),
      ),
    );
    expect(zeroAfterSettled.code).toBe('funding.invalid_request');
  });

  test('rejects a settlement beyond the remaining ceiling without mutating state', async () => {
    const { adapter } = localAdapter({ defaultCeilingUsd: 5 });
    const admitted = await admitOk(adapter, { requestId: 'req-rem' });
    const settled = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-rem-1',
      usageEventId: 'usage-rem-1',
      amountUsd: 4,
    });
    const over = reject(
      'over remaining',
      await adapter.settle(
        settlementRequest(admitted.fundingRef, {
          requestId: 'req-rem-2',
          usageEventId: 'usage-rem-2',
          amountUsd: 1.000001,
        }),
      ),
    );
    expect(over.code).toBe('funding.ceiling_exceeded');
    expect(over.retryable).toBe(false);
    const state = await reconcileOk(adapter, admitted.fundingRef);
    expect(state.state).toBe('partially_settled');
    expect(state.settledUsd).toBe(4);
    expect(state.receipts).toEqual([
      { usageEventId: 'usage-rem-1', receiptId: settled.receiptId, amountUsd: 4 },
    ]);
  });

  test('replays settlement by requestId and usageEventId and rejects conflicting reuse', async () => {
    const { adapter } = localAdapter({ defaultCeilingUsd: 5 });
    const admitted = await admitOk(adapter, { requestId: 'req-idem-s' });
    const first = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-settle-1',
      usageEventId: 'usage-1',
      amountUsd: 2,
    });
    const sameRequest = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-settle-1',
      usageEventId: 'usage-1',
      amountUsd: 2,
    });
    expect(sameRequest).toEqual({ ...first, duplicate: true });
    const sameEvent = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-settle-2',
      usageEventId: 'usage-1',
      amountUsd: 2,
    });
    expect(sameEvent.receiptId).toBe(first.receiptId);
    expect(sameEvent.requestId).toBe('req-settle-2');
    expect(sameEvent.cumulativeSettledUsd).toBe(2);
    expect(sameEvent.duplicate).toBe(true);
    const conflictRequest = reject(
      'requestId conflict',
      await adapter.settle(
        settlementRequest(admitted.fundingRef, {
          requestId: 'req-settle-1',
          usageEventId: 'usage-2',
          amountUsd: 2,
        }),
      ),
    );
    expect(conflictRequest.code).toBe('funding.idempotency_conflict');
    const conflictEvent = reject(
      'usageEventId conflict',
      await adapter.settle(
        settlementRequest(admitted.fundingRef, {
          requestId: 'req-settle-3',
          usageEventId: 'usage-1',
          amountUsd: 2.5,
        }),
      ),
    );
    expect(conflictEvent.code).toBe('funding.idempotency_conflict');
    const secondFunding = await admitOk(adapter, { requestId: 'req-idem-s2' });
    const conflictAcrossRefs = reject(
      'usageEventId across funding refs',
      await adapter.settle(
        settlementRequest(secondFunding.fundingRef, {
          requestId: 'req-settle-4',
          usageEventId: 'usage-1',
          amountUsd: 2,
        }),
      ),
    );
    expect(conflictAcrossRefs.code).toBe('funding.idempotency_conflict');
    const state = await reconcileOk(adapter, admitted.fundingRef);
    expect(state.settledUsd).toBe(2);
    expect(state.receipts).toHaveLength(1);
    expect((await reconcileOk(adapter, secondFunding.fundingRef)).state).toBe('reserved');
  });

  test('returns duplicate receipts after expiry without re-debiting', async () => {
    const { adapter, advance } = localAdapter({ reservationTtlMs: 1_000 });
    const admitted = await admitOk(adapter, { requestId: 'req-r' });
    const first = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-r1',
      usageEventId: 'usage-r1',
      amountUsd: 1,
    });
    advance(1_000);
    const byRequest = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-r1',
      usageEventId: 'usage-r1',
      amountUsd: 1,
    });
    expect(byRequest).toEqual({ ...first, duplicate: true });
    const byEvent = await settleOk(adapter, admitted.fundingRef, {
      requestId: 'req-r2',
      usageEventId: 'usage-r1',
      amountUsd: 1,
    });
    expect(byEvent.receiptId).toBe(first.receiptId);
    expect(byEvent.duplicate).toBe(true);
    const state = await reconcileOk(adapter, admitted.fundingRef);
    expect(state.state).toBe('expired');
    expect(state.settledUsd).toBe(1);
    expect(state.receipts).toHaveLength(1);
  });

  test('rejects malformed settlement, cancellation, and reconciliation requests', async () => {
    const { adapter } = localAdapter();
    const admitted = await admitOk(adapter, { requestId: 'req-malformed' });
    const invalidSettlements: Array<Record<string, unknown>> = [
      { ...settlementRequest(admitted.fundingRef), amountUsd: -1 },
      { ...settlementRequest(admitted.fundingRef), amountUsd: 0.0000001 },
      { ...settlementRequest(admitted.fundingRef), occurredAt: 'not-a-date' },
      { ...settlementRequest(admitted.fundingRef), extra: true },
      { ...settlementRequest(admitted.fundingRef), usageEventId: '' },
    ];
    for (const [index, request] of invalidSettlements.entries()) {
      const denied = reject(
        `malformed settlement ${index}`,
        await adapter.settle(request as unknown as FundingSettlementRequest),
      );
      expect(denied.code).toBe('funding.invalid_request');
    }
    const invalidCancellations: Array<Record<string, unknown>> = [
      { ...cancelRequest(admitted.fundingRef), reason: 'not-a-reason' },
      { ...cancelRequest(admitted.fundingRef), fundingRef: '' },
      { ...cancelRequest(admitted.fundingRef), extra: true },
    ];
    for (const [index, request] of invalidCancellations.entries()) {
      const denied = reject(
        `malformed cancellation ${index}`,
        await adapter.cancel(request as unknown as FundingCancellationRequest),
      );
      expect(denied.code).toBe('funding.invalid_request');
    }
    const invalidReconciliations: Array<Record<string, unknown>> = [
      { ...reconcileRequest(admitted.fundingRef), runId: '' },
      { ...reconcileRequest(admitted.fundingRef), extra: true },
      { ...reconcileRequest(admitted.fundingRef), kind: 'FundingAdmissionRequest' },
    ];
    for (const [index, request] of invalidReconciliations.entries()) {
      const denied = reject(
        `malformed reconciliation ${index}`,
        await adapter.reconcile(request as unknown as FundingReconciliationRequest),
      );
      expect(denied.code).toBe('funding.invalid_request');
    }
    const unknown = reject(
      'unknown reference',
      await adapter.settle(settlementRequest('fund_unknown', { requestId: 'req-unknown-ref' })),
    );
    expect(unknown.code).toBe('funding.binding_mismatch');
  });
});

describe('createLocalFundingAdapter binding, cancellation, and recovery', () => {
  test('enforces tenant and payer binding through the admitted funding reference', async () => {
    const { adapter } = localAdapter({ payerId: 'payer-a' });
    const { adapter: otherPayer } = localAdapter({ payerId: 'payer-b' });
    const admitted = await admitOk(adapter, { requestId: 'req-bind' });
    expect(admitted.payerRef).toBe('payer-a');
    const wrongOrg = reject(
      'wrong org settle',
      await adapter.settle(
        settlementRequest(admitted.fundingRef, {
          requestId: 'req-bind-1',
          organizationId: 'org-2',
        }),
      ),
    );
    expect(wrongOrg.code).toBe('funding.binding_mismatch');
    const wrongRun = reject(
      'wrong run settle',
      await adapter.settle(
        settlementRequest(admitted.fundingRef, { requestId: 'req-bind-2', runId: 'run-2' }),
      ),
    );
    expect(wrongRun.code).toBe('funding.binding_mismatch');
    const unknownRef = reject(
      'unknown ref',
      await adapter.settle(settlementRequest('fund_unknown', { requestId: 'req-bind-3' })),
    );
    expect(unknownRef.code).toBe('funding.binding_mismatch');
    const wrongPayerSettle = reject(
      'other payer settle',
      await otherPayer.settle(settlementRequest(admitted.fundingRef, { requestId: 'req-bind-4' })),
    );
    expect(wrongPayerSettle.code).toBe('funding.binding_mismatch');
    const wrongOrgReconcile = reject(
      'wrong org reconcile',
      await adapter.reconcile(
        reconcileRequest(admitted.fundingRef, {
          requestId: 'req-bind-5',
          organizationId: 'org-2',
        }),
      ),
    );
    expect(wrongOrgReconcile.code).toBe('funding.binding_mismatch');
    const wrongPayerReconcile = reject(
      'other payer reconcile',
      await otherPayer.reconcile(
        reconcileRequest(admitted.fundingRef, { requestId: 'req-bind-6' }),
      ),
    );
    expect(wrongPayerReconcile.code).toBe('funding.binding_mismatch');
    const state = await reconcileOk(adapter, admitted.fundingRef);
    expect(state.state).toBe('reserved');
    expect(state.settledUsd).toBe(0);
  });

  test('cancels reservations and releases unused ceiling with idempotent receipts', async () => {
    const { adapter } = localAdapter({ defaultCeilingUsd: 5 });
    const full = await admitOk(adapter, { requestId: 'req-cancel-full' });
    const cancelled = await cancelOk(adapter, full.fundingRef, {
      requestId: 'req-cancel-1',
      reason: 'run.terminal',
    });
    expect(cancelled.releasedUsd).toBe(5);
    expect(cancelled.duplicate).toBe(false);
    let state = await reconcileOk(adapter, full.fundingRef);
    expect(state.state).toBe('cancelled');
    expect(state.settledUsd).toBe(0);
    expect(state.receipts).toEqual([]);
    const replaySame = await cancelOk(adapter, full.fundingRef, {
      requestId: 'req-cancel-1',
      reason: 'run.terminal',
    });
    expect(replaySame).toEqual({ ...cancelled, duplicate: true });
    const replayOtherId = await cancelOk(adapter, full.fundingRef, {
      requestId: 'req-cancel-2',
      reason: 'recovery',
    });
    expect(replayOtherId.receiptId).toBe(cancelled.receiptId);
    expect(replayOtherId.duplicate).toBe(true);
    const conflict = reject(
      'cancel conflict',
      await adapter.cancel(
        cancelRequest(full.fundingRef, { requestId: 'req-cancel-1', reason: 'run.failed' }),
      ),
    );
    expect(conflict.code).toBe('funding.idempotency_conflict');
    const settleAfterCancel = reject(
      'settle after cancel',
      await adapter.settle(settlementRequest(full.fundingRef)),
    );
    expect(settleAfterCancel.code).toBe('funding.invalid_request');
    state = await reconcileOk(adapter, full.fundingRef);
    expect(state.state).toBe('cancelled');

    const partial = await admitOk(adapter, { requestId: 'req-cancel-partial' });
    await settleOk(adapter, partial.fundingRef, {
      requestId: 'req-ps1',
      usageEventId: 'usage-ps1',
      amountUsd: 1.5,
    });
    const released = await cancelOk(adapter, partial.fundingRef, {
      requestId: 'req-cancel-3',
      reason: 'run.failed',
    });
    expect(released.releasedUsd).toBe(3.5);
    const partialState = await reconcileOk(adapter, partial.fundingRef);
    expect(partialState.state).toBe('released');
    expect(partialState.settledUsd).toBe(1.5);
    expect(partialState.receipts).toHaveLength(1);
  });

  test('refuses to cancel a settled reference and to settle a cancelled one', async () => {
    const { adapter } = localAdapter({ defaultCeilingUsd: 5 });
    const settled = await admitOk(adapter, { requestId: 'req-settled' });
    await settleOk(adapter, settled.fundingRef, {
      requestId: 'req-settled-1',
      usageEventId: 'usage-settled-1',
      amountUsd: 5,
    });
    const cancelSettled = reject(
      'cancel settled',
      await adapter.cancel(cancelRequest(settled.fundingRef, { requestId: 'req-settled-cancel' })),
    );
    expect(cancelSettled.code).toBe('funding.invalid_request');
    const cancelled = await admitOk(adapter, { requestId: 'req-cancelled' });
    await cancelOk(adapter, cancelled.fundingRef, { requestId: 'req-cancelled-cancel' });
    const settleCancelled = reject(
      'settle cancelled',
      await adapter.settle(
        settlementRequest(cancelled.fundingRef, { requestId: 'req-cancelled-settle' }),
      ),
    );
    expect(settleCancelled.code).toBe('funding.invalid_request');
    const state = await reconcileOk(adapter, settled.fundingRef);
    expect(state.state).toBe('settled');
    expect(state.settledUsd).toBe(5);
  });

  test('performs no network calls and reconciles every terminal state', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const { adapter } = localAdapter({ defaultCeilingUsd: 5 });
      const reserved = await admitOk(adapter, { requestId: 'req-net-reserved' });
      const partial = await admitOk(adapter, { requestId: 'req-net-partial' });
      await settleOk(adapter, partial.fundingRef, {
        requestId: 'req-net-partial-1',
        usageEventId: 'usage-net-partial-1',
        amountUsd: 1,
      });
      const settled = await admitOk(adapter, { requestId: 'req-net-settled' });
      await settleOk(adapter, settled.fundingRef, {
        requestId: 'req-net-settled-1',
        usageEventId: 'usage-net-settled-1',
        amountUsd: 5,
      });
      const cancelled = await admitOk(adapter, { requestId: 'req-net-cancelled' });
      await cancelOk(adapter, cancelled.fundingRef, { requestId: 'req-net-cancelled-1' });
      const released = await admitOk(adapter, { requestId: 'req-net-released' });
      await settleOk(adapter, released.fundingRef, {
        requestId: 'req-net-released-1',
        usageEventId: 'usage-net-released-1',
        amountUsd: 2,
      });
      await cancelOk(adapter, released.fundingRef, { requestId: 'req-net-released-2' });
      expect((await reconcileOk(adapter, reserved.fundingRef)).state).toBe('reserved');
      expect((await reconcileOk(adapter, partial.fundingRef)).state).toBe('partially_settled');
      expect((await reconcileOk(adapter, settled.fundingRef)).state).toBe('settled');
      expect((await reconcileOk(adapter, cancelled.fundingRef)).state).toBe('cancelled');
      expect((await reconcileOk(adapter, released.fundingRef)).state).toBe('released');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('createHttpFundingAdapter configuration', () => {
  const auth = () => 'Bearer token-123';

  test('requires https for non-loopback URLs and allows loopback http', () => {
    expect(() =>
      createHttpFundingAdapter({ baseUrl: 'http://adapter.example.com', getAuthHeader: auth }),
    ).toThrow(/https/);
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'http://localhost.evil.example',
        getAuthHeader: auth,
      }),
    ).toThrow(/https/);
    expect(() =>
      createHttpFundingAdapter({ baseUrl: 'http://127.0.0.1.evil.example', getAuthHeader: auth }),
    ).toThrow(/https/);
    expect(() =>
      createHttpFundingAdapter({ baseUrl: 'ftp://adapter.example.com', getAuthHeader: auth }),
    ).toThrow();
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'https://user:pass@adapter.example.com',
        getAuthHeader: auth,
      }),
    ).toThrow();
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'https://adapter.example.com?x=1',
        getAuthHeader: auth,
      }),
    ).toThrow();
    expect(() => createHttpFundingAdapter({ baseUrl: 'not a url', getAuthHeader: auth })).toThrow();
    expect(
      createHttpFundingAdapter({ baseUrl: 'https://adapter.example.com', getAuthHeader: auth }),
    ).toBeDefined();
    expect(
      createHttpFundingAdapter({
        baseUrl: 'https://adapter.example.com/prefix/',
        getAuthHeader: auth,
      }),
    ).toBeDefined();
    expect(
      createHttpFundingAdapter({ baseUrl: 'http://localhost:43123', getAuthHeader: auth }),
    ).toBeDefined();
    expect(
      createHttpFundingAdapter({ baseUrl: 'http://127.0.0.1:43123', getAuthHeader: auth }),
    ).toBeDefined();
    expect(
      createHttpFundingAdapter({ baseUrl: 'http://[::1]:43123', getAuthHeader: auth }),
    ).toBeDefined();
  });

  test('rejects invalid options, timeouts, and fetch overrides', () => {
    expect(() =>
      createHttpFundingAdapter(undefined as unknown as HttpFundingAdapterOptions),
    ).toThrow();
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'http://127.0.0.1:1',
        getAuthHeader: 'not-a-function' as unknown as () => string,
      }),
    ).toThrow();
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'http://127.0.0.1:1',
        getAuthHeader: auth,
        timeoutMs: 0,
      }),
    ).toThrow();
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'http://127.0.0.1:1',
        getAuthHeader: auth,
        timeoutMs: 120_001,
      }),
    ).toThrow();
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'http://127.0.0.1:1',
        getAuthHeader: auth,
        fetchImpl: 'not-a-function' as unknown as typeof fetch,
      }),
    ).toThrow();
    expect(() =>
      createHttpFundingAdapter({
        baseUrl: 'http://127.0.0.1:1',
        getAuthHeader: auth,
        now: 'not-a-function' as unknown as () => Date,
      }),
    ).toThrow();
  });
});

describe('createHttpFundingAdapter loopback contract calls', () => {
  test('posts a schema-valid admit request with auth to /v1/funding/admit', async () => {
    await withHttpAdapter(
      (request, response) => sendJson(response, 200, admissionAcceptedFor(request.body)),
      async (adapter, captured) => {
        const request = admissionRequest({ requestId: 'req-http-admit' });
        const accepted = await admitOk(adapter, { requestId: 'req-http-admit' });
        expect(accepted.fundingRef).toBe('fund-hosted-1');
        expect(accepted.payerRef).toBe('payer-hosted-1');
        expect(accepted.ceilingUsd).toBe(5);
        expect(accepted.expiresAt).toBe(isoAt(60_000));
        expect(captured).toHaveLength(1);
        const entry = captured[0]!;
        expect(entry.method).toBe('POST');
        expect(entry.url).toBe(FUNDING_ADAPTER_ENDPOINTS.admit);
        expect(entry.authorization).toBe('Bearer test-token');
        expect(entry.body).toEqual(request);
        assertSchemaValid('outgoing admission request', entry.body);
      },
    );
  });

  test('supports async auth headers and a base path prefix', async () => {
    await withHttpAdapter(
      (request, response) => sendJson(response, 200, admissionAcceptedFor(request.body)),
      async (adapter, captured) => {
        await admitOk(adapter, { requestId: 'req-http-prefix' });
        const entry = captured[0]!;
        expect(entry.url).toBe(`/adapter${FUNDING_ADAPTER_ENDPOINTS.admit}`);
        expect(entry.authorization).toBe('Bearer async-token');
        assertSchemaValid('outgoing admission request', entry.body);
      },
      { basePath: '/adapter/', getAuthHeader: async () => 'Bearer async-token' },
    );
  });

  test('posts schema-valid settle, cancel, and reconcile requests to their endpoints', async () => {
    await withHttpAdapter(
      (request, response) => {
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.settle) {
          sendJson(response, 200, settlementAcceptedFor(request.body));
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.cancel) {
          sendJson(response, 200, cancellationAcceptedFor(request.body, { releasedUsd: 3.5 }));
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.reconcile) {
          sendJson(
            response,
            200,
            reconciliationAcceptedFor(request.body, {
              state: 'partially_settled',
              ceilingUsd: 5,
              settledUsd: 1.5,
              receipts: [
                { usageEventId: 'usage-http-1', receiptId: 'rcpt-hosted-1', amountUsd: 1.5 },
              ],
            }),
          );
          return;
        }
        sendJson(response, 404, { error: 'unexpected endpoint' });
      },
      async (adapter, captured) => {
        const settleValue = settlementRequest('fund-hosted-1', {
          requestId: 'req-http-settle',
          usageEventId: 'usage-http-1',
          amountUsd: 1.5,
        });
        const settled = accept('http settlement', await adapter.settle(settleValue));
        expect(settled.receiptId).toBe('rcpt-hosted-1');
        expect(settled.settledUsd).toBe(1.5);
        expect(settled.cumulativeSettledUsd).toBe(1.5);
        expect(settled.duplicate).toBe(false);
        const cancelValue = cancelRequest('fund-hosted-1', {
          requestId: 'req-http-cancel',
          reason: 'run.terminal',
        });
        const cancelled = accept('http cancellation', await adapter.cancel(cancelValue));
        expect(cancelled.releasedUsd).toBe(3.5);
        expect(cancelled.duplicate).toBe(false);
        const reconcileValue = reconcileRequest('fund-hosted-1', {
          requestId: 'req-http-reconcile',
        });
        const reconciled = accept('http reconciliation', await adapter.reconcile(reconcileValue));
        expect(reconciled.state).toBe('partially_settled');
        expect(reconciled.receipts).toEqual([
          { usageEventId: 'usage-http-1', receiptId: 'rcpt-hosted-1', amountUsd: 1.5 },
        ]);
        expect(captured.map((entry) => entry.url)).toEqual([
          FUNDING_ADAPTER_ENDPOINTS.settle,
          FUNDING_ADAPTER_ENDPOINTS.cancel,
          FUNDING_ADAPTER_ENDPOINTS.reconcile,
        ]);
        for (const entry of captured) {
          expect(entry.method).toBe('POST');
          expect(entry.authorization).toBe('Bearer test-token');
          assertSchemaValid('outgoing contract request', entry.body);
        }
        expect(captured[0]!.body).toEqual(settleValue);
        expect(captured[1]!.body).toEqual(cancelValue);
        expect(captured[2]!.body).toEqual(reconcileValue);
      },
    );
  });

  test('rejects invalid outgoing requests without contacting the adapter', async () => {
    await withHttpAdapter(
      (_request, response) => sendJson(response, 200, { ok: true }),
      async (adapter, captured) => {
        const invalid = { ...admissionRequest({ requestId: 'req-http-invalid' }), extra: true };
        const denied = reject(
          'invalid outgoing request',
          await adapter.admit(invalid as unknown as FundingAdmissionRequest),
        );
        expect(denied.code).toBe('funding.invalid_request');
        expect(denied.retryable).toBe(false);
        expect(captured).toHaveLength(0);
      },
    );
  });

  test('passes redirect refusal and a bounded AbortSignal to the injected fetch', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      seen.init = init;
      const responseBody = admissionAcceptedFor(admissionRequest({ requestId: 'req-http-fetch' }));
      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    await withHttpAdapter(
      (_request, response) => sendJson(response, 500, { error: 'should not be called' }),
      async (adapter) => {
        const accepted = await admitOk(adapter, { requestId: 'req-http-fetch' });
        expect(accepted.fundingRef).toBe('fund-hosted-1');
      },
      { fetchImpl: fakeFetch },
    );
    expect(seen.url).toContain(FUNDING_ADAPTER_ENDPOINTS.admit);
    expect(seen.init?.method).toBe('POST');
    expect(seen.init?.redirect).toBe('error');
    expect(seen.init?.signal).toBeInstanceOf(AbortSignal);
    const headers = seen.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer test-token');
  });
});

describe('createHttpFundingAdapter fail-closed transport behavior', () => {
  test('refuses redirects instead of following them', async () => {
    await withHttpAdapter(
      (_request, response) => {
        response.writeHead(302, { location: '/target' });
        response.end();
      },
      async (adapter, captured) => {
        const denied = reject(
          'redirect',
          await adapter.admit(admissionRequest({ requestId: 'req-redirect' })),
        );
        expect(denied.code).toBe('funding.unavailable');
        expect(denied.retryable).toBe(true);
        expect(captured).toHaveLength(1);
        expect(captured[0]!.url).toBe(FUNDING_ADAPTER_ENDPOINTS.admit);
      },
    );
  });

  test('bounds requests with AbortSignal.timeout and fails closed on timeout', async () => {
    await withHttpAdapter(
      () => {
        // Deliberately never respond so the bounded timeout must fire.
      },
      async (adapter) => {
        const started = Date.now();
        const denied = reject(
          'timeout',
          await adapter.admit(admissionRequest({ requestId: 'req-timeout' })),
        );
        expect(denied.code).toBe('funding.unavailable');
        expect(denied.retryable).toBe(true);
        expect(denied.message).toContain('timed out');
        expect(Date.now() - started).toBeLessThan(1_000);
      },
      { timeoutMs: 50 },
    );
  });

  test('fails closed as retryable on 5xx responses', async () => {
    const cases: Array<{
      name: string;
      respond: (request: CapturedRequest, response: ServerResponse) => void;
      message: RegExp;
    }> = [
      {
        name: 'plain 500',
        respond: (_request, response) => sendJson(response, 500, { error: 'boom' }),
        message: /HTTP 500/,
      },
      {
        name: 'typed 503 unavailable',
        respond: (request, response) =>
          sendJson(
            response,
            503,
            admissionDeniedFor(request.body, {
              code: 'funding.unavailable',
              retryable: true,
              message: 'adapter down',
            }),
          ),
        message: /adapter down/,
      },
      {
        name: 'typed 500 non-retryable body',
        respond: (request, response) =>
          sendJson(
            response,
            500,
            admissionDeniedFor(request.body, { code: 'funding.denied', retryable: false }),
          ),
        message: /HTTP 500|hosted denial/,
      },
    ];
    for (const [index, entry] of cases.entries()) {
      const denied = await withHttpAdapter(entry.respond, async (adapter) =>
        reject(
          entry.name,
          await adapter.admit(admissionRequest({ requestId: `req-5xx-${index}` })),
        ),
      );
      expect(denied.code).toBe('funding.unavailable');
      expect(denied.retryable).toBe(true);
      expect(denied.message).toMatch(entry.message);
    }
  });

  test('honors typed 4xx denials and fails closed on untyped 4xx responses', async () => {
    const typed = await withHttpAdapter(
      (request, response) =>
        sendJson(
          response,
          400,
          admissionDeniedFor(request.body, {
            code: 'funding.denied',
            retryable: false,
            message: 'plan denied',
          }),
        ),
      async (adapter) =>
        reject('typed 400', await adapter.admit(admissionRequest({ requestId: 'req-4xx-typed' }))),
    );
    expect(typed.code).toBe('funding.denied');
    expect(typed.retryable).toBe(false);
    expect(typed.message).toBe('plan denied');
    const untyped = await withHttpAdapter(
      (_request, response) => sendJson(response, 400, { error: 'bad request' }),
      async (adapter) =>
        reject(
          'untyped 400',
          await adapter.admit(admissionRequest({ requestId: 'req-4xx-untyped' })),
        ),
    );
    expect(untyped.code).toBe('funding.invalid_request');
    expect(untyped.retryable).toBe(false);
    const unauthorized = await withHttpAdapter(
      (_request, response) => sendJson(response, 401, { ok: false, error: 'unauthorized' }),
      async (adapter) =>
        reject('401', await adapter.admit(admissionRequest({ requestId: 'req-401' }))),
    );
    expect(unauthorized.code).toBe('funding.invalid_request');
    expect(unauthorized.retryable).toBe(false);
  });

  test('fails closed on malformed 2xx responses', async () => {
    const malformed: Array<{ name: string; body: string }> = [
      { name: 'non-json', body: 'not-json' },
      { name: 'empty', body: '' },
      { name: 'array', body: '[]' },
      {
        name: 'missing ok',
        body: JSON.stringify({
          apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
          kind: 'FundingAdmissionResult',
          requestId: 'req-malformed-3',
        }),
      },
    ];
    for (const [index, entry] of malformed.entries()) {
      const denied = await withHttpAdapter(
        (_request, response) => {
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(entry.body);
        },
        async (adapter) =>
          reject(
            entry.name,
            await adapter.admit(admissionRequest({ requestId: `req-malformed-${index}` })),
          ),
      );
      expect(denied.code).toBe('funding.invalid_request');
      expect(denied.retryable).toBe(false);
    }
  });

  test('fails closed when the auth header cannot be supplied', async () => {
    const unavailable = await withHttpAdapter(
      (_request, response) => sendJson(response, 200, { ok: true }),
      async (adapter, captured) => {
        const denied = reject(
          'auth throw',
          await adapter.admit(admissionRequest({ requestId: 'req-auth-1' })),
        );
        expect(denied.code).toBe('funding.unavailable');
        expect(denied.retryable).toBe(true);
        expect(captured).toHaveLength(0);
        return denied;
      },
      {
        getAuthHeader: async () => {
          throw new Error('secret manager unavailable');
        },
      },
    );
    expect(unavailable.code).toBe('funding.unavailable');
    for (const [index, headerValue] of ['', '   ', 'Bearer bad\r\nX-Injected: yes'].entries()) {
      const denied = await withHttpAdapter(
        (_request, response) => sendJson(response, 200, { ok: true }),
        async (adapter, captured) => {
          const result = reject(
            `auth invalid ${index}`,
            await adapter.admit(admissionRequest({ requestId: `req-auth-${index + 2}` })),
          );
          expect(captured).toHaveLength(0);
          return result;
        },
        { getAuthHeader: () => headerValue },
      );
      expect(denied.code).toBe('funding.invalid_request');
      expect(denied.retryable).toBe(false);
    }
  });

  test('settlement outage fails closed as retryable without local fallback', async () => {
    const denied = await withHttpAdapter(
      (request, response) => {
        const body = request.body as FundingSettlementRequest;
        sendJson(response, 503, {
          apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
          kind: 'FundingSettlementResult',
          ok: false,
          requestId: body.requestId,
          code: 'funding.unavailable',
          retryable: true,
          message: 'settlement outage',
        });
      },
      async (adapter) =>
        reject(
          'settle outage',
          await adapter.settle(
            settlementRequest('fund-hosted-1', {
              requestId: 'req-settle-outage',
              usageEventId: 'usage-settle-outage',
            }),
          ),
        ),
    );
    expect(denied.code).toBe('funding.unavailable');
    expect(denied.retryable).toBe(true);
    expect(denied.message).toBe('settlement outage');
  });
});

describe('createHttpFundingAdapter response tampering rejection', () => {
  test('accepts a duplicate settlement receipt response', async () => {
    await withHttpAdapter(
      (request, response) =>
        sendJson(response, 200, settlementAcceptedFor(request.body, { duplicate: true })),
      async (adapter) => {
        const settled = accept(
          'duplicate settlement',
          await adapter.settle(
            settlementRequest('fund-hosted-1', {
              requestId: 'req-http-dup',
              usageEventId: 'usage-dup',
              amountUsd: 2,
            }),
          ),
        );
        expect(settled.duplicate).toBe(true);
        expect(settled.settledUsd).toBe(2);
      },
    );
  });

  test('rejects tampered admission responses', async () => {
    const cases: Array<{ name: string; overrides: Record<string, unknown>; code: string }> = [
      {
        name: 'wrong organization',
        overrides: { organizationId: 'org-other' },
        code: 'funding.binding_mismatch',
      },
      { name: 'wrong run', overrides: { runId: 'run-other' }, code: 'funding.binding_mismatch' },
      {
        name: 'wrong request id',
        overrides: { requestId: 'req-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong apiVersion',
        overrides: { apiVersion: 'funding.headways.dev/v1' },
        code: 'funding.invalid_request',
      },
      {
        name: 'wrong kind',
        overrides: { kind: 'FundingSettlementResult' },
        code: 'funding.invalid_request',
      },
      {
        name: 'widened ceiling',
        overrides: { ceilingUsd: 5.000001 },
        code: 'funding.ceiling_exceeded',
      },
      { name: 'zero ceiling', overrides: { ceilingUsd: 0 }, code: 'funding.invalid_request' },
      { name: 'negative ceiling', overrides: { ceilingUsd: -1 }, code: 'funding.invalid_request' },
      {
        name: 'over-precise ceiling',
        overrides: { ceilingUsd: 1.0000001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'over-max ceiling',
        overrides: { ceilingUsd: 1_000_000_001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'non-numeric ceiling',
        overrides: { ceilingUsd: '5' },
        code: 'funding.invalid_request',
      },
      { name: 'past expiry', overrides: { expiresAt: isoAt(-1) }, code: 'funding.expired' },
      {
        name: 'invalid expiry',
        overrides: { expiresAt: 'not-a-date' },
        code: 'funding.invalid_request',
      },
      { name: 'empty payer', overrides: { payerRef: '' }, code: 'funding.invalid_request' },
      { name: 'whitespace payer', overrides: { payerRef: '   ' }, code: 'funding.invalid_request' },
      {
        name: 'empty funding reference',
        overrides: { fundingRef: '' },
        code: 'funding.invalid_request',
      },
      {
        name: 'missing payer',
        overrides: { payerRef: undefined },
        code: 'funding.invalid_request',
      },
    ];
    for (const entry of cases) {
      const denied = await withHttpAdapter(
        (request, response) =>
          sendJson(response, 200, admissionAcceptedFor(request.body, entry.overrides)),
        async (adapter) =>
          reject(
            `tampered admission ${entry.name}`,
            await adapter.admit(admissionRequest({ requestId: 'req-tamper-admit' })),
          ),
      );
      expect(denied.code, entry.name).toBe(entry.code);
      expect(denied.retryable, entry.name).toBe(false);
    }
  });

  test('rejects tampered settlement responses', async () => {
    const cases: Array<{ name: string; overrides: Record<string, unknown>; code: string }> = [
      {
        name: 'wrong request id',
        overrides: { requestId: 'req-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong usage event',
        overrides: { usageEventId: 'usage-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong funding reference',
        overrides: { fundingRef: 'fund-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong apiVersion',
        overrides: { apiVersion: 'funding.headways.dev/v1' },
        code: 'funding.invalid_request',
      },
      {
        name: 'wrong kind',
        overrides: { kind: 'FundingAdmissionResult' },
        code: 'funding.invalid_request',
      },
      {
        name: 'settled amount differs',
        overrides: { settledUsd: 2 },
        code: 'funding.invalid_request',
      },
      {
        name: 'negative settled amount',
        overrides: { settledUsd: -1 },
        code: 'funding.invalid_request',
      },
      {
        name: 'over-precise settled amount',
        overrides: { settledUsd: 1.0000001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'over-max settled amount',
        overrides: { settledUsd: 1_000_000_001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'cumulative below settled',
        overrides: { cumulativeSettledUsd: 1 },
        code: 'funding.invalid_request',
      },
      {
        name: 'cumulative over max',
        overrides: { cumulativeSettledUsd: 1_000_000_001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'non-boolean duplicate',
        overrides: { duplicate: 'yes' },
        code: 'funding.invalid_request',
      },
      {
        name: 'missing duplicate',
        overrides: { duplicate: undefined },
        code: 'funding.invalid_request',
      },
      { name: 'empty receipt id', overrides: { receiptId: '' }, code: 'funding.invalid_request' },
      {
        name: 'missing receipt id',
        overrides: { receiptId: undefined },
        code: 'funding.invalid_request',
      },
    ];
    for (const entry of cases) {
      const denied = await withHttpAdapter(
        (request, response) =>
          sendJson(response, 200, settlementAcceptedFor(request.body, entry.overrides)),
        async (adapter) =>
          reject(
            `tampered settlement ${entry.name}`,
            await adapter.settle(
              settlementRequest('fund-hosted-1', {
                requestId: 'req-tamper-settle',
                usageEventId: 'usage-tamper',
                amountUsd: 1.5,
              }),
            ),
          ),
      );
      expect(denied.code, entry.name).toBe(entry.code);
      expect(denied.retryable, entry.name).toBe(false);
    }
  });

  test('rejects tampered cancellation responses', async () => {
    const cases: Array<{ name: string; overrides: Record<string, unknown>; code: string }> = [
      {
        name: 'wrong request id',
        overrides: { requestId: 'req-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong funding reference',
        overrides: { fundingRef: 'fund-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong apiVersion',
        overrides: { apiVersion: 'funding.headways.dev/v1' },
        code: 'funding.invalid_request',
      },
      {
        name: 'wrong kind',
        overrides: { kind: 'FundingSettlementResult' },
        code: 'funding.invalid_request',
      },
      {
        name: 'negative released amount',
        overrides: { releasedUsd: -1 },
        code: 'funding.invalid_request',
      },
      {
        name: 'over-precise released amount',
        overrides: { releasedUsd: 1.0000001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'over-max released amount',
        overrides: { releasedUsd: 1_000_000_001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'non-boolean duplicate',
        overrides: { duplicate: 'yes' },
        code: 'funding.invalid_request',
      },
      { name: 'empty receipt id', overrides: { receiptId: '' }, code: 'funding.invalid_request' },
      {
        name: 'missing released amount',
        overrides: { releasedUsd: undefined },
        code: 'funding.invalid_request',
      },
    ];
    for (const entry of cases) {
      const denied = await withHttpAdapter(
        (request, response) =>
          sendJson(response, 200, cancellationAcceptedFor(request.body, entry.overrides)),
        async (adapter) =>
          reject(
            `tampered cancellation ${entry.name}`,
            await adapter.cancel(
              cancelRequest('fund-hosted-1', { requestId: 'req-tamper-cancel' }),
            ),
          ),
      );
      expect(denied.code, entry.name).toBe(entry.code);
      expect(denied.retryable, entry.name).toBe(false);
    }
  });

  test('rejects tampered reconciliation responses', async () => {
    const receipt = (usageEventId: string, receiptId: string, amountUsd: number) => ({
      usageEventId,
      receiptId,
      amountUsd,
    });
    const cases: Array<{ name: string; overrides: Record<string, unknown>; code: string }> = [
      {
        name: 'wrong request id',
        overrides: { requestId: 'req-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong funding reference',
        overrides: { fundingRef: 'fund-other' },
        code: 'funding.binding_mismatch',
      },
      {
        name: 'wrong organization',
        overrides: { organizationId: 'org-other' },
        code: 'funding.binding_mismatch',
      },
      { name: 'wrong run', overrides: { runId: 'run-other' }, code: 'funding.binding_mismatch' },
      {
        name: 'wrong apiVersion',
        overrides: { apiVersion: 'funding.headways.dev/v1' },
        code: 'funding.invalid_request',
      },
      {
        name: 'wrong kind',
        overrides: { kind: 'FundingAdmissionResult' },
        code: 'funding.invalid_request',
      },
      { name: 'unsupported state', overrides: { state: 'open' }, code: 'funding.invalid_request' },
      { name: 'negative ceiling', overrides: { ceilingUsd: -1 }, code: 'funding.invalid_request' },
      {
        name: 'over-precise ceiling',
        overrides: { ceilingUsd: 1.0000001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'over-max ceiling',
        overrides: { ceilingUsd: 1_000_000_001 },
        code: 'funding.invalid_request',
      },
      {
        name: 'settled above ceiling',
        overrides: {
          state: 'partially_settled',
          settledUsd: 6,
          receipts: [receipt('u1', 'r1', 6)],
        },
        code: 'funding.invalid_request',
      },
      {
        name: 'negative settled total',
        overrides: {
          state: 'partially_settled',
          settledUsd: -1,
          receipts: [receipt('u1', 'r1', 1)],
        },
        code: 'funding.invalid_request',
      },
      {
        name: 'invalid expiry',
        overrides: { expiresAt: 'not-a-date' },
        code: 'funding.invalid_request',
      },
      {
        name: 'reserved with settled total',
        overrides: { state: 'reserved', settledUsd: 1, receipts: [receipt('u1', 'r1', 1)] },
        code: 'funding.invalid_request',
      },
      {
        name: 'receipts below settled total',
        overrides: {
          state: 'partially_settled',
          settledUsd: 2,
          receipts: [receipt('u1', 'r1', 1)],
        },
        code: 'funding.invalid_request',
      },
      {
        name: 'receipts above settled total',
        overrides: {
          state: 'partially_settled',
          settledUsd: 1,
          receipts: [receipt('u1', 'r1', 2)],
        },
        code: 'funding.invalid_request',
      },
      {
        name: 'duplicate receipt usage event',
        overrides: {
          state: 'partially_settled',
          settledUsd: 2,
          receipts: [receipt('u1', 'r1', 1), receipt('u1', 'r2', 1)],
        },
        code: 'funding.invalid_request',
      },
      {
        name: 'duplicate receipt id',
        overrides: {
          state: 'partially_settled',
          settledUsd: 2,
          receipts: [receipt('u1', 'r1', 1), receipt('u2', 'r1', 1)],
        },
        code: 'funding.invalid_request',
      },
      {
        name: 'negative receipt amount',
        overrides: {
          state: 'partially_settled',
          settledUsd: 1,
          receipts: [receipt('u1', 'r1', -1)],
        },
        code: 'funding.invalid_request',
      },
      {
        name: 'non-array receipts',
        overrides: { receipts: 'none' },
        code: 'funding.invalid_request',
      },
      {
        name: 'missing receipts',
        overrides: { receipts: undefined },
        code: 'funding.invalid_request',
      },
    ];
    for (const entry of cases) {
      const denied = await withHttpAdapter(
        (request, response) =>
          sendJson(response, 200, reconciliationAcceptedFor(request.body, entry.overrides)),
        async (adapter) =>
          reject(
            `tampered reconciliation ${entry.name}`,
            await adapter.reconcile(
              reconcileRequest('fund-hosted-1', { requestId: 'req-tamper-reconcile' }),
            ),
          ),
      );
      expect(denied.code, entry.name).toBe(entry.code);
      expect(denied.retryable, entry.name).toBe(false);
    }
  });

  test('accepts a coherent admit, settle, reconcile, and cancel flow', async () => {
    await withHttpAdapter(
      (request, response) => {
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.admit) {
          sendJson(
            response,
            200,
            admissionAcceptedFor(request.body, { ceilingUsd: 5, expiresAt: isoAt(60_000) }),
          );
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.settle) {
          sendJson(response, 200, settlementAcceptedFor(request.body));
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.reconcile) {
          sendJson(
            response,
            200,
            reconciliationAcceptedFor(request.body, {
              state: 'partially_settled',
              ceilingUsd: 5,
              settledUsd: 2,
              expiresAt: isoAt(60_000),
              receipts: [{ usageEventId: 'usage-pin-1', receiptId: 'rcpt-hosted-1', amountUsd: 2 }],
            }),
          );
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.cancel) {
          sendJson(response, 200, cancellationAcceptedFor(request.body, { releasedUsd: 3 }));
          return;
        }
        sendJson(response, 404, { error: 'unexpected endpoint' });
      },
      async (adapter, captured) => {
        const admitted = await admitOk(adapter, { requestId: 'req-pin-flow-admit' });
        const settled = accept(
          'pin flow settle',
          await adapter.settle(
            settlementRequest(admitted.fundingRef, {
              requestId: 'req-pin-flow-settle',
              usageEventId: 'usage-pin-1',
              amountUsd: 2,
            }),
          ),
        );
        expect(settled.cumulativeSettledUsd).toBe(2);
        const reconciled = accept(
          'pin flow reconcile',
          await adapter.reconcile(
            reconcileRequest(admitted.fundingRef, { requestId: 'req-pin-flow-reconcile' }),
          ),
        );
        expect(reconciled.state).toBe('partially_settled');
        expect(reconciled.settledUsd).toBe(2);
        const cancelled = accept(
          'pin flow cancel',
          await adapter.cancel(
            cancelRequest(admitted.fundingRef, { requestId: 'req-pin-flow-cancel' }),
          ),
        );
        expect(cancelled.releasedUsd).toBe(3);
        expect(captured.map((entry) => entry.url)).toEqual([
          FUNDING_ADAPTER_ENDPOINTS.admit,
          FUNDING_ADAPTER_ENDPOINTS.settle,
          FUNDING_ADAPTER_ENDPOINTS.reconcile,
          FUNDING_ADAPTER_ENDPOINTS.cancel,
        ]);
      },
    );
  });

  test('tracks admitted pins to reject cross-tenant calls and ceiling tampering', async () => {
    await withHttpAdapter(
      (request, response) => {
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.admit) {
          sendJson(
            response,
            200,
            admissionAcceptedFor(request.body, { ceilingUsd: 5, expiresAt: isoAt(60_000) }),
          );
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.settle) {
          sendJson(response, 200, settlementAcceptedFor(request.body, { cumulativeSettledUsd: 6 }));
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.cancel) {
          sendJson(response, 200, cancellationAcceptedFor(request.body, { releasedUsd: 6 }));
          return;
        }
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.reconcile) {
          sendJson(response, 200, reconciliationAcceptedFor(request.body, { ceilingUsd: 8 }));
          return;
        }
        sendJson(response, 404, { error: 'unexpected endpoint' });
      },
      async (adapter, captured) => {
        const admitted = await admitOk(adapter, { requestId: 'req-pin-tamper-admit' });
        const wrongOrgSettle = reject(
          'pin tenant settle',
          await adapter.settle(
            settlementRequest(admitted.fundingRef, {
              requestId: 'req-pin-tamper-s0',
              organizationId: 'org-other',
            }),
          ),
        );
        expect(wrongOrgSettle.code).toBe('funding.binding_mismatch');
        const wrongRunCancel = reject(
          'pin tenant cancel',
          await adapter.cancel(
            cancelRequest(admitted.fundingRef, {
              requestId: 'req-pin-tamper-c0',
              runId: 'run-other',
            }),
          ),
        );
        expect(wrongRunCancel.code).toBe('funding.binding_mismatch');
        const wrongOrgReconcile = reject(
          'pin tenant reconcile',
          await adapter.reconcile(
            reconcileRequest(admitted.fundingRef, {
              requestId: 'req-pin-tamper-r0',
              organizationId: 'org-other',
            }),
          ),
        );
        expect(wrongOrgReconcile.code).toBe('funding.binding_mismatch');
        expect(captured.map((entry) => entry.url)).toEqual([FUNDING_ADAPTER_ENDPOINTS.admit]);
        const overSettle = reject(
          'pin ceiling settle',
          await adapter.settle(
            settlementRequest(admitted.fundingRef, {
              requestId: 'req-pin-tamper-s1',
              usageEventId: 'usage-pin-2',
              amountUsd: 1,
            }),
          ),
        );
        expect(overSettle.code).toBe('funding.ceiling_exceeded');
        const overCancel = reject(
          'pin ceiling cancel',
          await adapter.cancel(
            cancelRequest(admitted.fundingRef, { requestId: 'req-pin-tamper-c1' }),
          ),
        );
        expect(overCancel.code).toBe('funding.ceiling_exceeded');
        const wrongCeiling = reject(
          'pin ceiling reconcile',
          await adapter.reconcile(
            reconcileRequest(admitted.fundingRef, { requestId: 'req-pin-tamper-r1' }),
          ),
        );
        expect(wrongCeiling.code).toBe('funding.ceiling_exceeded');
        expect(captured).toHaveLength(4);
      },
    );
  });

  test('rejects reconciliation that extends the admitted expiry', async () => {
    await withHttpAdapter(
      (request, response) => {
        if (request.url === FUNDING_ADAPTER_ENDPOINTS.admit) {
          sendJson(
            response,
            200,
            admissionAcceptedFor(request.body, { ceilingUsd: 5, expiresAt: isoAt(60_000) }),
          );
          return;
        }
        sendJson(
          response,
          200,
          reconciliationAcceptedFor(request.body, { expiresAt: isoAt(120_000) }),
        );
      },
      async (adapter, captured) => {
        const admitted = await admitOk(adapter, { requestId: 'req-pin-exp-admit' });
        const denied = reject(
          'extended expiry',
          await adapter.reconcile(
            reconcileRequest(admitted.fundingRef, { requestId: 'req-pin-exp-reconcile' }),
          ),
        );
        expect(denied.code).toBe('funding.invalid_request');
        expect(denied.retryable).toBe(false);
        expect(captured).toHaveLength(2);
      },
    );
  });
});
