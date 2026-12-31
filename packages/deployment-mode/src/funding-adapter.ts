import { randomUUID } from 'node:crypto';

export const FUNDING_ADAPTER_CONTRACT_VERSION = 'extensions.headways.dev/v1' as const;
export const FUNDING_ADAPTER_API_VERSION = FUNDING_ADAPTER_CONTRACT_VERSION;

export const FUNDING_ADAPTER_ENDPOINTS = {
  admit: '/v1/funding/admit',
  settle: '/v1/funding/settle',
  cancel: '/v1/funding/cancel',
  reconcile: '/v1/funding/reconcile',
} as const;

export const FUNDING_ERROR_CODES = [
  'funding.denied',
  'funding.unavailable',
  'funding.binding_mismatch',
  'funding.ceiling_exceeded',
  'funding.expired',
  'funding.idempotency_conflict',
  'funding.invalid_request',
] as const;
export type FundingErrorCode = (typeof FUNDING_ERROR_CODES)[number];
const ERROR_CODE_SET = new Set<string>(FUNDING_ERROR_CODES);

export const FUNDING_START_METHODS = [
  'manual',
  'schedule',
  'share_link',
  'ad_hoc',
  'source_change',
  'messaging',
  'conversation_message',
  'retry',
] as const;
export type FundingStartMethod = (typeof FUNDING_START_METHODS)[number];
const START_METHOD_SET = new Set<string>(FUNDING_START_METHODS);

export const FUNDING_CREDENTIAL_MODES = ['headways', 'personal', 'byok', 'payg'] as const;
export type FundingCredentialMode = (typeof FUNDING_CREDENTIAL_MODES)[number];
const CREDENTIAL_MODE_SET = new Set<string>(FUNDING_CREDENTIAL_MODES);

export const FUNDING_CANCELLATION_REASONS = [
  'run.terminal',
  'run.failed',
  'proof.cleanup',
  'recovery',
  'expiry',
] as const;
export type FundingCancellationReason = (typeof FUNDING_CANCELLATION_REASONS)[number];
const CANCELLATION_REASON_SET = new Set<string>(FUNDING_CANCELLATION_REASONS);

export const FUNDING_STATES = [
  'reserved',
  'partially_settled',
  'settled',
  'expired',
  'cancelled',
  'released',
] as const;
export type FundingState = (typeof FUNDING_STATES)[number];
const STATE_SET = new Set<string>(FUNDING_STATES);

export type FundingAdapterApiVersion = typeof FUNDING_ADAPTER_CONTRACT_VERSION;

export type FundingAdmissionRequest = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingAdmissionRequest';
  requestId: string;
  organizationId: string;
  runId: string;
  routineId?: string | null;
  actorUserId: string;
  agentUserId: string;
  startMethod: FundingStartMethod;
  credentialMode: FundingCredentialMode;
  requestedCeilingUsd: number;
};

export type FundingAdmissionAccepted = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingAdmissionResult';
  ok: true;
  requestId: string;
  fundingRef: string;
  organizationId: string;
  runId: string;
  payerRef: string;
  ceilingUsd: number;
  expiresAt: string;
};

export type FundingAdmissionDenied = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingAdmissionResult';
  ok: false;
  requestId: string;
  code: FundingErrorCode;
  retryable: boolean;
  message?: string;
};

export type FundingAdmissionResult = FundingAdmissionAccepted | FundingAdmissionDenied;

export type FundingSettlementRequest = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingSettlementRequest';
  requestId: string;
  usageEventId: string;
  fundingRef: string;
  organizationId: string;
  runId: string;
  amountUsd: number;
  occurredAt: string;
};

export type FundingSettlementAccepted = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingSettlementResult';
  ok: true;
  requestId: string;
  usageEventId: string;
  fundingRef: string;
  receiptId: string;
  settledUsd: number;
  cumulativeSettledUsd: number;
  duplicate: boolean;
};

export type FundingSettlementDenied = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingSettlementResult';
  ok: false;
  requestId: string;
  code: FundingErrorCode;
  retryable: boolean;
  message?: string;
};

export type FundingSettlementResult = FundingSettlementAccepted | FundingSettlementDenied;

export type FundingCancellationRequest = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingCancellationRequest';
  requestId: string;
  fundingRef: string;
  organizationId: string;
  runId: string;
  reason: FundingCancellationReason;
};

export type FundingCancellationAccepted = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingCancellationResult';
  ok: true;
  requestId: string;
  fundingRef: string;
  receiptId: string;
  releasedUsd: number;
  duplicate: boolean;
};

export type FundingCancellationDenied = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingCancellationResult';
  ok: false;
  requestId: string;
  code: FundingErrorCode;
  retryable: boolean;
  message?: string;
};

export type FundingCancellationResult = FundingCancellationAccepted | FundingCancellationDenied;

export type FundingReconciliationRequest = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingReconciliationRequest';
  requestId: string;
  fundingRef: string;
  organizationId: string;
  runId: string;
};

export type FundingReceipt = {
  usageEventId: string;
  receiptId: string;
  amountUsd: number;
};

export type FundingReconciliationAccepted = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingReconciliationResult';
  ok: true;
  requestId: string;
  fundingRef: string;
  organizationId: string;
  runId: string;
  state: FundingState;
  ceilingUsd: number;
  settledUsd: number;
  expiresAt: string;
  receipts: FundingReceipt[];
};

export type FundingReconciliationDenied = {
  apiVersion: FundingAdapterApiVersion;
  kind: 'FundingReconciliationResult';
  ok: false;
  requestId: string;
  code: FundingErrorCode;
  retryable: boolean;
  message?: string;
};

export type FundingReconciliationResult =
  | FundingReconciliationAccepted
  | FundingReconciliationDenied;

export type FundingResultKind =
  | 'FundingAdmissionResult'
  | 'FundingSettlementResult'
  | 'FundingCancellationResult'
  | 'FundingReconciliationResult';

export type FundingDeniedResult =
  | FundingAdmissionDenied
  | FundingSettlementDenied
  | FundingCancellationDenied
  | FundingReconciliationDenied;

export interface FundingAdapterV1 {
  admit(request: FundingAdmissionRequest): Promise<FundingAdmissionResult>;
  settle(request: FundingSettlementRequest): Promise<FundingSettlementResult>;
  cancel(request: FundingCancellationRequest): Promise<FundingCancellationResult>;
  reconcile(request: FundingReconciliationRequest): Promise<FundingReconciliationResult>;
}

export type LocalFundingAdapterOptions = {
  defaultCeilingUsd: number;
  maxCeilingUsd?: number;
  payerId?: string;
  reservationTtlMs?: number;
  now?: FundingClock | Date;
};

export type FetchLike = typeof fetch;

export type FundingClock = () => Date | number;

export type HttpFundingAdapterOptions = {
  baseUrl: string;
  getAuthHeader: () => string | Promise<string>;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
  now?: FundingClock | Date;
};

const MAX_USD = 1_000_000_000;
const MAX_USD_MICROS = 1_000_000_000 * 1_000_000;
const DEFAULT_RESERVATION_TTL_MS = 900_000;
const MAX_RESERVATION_TTL_MS = 86_400_000;
const DEFAULT_HTTP_TIMEOUT_MS = 10_000;
const MAX_HTTP_TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BYTES = 1_048_576;
const FALLBACK_REQUEST_ID = 'invalid-request';

const ADMISSION_FIELDS = [
  'apiVersion',
  'kind',
  'requestId',
  'organizationId',
  'runId',
  'routineId',
  'actorUserId',
  'agentUserId',
  'startMethod',
  'credentialMode',
  'requestedCeilingUsd',
] as const;
const SETTLEMENT_FIELDS = [
  'apiVersion',
  'kind',
  'requestId',
  'usageEventId',
  'fundingRef',
  'organizationId',
  'runId',
  'amountUsd',
  'occurredAt',
] as const;
const CANCELLATION_FIELDS = [
  'apiVersion',
  'kind',
  'requestId',
  'fundingRef',
  'organizationId',
  'runId',
  'reason',
] as const;
const RECONCILIATION_FIELDS = [
  'apiVersion',
  'kind',
  'requestId',
  'fundingRef',
  'organizationId',
  'runId',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 200;
}

function isRef(value: unknown): value is string {
  return isId(value) && value.trim().length > 0;
}

function decimalParts(value: number): { digits: bigint; scale: number } | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(value));
  if (!match) return null;
  const intPart = match[2] ?? '0';
  const fracPart = match[3] ?? '';
  const exponent = match[4] ? Number(match[4]) : 0;
  let digits = intPart + fracPart;
  let scale = fracPart.length - exponent;
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }
  digits = digits.replace(/^0+(?=\d)/, '') || '0';
  return {
    digits: BigInt(digits) * (match[1] === '-' ? -1n : 1n),
    scale,
  };
}

// Schema amounts are decimal micro-USD; binary float multiplication misclassifies large values.
function usdToMicros(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_USD) {
    return null;
  }
  const parts = decimalParts(value);
  if (!parts || parts.scale > 6) return null;
  const micros = parts.digits * 10n ** BigInt(6 - parts.scale);
  if (micros < 0n || micros > BigInt(MAX_USD_MICROS)) return null;
  return Number(micros);
}

function microsToUsd(micros: number): number {
  return micros / 1_000_000;
}

const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function parseTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !TIMESTAMP_PATTERN.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function onlyAllowedFields(
  body: Record<string, unknown>,
  allowed: readonly string[],
): string | null {
  const unexpected = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unexpected.length === 0) return null;
  return `unexpected propert${unexpected.length === 1 ? 'y' : 'ies'}: ${unexpected
    .map((key) => JSON.stringify(key))
    .join(', ')}`;
}

function validRequestIdFrom(body: unknown): string | null {
  return isRecord(body) && isId(body.requestId) ? body.requestId : null;
}

function validateAdmissionRequest(body: unknown): string | null {
  if (!isRecord(body)) return 'admission request must be a JSON object';
  const fields = onlyAllowedFields(body, ADMISSION_FIELDS);
  if (fields) return fields;
  if (body.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return `unsupported apiVersion ${JSON.stringify(body.apiVersion)}; expected ${FUNDING_ADAPTER_CONTRACT_VERSION}`;
  }
  if (body.kind !== 'FundingAdmissionRequest') {
    return `unexpected kind ${JSON.stringify(body.kind)}; expected FundingAdmissionRequest`;
  }
  for (const key of ['requestId', 'organizationId', 'runId', 'actorUserId', 'agentUserId']) {
    if (!isId(body[key])) return `${key} must be a non-empty string id`;
  }
  if (body.routineId !== undefined && body.routineId !== null && !isId(body.routineId)) {
    return 'routineId must be null or a non-empty string id';
  }
  if (typeof body.startMethod !== 'string' || !START_METHOD_SET.has(body.startMethod)) {
    return `unsupported startMethod ${JSON.stringify(body.startMethod)}`;
  }
  if (typeof body.credentialMode !== 'string' || !CREDENTIAL_MODE_SET.has(body.credentialMode)) {
    return `unsupported credentialMode ${JSON.stringify(body.credentialMode)}`;
  }
  if (usdToMicros(body.requestedCeilingUsd) === null) {
    return 'requestedCeilingUsd must be a non-negative USD amount (max 1000000000, micro-dollar precision)';
  }
  return null;
}

function validateSettlementRequest(body: unknown): string | null {
  if (!isRecord(body)) return 'settlement request must be a JSON object';
  const fields = onlyAllowedFields(body, SETTLEMENT_FIELDS);
  if (fields) return fields;
  if (body.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return `unsupported apiVersion ${JSON.stringify(body.apiVersion)}; expected ${FUNDING_ADAPTER_CONTRACT_VERSION}`;
  }
  if (body.kind !== 'FundingSettlementRequest') {
    return `unexpected kind ${JSON.stringify(body.kind)}; expected FundingSettlementRequest`;
  }
  for (const key of ['requestId', 'usageEventId', 'fundingRef', 'organizationId', 'runId']) {
    if (!isId(body[key])) return `${key} must be a non-empty string id`;
  }
  if (usdToMicros(body.amountUsd) === null) {
    return 'amountUsd must be a non-negative USD amount (max 1000000000, micro-dollar precision)';
  }
  if (parseTimestamp(body.occurredAt) === null) {
    return 'occurredAt must be an ISO-8601 date-time string';
  }
  return null;
}

function validateCancellationRequest(body: unknown): string | null {
  if (!isRecord(body)) return 'cancellation request must be a JSON object';
  const fields = onlyAllowedFields(body, CANCELLATION_FIELDS);
  if (fields) return fields;
  if (body.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return `unsupported apiVersion ${JSON.stringify(body.apiVersion)}; expected ${FUNDING_ADAPTER_CONTRACT_VERSION}`;
  }
  if (body.kind !== 'FundingCancellationRequest') {
    return `unexpected kind ${JSON.stringify(body.kind)}; expected FundingCancellationRequest`;
  }
  for (const key of ['requestId', 'fundingRef', 'organizationId', 'runId']) {
    if (!isId(body[key])) return `${key} must be a non-empty string id`;
  }
  if (typeof body.reason !== 'string' || !CANCELLATION_REASON_SET.has(body.reason)) {
    return `unsupported reason ${JSON.stringify(body.reason)}`;
  }
  return null;
}

function validateReconciliationRequest(body: unknown): string | null {
  if (!isRecord(body)) return 'reconciliation request must be a JSON object';
  const fields = onlyAllowedFields(body, RECONCILIATION_FIELDS);
  if (fields) return fields;
  if (body.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return `unsupported apiVersion ${JSON.stringify(body.apiVersion)}; expected ${FUNDING_ADAPTER_CONTRACT_VERSION}`;
  }
  if (body.kind !== 'FundingReconciliationRequest') {
    return `unexpected kind ${JSON.stringify(body.kind)}; expected FundingReconciliationRequest`;
  }
  for (const key of ['requestId', 'fundingRef', 'organizationId', 'runId']) {
    if (!isId(body[key])) return `${key} must be a non-empty string id`;
  }
  return null;
}

type DenialFor<K extends FundingResultKind> = Extract<FundingDeniedResult, { kind: K }>;

function denyResult<K extends FundingResultKind>(
  kind: K,
  requestId: string,
  code: FundingErrorCode,
  message: string,
  retryable = false,
): DenialFor<K> {
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind,
    ok: false,
    requestId,
    code,
    retryable,
    message,
  } as DenialFor<K>;
}

function parseTypedDenial<K extends FundingResultKind>(
  body: unknown,
  expected: { kind: K; requestId: string },
): { ok: true; denial: DenialFor<K> } | { ok: false; code: FundingErrorCode; message: string } {
  if (!isRecord(body)) {
    return {
      ok: false,
      code: 'funding.invalid_request',
      message: 'funding adapter returned a non-object result',
    };
  }
  if (body.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return {
      ok: false,
      code: 'funding.invalid_request',
      message: 'funding adapter returned an incompatible contract apiVersion',
    };
  }
  if (body.kind !== expected.kind) {
    return {
      ok: false,
      code: 'funding.invalid_request',
      message: 'funding adapter returned an unexpected result kind',
    };
  }
  if (body.ok !== false) {
    return {
      ok: false,
      code: 'funding.invalid_request',
      message: 'funding adapter denial is missing ok:false',
    };
  }
  if (body.requestId !== expected.requestId) {
    return {
      ok: false,
      code: 'funding.binding_mismatch',
      message: 'funding adapter denial requestId does not match the request',
    };
  }
  if (typeof body.code !== 'string' || !ERROR_CODE_SET.has(body.code)) {
    return {
      ok: false,
      code: 'funding.invalid_request',
      message: 'funding adapter returned an unknown funding error code',
    };
  }
  if (typeof body.retryable !== 'boolean') {
    return {
      ok: false,
      code: 'funding.invalid_request',
      message: 'funding adapter denial is missing retryable',
    };
  }
  if (body.message !== undefined && typeof body.message !== 'string') {
    return {
      ok: false,
      code: 'funding.invalid_request',
      message: 'funding adapter denial message is not a string',
    };
  }
  const denial = {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: expected.kind,
    ok: false,
    requestId: expected.requestId,
    code: body.code as FundingErrorCode,
    retryable: body.retryable,
    ...(typeof body.message === 'string' ? { message: body.message } : {}),
  } as DenialFor<K>;
  return { ok: true, denial };
}

function parseJsonText(text: string): { ok: true; value: unknown } | { ok: false } {
  if (text.length === 0) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function classifyHttp<K extends FundingResultKind>(
  kind: K,
  requestId: string,
  status: number,
  text: string,
): { accepted: true; body: unknown } | { accepted: false; denial: DenialFor<K> } {
  const parsed = parseJsonText(text);
  const body = parsed.ok ? parsed.value : undefined;
  const denialSource =
    parsed.ok && isRecord(body) && body.ok === false
      ? parseTypedDenial(body, { kind, requestId })
      : null;
  if (status >= 200 && status < 300) {
    if (!parsed.ok || !isRecord(body)) {
      return {
        accepted: false,
        denial: denyResult(
          kind,
          requestId,
          'funding.invalid_request',
          'funding adapter returned an unreadable result',
        ),
      };
    }
    if (denialSource !== null) {
      if (denialSource.ok) return { accepted: false, denial: denialSource.denial };
      return {
        accepted: false,
        denial: denyResult(kind, requestId, denialSource.code, denialSource.message),
      };
    }
    if (body.ok === true) return { accepted: true, body };
    return {
      accepted: false,
      denial: denyResult(
        kind,
        requestId,
        'funding.invalid_request',
        'funding adapter result is missing ok',
      ),
    };
  }
  if (status >= 500) {
    const message =
      denialSource !== null && denialSource.ok && denialSource.denial.message
        ? denialSource.denial.message
        : `funding adapter returned HTTP ${status}`;
    return {
      accepted: false,
      denial: denyResult(kind, requestId, 'funding.unavailable', message, true),
    };
  }
  if (status >= 400) {
    if (denialSource !== null) {
      if (denialSource.ok) return { accepted: false, denial: denialSource.denial };
      return {
        accepted: false,
        denial: denyResult(kind, requestId, denialSource.code, denialSource.message),
      };
    }
    return {
      accepted: false,
      denial: denyResult(
        kind,
        requestId,
        'funding.invalid_request',
        `funding adapter returned HTTP ${status} without a typed denial`,
      ),
    };
  }
  if (denialSource !== null) {
    if (denialSource.ok) return { accepted: false, denial: denialSource.denial };
    return {
      accepted: false,
      denial: denyResult(kind, requestId, denialSource.code, denialSource.message),
    };
  }
  return {
    accepted: false,
    denial: denyResult(
      kind,
      requestId,
      'funding.unavailable',
      `funding adapter returned HTTP ${status}`,
    ),
  };
}

function validateAdmissionAccepted(
  request: FundingAdmissionRequest,
  raw: unknown,
  nowMs: number,
): FundingAdmissionResult {
  if (!isRecord(raw)) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'funding adapter returned a non-object admission result',
    );
  }
  if (raw.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'funding adapter returned an incompatible contract apiVersion',
    );
  }
  if (raw.kind !== 'FundingAdmissionResult') {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'funding adapter returned an unexpected result kind',
    );
  }
  if (raw.ok !== true) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'funding adapter admission result is missing ok',
    );
  }
  if (raw.requestId !== request.requestId) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.binding_mismatch',
      'admission result requestId does not match the request',
    );
  }
  if (raw.organizationId !== request.organizationId) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.binding_mismatch',
      'admission result organizationId does not match the requested organization',
    );
  }
  if (raw.runId !== request.runId) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.binding_mismatch',
      'admission result runId does not match the requested run',
    );
  }
  if (!isRef(raw.fundingRef)) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'admission result has no valid funding reference',
    );
  }
  if (!isRef(raw.payerRef)) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'admission result has no valid payer reference',
    );
  }
  const ceilingMicros = usdToMicros(raw.ceilingUsd);
  if (ceilingMicros === null || ceilingMicros <= 0) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'admission result must carry a positive admitted ceiling in micro-USD',
    );
  }
  const requestedMicros = usdToMicros(request.requestedCeilingUsd);
  if (requestedMicros === null) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'requestedCeilingUsd is invalid',
    );
  }
  if (ceilingMicros > requestedMicros) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.ceiling_exceeded',
      'admission result widened the ceiling above the requested amount',
    );
  }
  const expiresAt = parseTimestamp(raw.expiresAt);
  if (expiresAt === null) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.invalid_request',
      'admission result expiresAt is not a valid timestamp',
    );
  }
  if (Date.parse(expiresAt) <= nowMs) {
    return denyResult(
      'FundingAdmissionResult',
      request.requestId,
      'funding.expired',
      'admission result expiresAt is not in the future',
    );
  }
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingAdmissionResult',
    ok: true,
    requestId: request.requestId,
    fundingRef: raw.fundingRef,
    organizationId: request.organizationId,
    runId: request.runId,
    payerRef: raw.payerRef,
    ceilingUsd: microsToUsd(ceilingMicros),
    expiresAt,
  };
}

function validateSettlementAccepted(
  request: FundingSettlementRequest,
  raw: unknown,
): FundingSettlementResult {
  if (!isRecord(raw)) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'funding adapter returned a non-object settlement result',
    );
  }
  if (raw.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result has an incompatible contract apiVersion',
    );
  }
  if (raw.kind !== 'FundingSettlementResult') {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result has an unexpected kind',
    );
  }
  if (raw.ok !== true) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result is missing ok',
    );
  }
  if (raw.requestId !== request.requestId) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.binding_mismatch',
      'settlement result requestId does not match the request',
    );
  }
  if (raw.usageEventId !== request.usageEventId) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.binding_mismatch',
      'settlement result usageEventId does not match the request',
    );
  }
  if (raw.fundingRef !== request.fundingRef) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.binding_mismatch',
      'settlement result fundingRef does not match the admitted reference',
    );
  }
  if (!isRef(raw.receiptId)) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result has no valid receipt id',
    );
  }
  if (typeof raw.duplicate !== 'boolean') {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result is missing duplicate',
    );
  }
  const settledMicros = usdToMicros(raw.settledUsd);
  if (settledMicros === null) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result settledUsd is invalid',
    );
  }
  const cumulativeMicros = usdToMicros(raw.cumulativeSettledUsd);
  if (cumulativeMicros === null || cumulativeMicros < settledMicros) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result cumulativeSettledUsd is invalid',
    );
  }
  const amountMicros = usdToMicros(request.amountUsd);
  if (amountMicros === null || settledMicros !== amountMicros) {
    return denyResult(
      'FundingSettlementResult',
      request.requestId,
      'funding.invalid_request',
      'settlement result settledUsd does not match the requested amount',
    );
  }
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingSettlementResult',
    ok: true,
    requestId: request.requestId,
    usageEventId: request.usageEventId,
    fundingRef: request.fundingRef,
    receiptId: raw.receiptId,
    settledUsd: microsToUsd(settledMicros),
    cumulativeSettledUsd: microsToUsd(cumulativeMicros),
    duplicate: raw.duplicate,
  };
}

function validateCancellationAccepted(
  request: FundingCancellationRequest,
  raw: unknown,
): FundingCancellationResult {
  if (!isRecord(raw)) {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.invalid_request',
      'funding adapter returned a non-object cancellation result',
    );
  }
  if (raw.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.invalid_request',
      'cancellation result has an incompatible contract apiVersion',
    );
  }
  if (raw.kind !== 'FundingCancellationResult') {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.invalid_request',
      'cancellation result has an unexpected kind',
    );
  }
  if (raw.ok !== true) {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.invalid_request',
      'cancellation result is missing ok',
    );
  }
  if (raw.requestId !== request.requestId) {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.binding_mismatch',
      'cancellation result requestId does not match the request',
    );
  }
  if (raw.fundingRef !== request.fundingRef) {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.binding_mismatch',
      'cancellation result fundingRef does not match the admitted reference',
    );
  }
  if (!isRef(raw.receiptId)) {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.invalid_request',
      'cancellation result has no valid receipt id',
    );
  }
  if (typeof raw.duplicate !== 'boolean') {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.invalid_request',
      'cancellation result is missing duplicate',
    );
  }
  const releasedMicros = usdToMicros(raw.releasedUsd);
  if (releasedMicros === null) {
    return denyResult(
      'FundingCancellationResult',
      request.requestId,
      'funding.invalid_request',
      'cancellation result releasedUsd is invalid',
    );
  }
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingCancellationResult',
    ok: true,
    requestId: request.requestId,
    fundingRef: request.fundingRef,
    receiptId: raw.receiptId,
    releasedUsd: microsToUsd(releasedMicros),
    duplicate: raw.duplicate,
  };
}

function validateReconciliationAccepted(
  request: FundingReconciliationRequest,
  raw: unknown,
): FundingReconciliationResult {
  if (!isRecord(raw)) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'funding adapter returned a non-object reconciliation result',
    );
  }
  if (raw.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result has an incompatible contract apiVersion',
    );
  }
  if (raw.kind !== 'FundingReconciliationResult') {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result has an unexpected kind',
    );
  }
  if (raw.ok !== true) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result is missing ok',
    );
  }
  for (const key of ['requestId', 'fundingRef', 'organizationId', 'runId'] as const) {
    if (raw[key] !== request[key]) {
      return denyResult(
        'FundingReconciliationResult',
        request.requestId,
        'funding.binding_mismatch',
        `reconciliation result ${key} does not match the request`,
      );
    }
  }
  if (typeof raw.state !== 'string' || !STATE_SET.has(raw.state)) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result has an unsupported state',
    );
  }
  const ceilingMicros = usdToMicros(raw.ceilingUsd);
  if (ceilingMicros === null) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result ceilingUsd is invalid',
    );
  }
  const settledMicros = usdToMicros(raw.settledUsd);
  if (settledMicros === null || settledMicros > ceilingMicros) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result settledUsd is invalid for the admitted ceiling',
    );
  }
  const state = raw.state as FundingState;
  if (state === 'reserved' && settledMicros !== 0) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reserved reconciliation result cannot carry a settled total',
    );
  }
  const expiresAt = parseTimestamp(raw.expiresAt);
  if (expiresAt === null) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result expiresAt is not a valid timestamp',
    );
  }
  if (!Array.isArray(raw.receipts)) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation result receipts must be an array',
    );
  }
  const receipts: FundingReceipt[] = [];
  const seenUsageEventIds = new Set<string>();
  const seenReceiptIds = new Set<string>();
  let receiptMicros = 0;
  for (const entry of raw.receipts) {
    if (!isRecord(entry)) {
      return denyResult(
        'FundingReconciliationResult',
        request.requestId,
        'funding.invalid_request',
        'reconciliation receipt is not an object',
      );
    }
    if (!isRef(entry.usageEventId) || !isRef(entry.receiptId)) {
      return denyResult(
        'FundingReconciliationResult',
        request.requestId,
        'funding.invalid_request',
        'reconciliation receipt is missing a valid id',
      );
    }
    const amountMicros = usdToMicros(entry.amountUsd);
    if (amountMicros === null) {
      return denyResult(
        'FundingReconciliationResult',
        request.requestId,
        'funding.invalid_request',
        'reconciliation receipt amountUsd is invalid',
      );
    }
    if (seenUsageEventIds.has(entry.usageEventId) || seenReceiptIds.has(entry.receiptId)) {
      return denyResult(
        'FundingReconciliationResult',
        request.requestId,
        'funding.invalid_request',
        'reconciliation receipts contain duplicate identities',
      );
    }
    seenUsageEventIds.add(entry.usageEventId);
    seenReceiptIds.add(entry.receiptId);
    receiptMicros += amountMicros;
    if (receiptMicros > settledMicros) {
      return denyResult(
        'FundingReconciliationResult',
        request.requestId,
        'funding.invalid_request',
        'reconciliation receipts exceed the settled total',
      );
    }
    receipts.push({
      usageEventId: entry.usageEventId,
      receiptId: entry.receiptId,
      amountUsd: microsToUsd(amountMicros),
    });
  }
  if (receiptMicros !== settledMicros) {
    return denyResult(
      'FundingReconciliationResult',
      request.requestId,
      'funding.invalid_request',
      'reconciliation receipts do not sum to the settled total',
    );
  }
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind: 'FundingReconciliationResult',
    ok: true,
    requestId: request.requestId,
    fundingRef: request.fundingRef,
    organizationId: request.organizationId,
    runId: request.runId,
    state,
    ceilingUsd: microsToUsd(ceilingMicros),
    settledUsd: microsToUsd(settledMicros),
    expiresAt,
    receipts,
  };
}

type ResolvedLocalOptions = {
  capMicros: number;
  payerRef: string;
  reservationTtlMs: number;
  now: FundingClock;
};

function resolveLocalOptions(options: unknown): ResolvedLocalOptions {
  if (!isRecord(options)) throw new TypeError('createLocalFundingAdapter options are required');
  const defaultMicros = usdToMicros(options.defaultCeilingUsd);
  if (defaultMicros === null || defaultMicros <= 0) {
    throw new RangeError('defaultCeilingUsd must be a positive USD amount with at most 6 decimals');
  }
  let maxMicros: number | null = null;
  if (options.maxCeilingUsd !== undefined) {
    const parsed = usdToMicros(options.maxCeilingUsd);
    if (parsed === null || parsed <= 0) {
      throw new RangeError('maxCeilingUsd must be a positive USD amount with at most 6 decimals');
    }
    if (parsed < defaultMicros) {
      throw new RangeError('maxCeilingUsd must be greater than or equal to defaultCeilingUsd');
    }
    maxMicros = parsed;
  }
  const rawPayer = options.payerId === undefined ? 'local-operator' : options.payerId;
  if (!isRef(rawPayer)) {
    throw new TypeError('payerId must be a non-empty string of at most 200 characters');
  }
  let reservationTtlMs = DEFAULT_RESERVATION_TTL_MS;
  if (options.reservationTtlMs !== undefined) {
    const ttl = options.reservationTtlMs;
    if (
      typeof ttl !== 'number' ||
      !Number.isFinite(ttl) ||
      ttl < 1 ||
      ttl > MAX_RESERVATION_TTL_MS
    ) {
      throw new RangeError(
        `reservationTtlMs must be a number between 1 and ${MAX_RESERVATION_TTL_MS}`,
      );
    }
    reservationTtlMs = ttl;
  }
  let now: FundingClock = () => new Date();
  if (options.now !== undefined) {
    if (typeof options.now === 'function') {
      now = options.now as FundingClock;
    } else if (options.now instanceof Date) {
      const fixed = options.now;
      now = () => fixed;
    } else {
      throw new TypeError('now must be a function returning a Date or epoch milliseconds');
    }
  }
  // maxCeilingUsd overrides the default cap; requests are clamped to the active cap.
  return {
    capMicros: maxMicros ?? defaultMicros,
    payerRef: rawPayer.trim(),
    reservationTtlMs,
    now,
  };
}

function readNowMs(now: FundingClock): number {
  const value = now();
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) {
      throw new RangeError('now() must return a valid Date or epoch milliseconds');
    }
    return value.getTime();
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw new RangeError('now() must return a valid Date or epoch milliseconds');
}

function admissionFingerprint(body: unknown): string {
  const record = isRecord(body) ? body : {};
  return canonicalJson({
    apiVersion: record.apiVersion,
    kind: record.kind,
    requestId: record.requestId,
    organizationId: record.organizationId,
    runId: record.runId,
    routineId: record.routineId ?? null,
    actorUserId: record.actorUserId,
    agentUserId: record.agentUserId,
    startMethod: record.startMethod,
    credentialMode: record.credentialMode,
    requestedCeilingUsd: usdToMicros(record.requestedCeilingUsd) ?? record.requestedCeilingUsd,
  });
}

function settlementFingerprint(body: unknown): string {
  const record = isRecord(body) ? body : {};
  return canonicalJson({
    apiVersion: record.apiVersion,
    kind: record.kind,
    requestId: record.requestId,
    usageEventId: record.usageEventId,
    fundingRef: record.fundingRef,
    organizationId: record.organizationId,
    runId: record.runId,
    amountUsd: usdToMicros(record.amountUsd) ?? record.amountUsd,
    occurredAt: parseTimestamp(record.occurredAt) ?? record.occurredAt,
  });
}

function cancellationFingerprint(body: unknown): string {
  const record = isRecord(body) ? body : {};
  return canonicalJson({
    apiVersion: record.apiVersion,
    kind: record.kind,
    requestId: record.requestId,
    fundingRef: record.fundingRef,
    organizationId: record.organizationId,
    runId: record.runId,
    reason: record.reason,
  });
}

function settlementEventFingerprint(request: FundingSettlementRequest): string {
  return canonicalJson({
    usageEventId: request.usageEventId,
    fundingRef: request.fundingRef,
    organizationId: request.organizationId,
    runId: request.runId,
    amountMicros: usdToMicros(request.amountUsd),
    occurredAt: parseTimestamp(request.occurredAt),
  });
}

function cloneAdmissionResult(result: FundingAdmissionResult): FundingAdmissionResult {
  return { ...result };
}

function cloneSettlementResult(result: FundingSettlementResult): FundingSettlementResult {
  return { ...result };
}

function cloneCancellationResult(result: FundingCancellationResult): FundingCancellationResult {
  return { ...result };
}

function replaySettlement(result: FundingSettlementResult): FundingSettlementResult {
  if (result.ok) return { ...result, duplicate: true };
  return { ...result };
}

function replayCancellation(result: FundingCancellationResult): FundingCancellationResult {
  if (result.ok) return { ...result, duplicate: true };
  return { ...result };
}

type LocalReceipt = {
  usageEventId: string;
  receiptId: string;
  amountMicros: number;
  requestId: string;
};

type LocalCancellation = {
  receiptId: string;
  releasedMicros: number;
  requestId: string;
  reason: FundingCancellationReason;
};

type LocalReservation = {
  fundingRef: string;
  organizationId: string;
  runId: string;
  payerRef: string;
  ceilingMicros: number;
  expiresAtMs: number;
  expiresAt: string;
  state: FundingState;
  settledMicros: number;
  receipts: LocalReceipt[];
  cancellation: LocalCancellation | null;
};

type AdmissionMemo = { fingerprint: string; result: FundingAdmissionResult };
type SettlementMemo = { fingerprint: string; result: FundingSettlementResult };
type UsageEventMemo = { fingerprint: string; result: FundingSettlementAccepted };
type CancellationMemo = { fingerprint: string; result: FundingCancellationResult };

export function createLocalFundingAdapter(options: LocalFundingAdapterOptions): FundingAdapterV1 {
  const config = resolveLocalOptions(options);
  const admissions = new Map<string, AdmissionMemo>();
  const reservations = new Map<string, LocalReservation>();
  const settlementsByRequestId = new Map<string, SettlementMemo>();
  const usageEvents = new Map<string, UsageEventMemo>();
  const cancellationsByRequestId = new Map<string, CancellationMemo>();

  function materializeExpiry(reservation: LocalReservation, nowMs: number): void {
    if (
      (reservation.state === 'reserved' || reservation.state === 'partially_settled') &&
      nowMs >= reservation.expiresAtMs
    ) {
      reservation.state = 'expired';
    }
  }

  async function admit(request: FundingAdmissionRequest): Promise<FundingAdmissionResult> {
    const rawRequestId = validRequestIdFrom(request);
    const responseRequestId = rawRequestId ?? FALLBACK_REQUEST_ID;
    const fingerprint = admissionFingerprint(request);
    if (rawRequestId !== null) {
      const prior = admissions.get(rawRequestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) {
          return denyResult(
            'FundingAdmissionResult',
            responseRequestId,
            'funding.idempotency_conflict',
            'admission requestId was reused with a different payload',
          );
        }
        return cloneAdmissionResult(prior.result);
      }
    }
    const invalid = validateAdmissionRequest(request);
    if (invalid) {
      const result = denyResult(
        'FundingAdmissionResult',
        responseRequestId,
        'funding.invalid_request',
        invalid,
      );
      if (rawRequestId !== null) {
        admissions.set(rawRequestId, { fingerprint, result: cloneAdmissionResult(result) });
      }
      return result;
    }
    const requestedMicros = usdToMicros(request.requestedCeilingUsd);
    if (requestedMicros === null || requestedMicros <= 0) {
      const result = denyResult(
        'FundingAdmissionResult',
        responseRequestId,
        'funding.denied',
        'requestedCeilingUsd must be positive for local admission',
      );
      if (rawRequestId !== null) {
        admissions.set(rawRequestId, { fingerprint, result: cloneAdmissionResult(result) });
      }
      return result;
    }
    const admittedMicros = Math.min(requestedMicros, config.capMicros);
    const nowMs = readNowMs(config.now);
    const expiresAtMs = Math.floor(nowMs + config.reservationTtlMs);
    const fundingRef = `fund_${randomUUID()}`;
    const accepted: FundingAdmissionAccepted = {
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingAdmissionResult',
      ok: true,
      requestId: responseRequestId,
      fundingRef,
      organizationId: request.organizationId,
      runId: request.runId,
      payerRef: config.payerRef,
      ceilingUsd: microsToUsd(admittedMicros),
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
    reservations.set(fundingRef, {
      fundingRef,
      organizationId: request.organizationId,
      runId: request.runId,
      payerRef: config.payerRef,
      ceilingMicros: admittedMicros,
      expiresAtMs,
      expiresAt: accepted.expiresAt,
      state: 'reserved',
      settledMicros: 0,
      receipts: [],
      cancellation: null,
    });
    if (rawRequestId !== null) {
      admissions.set(rawRequestId, { fingerprint, result: cloneAdmissionResult(accepted) });
    }
    return cloneAdmissionResult(accepted);
  }

  async function settle(request: FundingSettlementRequest): Promise<FundingSettlementResult> {
    const rawRequestId = validRequestIdFrom(request);
    const responseRequestId = rawRequestId ?? FALLBACK_REQUEST_ID;
    const invalid = validateSettlementRequest(request);
    if (invalid) {
      return denyResult(
        'FundingSettlementResult',
        responseRequestId,
        'funding.invalid_request',
        invalid,
      );
    }
    const fingerprint = settlementFingerprint(request);
    if (rawRequestId !== null) {
      const prior = settlementsByRequestId.get(rawRequestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) {
          return denyResult(
            'FundingSettlementResult',
            responseRequestId,
            'funding.idempotency_conflict',
            'settlement requestId was reused with a different payload',
          );
        }
        return replaySettlement(prior.result);
      }
    }
    const remember = (result: FundingSettlementResult): FundingSettlementResult => {
      if (rawRequestId !== null) {
        settlementsByRequestId.set(rawRequestId, {
          fingerprint,
          result: cloneSettlementResult(result),
        });
      }
      return result;
    };
    const reservation = reservations.get(request.fundingRef);
    if (
      !reservation ||
      reservation.organizationId !== request.organizationId ||
      reservation.runId !== request.runId
    ) {
      return remember(
        denyResult(
          'FundingSettlementResult',
          responseRequestId,
          'funding.binding_mismatch',
          'funding reference is unknown or not bound to this organization and run',
        ),
      );
    }
    const amountMicros = usdToMicros(request.amountUsd);
    if (amountMicros === null) {
      return remember(
        denyResult(
          'FundingSettlementResult',
          responseRequestId,
          'funding.invalid_request',
          'amountUsd is invalid',
        ),
      );
    }
    const eventFingerprint = settlementEventFingerprint(request);
    const priorEvent = usageEvents.get(request.usageEventId);
    if (priorEvent) {
      if (priorEvent.fingerprint !== eventFingerprint) {
        return remember(
          denyResult(
            'FundingSettlementResult',
            responseRequestId,
            'funding.idempotency_conflict',
            'usageEventId was reused with different event fields',
          ),
        );
      }
      return remember({
        ...priorEvent.result,
        requestId: responseRequestId,
        duplicate: true,
      });
    }
    materializeExpiry(reservation, readNowMs(config.now));
    if (reservation.state === 'expired') {
      return remember(
        denyResult(
          'FundingSettlementResult',
          responseRequestId,
          'funding.expired',
          'funding reference has expired',
        ),
      );
    }
    if (reservation.state === 'cancelled' || reservation.state === 'released') {
      return remember(
        denyResult(
          'FundingSettlementResult',
          responseRequestId,
          'funding.invalid_request',
          `funding reference is ${reservation.state} and cannot be reopened`,
        ),
      );
    }
    const remainingMicros = reservation.ceilingMicros - reservation.settledMicros;
    if (reservation.state === 'settled' && amountMicros === 0) {
      return remember(
        denyResult(
          'FundingSettlementResult',
          responseRequestId,
          'funding.invalid_request',
          'funding reference is settled and cannot be reopened',
        ),
      );
    }
    if (amountMicros > remainingMicros) {
      return remember(
        denyResult(
          'FundingSettlementResult',
          responseRequestId,
          'funding.ceiling_exceeded',
          'settlement amount exceeds the remaining admitted ceiling',
        ),
      );
    }
    const receiptId = `rcpt_${randomUUID()}`;
    const cumulativeMicros = reservation.settledMicros + amountMicros;
    reservation.receipts.push({
      usageEventId: request.usageEventId,
      receiptId,
      amountMicros,
      requestId: responseRequestId,
    });
    reservation.settledMicros = cumulativeMicros;
    if (cumulativeMicros >= reservation.ceilingMicros) {
      reservation.state = 'settled';
    } else if (cumulativeMicros > 0) {
      reservation.state = 'partially_settled';
    }
    const accepted: FundingSettlementAccepted = {
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingSettlementResult',
      ok: true,
      requestId: responseRequestId,
      usageEventId: request.usageEventId,
      fundingRef: request.fundingRef,
      receiptId,
      settledUsd: microsToUsd(amountMicros),
      cumulativeSettledUsd: microsToUsd(cumulativeMicros),
      duplicate: false,
    };
    usageEvents.set(request.usageEventId, {
      fingerprint: eventFingerprint,
      result: { ...accepted },
    });
    return remember(accepted);
  }

  async function cancel(request: FundingCancellationRequest): Promise<FundingCancellationResult> {
    const rawRequestId = validRequestIdFrom(request);
    const responseRequestId = rawRequestId ?? FALLBACK_REQUEST_ID;
    const invalid = validateCancellationRequest(request);
    if (invalid) {
      return denyResult(
        'FundingCancellationResult',
        responseRequestId,
        'funding.invalid_request',
        invalid,
      );
    }
    const fingerprint = cancellationFingerprint(request);
    if (rawRequestId !== null) {
      const prior = cancellationsByRequestId.get(rawRequestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) {
          return denyResult(
            'FundingCancellationResult',
            responseRequestId,
            'funding.idempotency_conflict',
            'cancellation requestId was reused with a different payload',
          );
        }
        return replayCancellation(prior.result);
      }
    }
    const remember = (result: FundingCancellationResult): FundingCancellationResult => {
      if (rawRequestId !== null) {
        cancellationsByRequestId.set(rawRequestId, {
          fingerprint,
          result: cloneCancellationResult(result),
        });
      }
      return result;
    };
    const reservation = reservations.get(request.fundingRef);
    if (
      !reservation ||
      reservation.organizationId !== request.organizationId ||
      reservation.runId !== request.runId
    ) {
      return remember(
        denyResult(
          'FundingCancellationResult',
          responseRequestId,
          'funding.binding_mismatch',
          'funding reference is unknown or not bound to this organization and run',
        ),
      );
    }
    materializeExpiry(reservation, readNowMs(config.now));
    if (reservation.state === 'cancelled' || reservation.state === 'released') {
      const existing = reservation.cancellation;
      if (!existing) {
        return remember(
          denyResult(
            'FundingCancellationResult',
            responseRequestId,
            'funding.invalid_request',
            'funding reference is terminal without a cancellation receipt',
          ),
        );
      }
      return remember({
        apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
        kind: 'FundingCancellationResult',
        ok: true,
        requestId: responseRequestId,
        fundingRef: request.fundingRef,
        receiptId: existing.receiptId,
        releasedUsd: microsToUsd(existing.releasedMicros),
        duplicate: true,
      });
    }
    if (reservation.state === 'expired') {
      return remember(
        denyResult(
          'FundingCancellationResult',
          responseRequestId,
          'funding.expired',
          'funding reference has expired',
        ),
      );
    }
    if (reservation.state === 'settled') {
      return remember(
        denyResult(
          'FundingCancellationResult',
          responseRequestId,
          'funding.invalid_request',
          'funding reference is settled and cannot be cancelled',
        ),
      );
    }
    const releasedMicros = reservation.ceilingMicros - reservation.settledMicros;
    const receiptId = `cxl_${randomUUID()}`;
    reservation.state = reservation.settledMicros === 0 ? 'cancelled' : 'released';
    reservation.cancellation = {
      receiptId,
      releasedMicros,
      requestId: responseRequestId,
      reason: request.reason,
    };
    const accepted: FundingCancellationAccepted = {
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingCancellationResult',
      ok: true,
      requestId: responseRequestId,
      fundingRef: request.fundingRef,
      receiptId,
      releasedUsd: microsToUsd(releasedMicros),
      duplicate: false,
    };
    return remember(accepted);
  }

  async function reconcile(
    request: FundingReconciliationRequest,
  ): Promise<FundingReconciliationResult> {
    const rawRequestId = validRequestIdFrom(request);
    const responseRequestId = rawRequestId ?? FALLBACK_REQUEST_ID;
    const invalid = validateReconciliationRequest(request);
    if (invalid) {
      return denyResult(
        'FundingReconciliationResult',
        responseRequestId,
        'funding.invalid_request',
        invalid,
      );
    }
    const reservation = reservations.get(request.fundingRef);
    if (
      !reservation ||
      reservation.organizationId !== request.organizationId ||
      reservation.runId !== request.runId
    ) {
      return denyResult(
        'FundingReconciliationResult',
        responseRequestId,
        'funding.binding_mismatch',
        'funding reference is unknown or not bound to this organization and run',
      );
    }
    materializeExpiry(reservation, readNowMs(config.now));
    const accepted: FundingReconciliationAccepted = {
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind: 'FundingReconciliationResult',
      ok: true,
      requestId: responseRequestId,
      fundingRef: request.fundingRef,
      organizationId: request.organizationId,
      runId: request.runId,
      state: reservation.state,
      ceilingUsd: microsToUsd(reservation.ceilingMicros),
      settledUsd: microsToUsd(reservation.settledMicros),
      expiresAt: reservation.expiresAt,
      receipts: reservation.receipts.map((receipt) => ({
        usageEventId: receipt.usageEventId,
        receiptId: receipt.receiptId,
        amountUsd: microsToUsd(receipt.amountMicros),
      })),
    };
    return accepted;
  }

  return { admit, settle, cancel, reconcile };
}

type ResolvedHttpOptions = {
  baseUrl: string;
  getAuthHeader: () => string | Promise<string>;
  timeoutMs: number;
  fetchImpl: FetchLike;
  now: FundingClock;
};

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function normalizeBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new TypeError('baseUrl must be a non-empty URL string');
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new TypeError('baseUrl must be a valid URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new TypeError('baseUrl must use https');
  }
  if (parsed.username || parsed.password) {
    throw new TypeError('baseUrl must not embed credentials');
  }
  if (parsed.search || parsed.hash) {
    throw new TypeError('baseUrl must not include a query or fragment');
  }
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
    throw new TypeError('non-loopback funding adapters require https');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

function resolveHttpOptions(options: unknown): ResolvedHttpOptions {
  if (!isRecord(options)) throw new TypeError('createHttpFundingAdapter options are required');
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  if (typeof options.getAuthHeader !== 'function') {
    throw new TypeError(
      'getAuthHeader must be a function returning the Authorization header value',
    );
  }
  let timeoutMs = DEFAULT_HTTP_TIMEOUT_MS;
  if (options.timeoutMs !== undefined) {
    const value = options.timeoutMs;
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 1 ||
      value > MAX_HTTP_TIMEOUT_MS
    ) {
      throw new RangeError(`timeoutMs must be a number between 1 and ${MAX_HTTP_TIMEOUT_MS}`);
    }
    timeoutMs = value;
  }
  const fetchImpl = options.fetchImpl === undefined ? fetch : options.fetchImpl;
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function');
  let now: FundingClock = () => new Date();
  if (options.now !== undefined) {
    if (typeof options.now === 'function') {
      now = options.now as FundingClock;
    } else if (options.now instanceof Date) {
      const fixed = options.now;
      now = () => fixed;
    } else {
      throw new TypeError('now must be a function returning a Date or epoch milliseconds');
    }
  }
  return {
    baseUrl,
    getAuthHeader: options.getAuthHeader as () => string | Promise<string>,
    timeoutMs,
    fetchImpl: fetchImpl as FetchLike,
    now,
  };
}

type HttpTransportOutcome =
  | { ok: true; status: number; text: string }
  | { ok: false; code: FundingErrorCode; retryable: boolean; message: string };

async function postFundingJson(
  config: ResolvedHttpOptions,
  endpoint: keyof typeof FUNDING_ADAPTER_ENDPOINTS,
  body: unknown,
): Promise<HttpTransportOutcome> {
  let rawHeader: unknown;
  try {
    rawHeader = await config.getAuthHeader();
  } catch {
    return {
      ok: false,
      code: 'funding.unavailable',
      retryable: true,
      message: 'funding adapter credentials are unavailable',
    };
  }
  if (typeof rawHeader !== 'string' || rawHeader.trim().length === 0 || /[\r\n]/.test(rawHeader)) {
    return {
      ok: false,
      code: 'funding.invalid_request',
      retryable: false,
      message: 'funding adapter auth header is missing or invalid',
    };
  }
  const authorization = rawHeader.trim();
  try {
    const response = await config.fetchImpl(
      `${config.baseUrl}${FUNDING_ADAPTER_ENDPOINTS[endpoint]}`,
      {
        method: 'POST',
        headers: {
          authorization,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(Math.max(1, Math.floor(config.timeoutMs))),
      },
    );
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      return {
        ok: false,
        code: 'funding.invalid_request',
        retryable: false,
        message: 'funding adapter response exceeds the response size limit',
      };
    }
    return { ok: true, status: response.status, text };
  } catch (error) {
    const name = isRecord(error) && typeof error.name === 'string' ? error.name : '';
    const timedOut = name === 'TimeoutError' || name === 'AbortError';
    return {
      ok: false,
      code: 'funding.unavailable',
      retryable: true,
      message: timedOut
        ? `funding adapter request timed out after ${config.timeoutMs} ms`
        : 'funding adapter request failed or refused a redirect',
    };
  }
}

type HttpFundingPin = {
  organizationId: string;
  runId: string;
  payerRef: string;
  ceilingMicros: number;
  expiresAtMs: number;
};

const MAX_TRACKED_PINS = 1024;

export function createHttpFundingAdapter(options: HttpFundingAdapterOptions): FundingAdapterV1 {
  const config = resolveHttpOptions(options);
  const pins = new Map<string, HttpFundingPin>();

  function rememberPin(fundingRef: string, pin: HttpFundingPin): void {
    if (!pins.has(fundingRef) && pins.size >= MAX_TRACKED_PINS) {
      const oldest = pins.keys().next().value;
      if (oldest !== undefined) pins.delete(oldest);
    }
    pins.set(fundingRef, pin);
  }

  function pinBindingDenial<K extends FundingResultKind>(
    kind: K,
    request: { requestId: string; fundingRef: string; organizationId: string; runId: string },
  ): DenialFor<K> | null {
    const pin = pins.get(request.fundingRef);
    if (pin && (pin.organizationId !== request.organizationId || pin.runId !== request.runId)) {
      return denyResult(
        kind,
        request.requestId,
        'funding.binding_mismatch',
        'funding reference is not bound to this organization and run',
      );
    }
    return null;
  }

  async function admit(request: FundingAdmissionRequest): Promise<FundingAdmissionResult> {
    const requestId = validRequestIdFrom(request) ?? FALLBACK_REQUEST_ID;
    const invalid = validateAdmissionRequest(request);
    if (invalid) {
      return denyResult('FundingAdmissionResult', requestId, 'funding.invalid_request', invalid);
    }
    const http = await postFundingJson(config, 'admit', request);
    if (!http.ok) {
      return denyResult(
        'FundingAdmissionResult',
        requestId,
        http.code,
        http.message,
        http.retryable,
      );
    }
    const classified = classifyHttp(
      'FundingAdmissionResult',
      request.requestId,
      http.status,
      http.text,
    );
    if (!classified.accepted) return classified.denial;
    const accepted = validateAdmissionAccepted(request, classified.body, readNowMs(config.now));
    if (accepted.ok) {
      const ceilingMicros = usdToMicros(accepted.ceilingUsd);
      const expiresAtMs = Date.parse(accepted.expiresAt);
      if (ceilingMicros !== null && Number.isFinite(expiresAtMs)) {
        rememberPin(accepted.fundingRef, {
          organizationId: accepted.organizationId,
          runId: accepted.runId,
          payerRef: accepted.payerRef,
          ceilingMicros,
          expiresAtMs,
        });
      }
    }
    return accepted;
  }

  async function settle(request: FundingSettlementRequest): Promise<FundingSettlementResult> {
    const requestId = validRequestIdFrom(request) ?? FALLBACK_REQUEST_ID;
    const invalid = validateSettlementRequest(request);
    if (invalid) {
      return denyResult('FundingSettlementResult', requestId, 'funding.invalid_request', invalid);
    }
    const bindingDenial = pinBindingDenial('FundingSettlementResult', request);
    if (bindingDenial) return bindingDenial;
    const http = await postFundingJson(config, 'settle', request);
    if (!http.ok) {
      return denyResult(
        'FundingSettlementResult',
        requestId,
        http.code,
        http.message,
        http.retryable,
      );
    }
    const classified = classifyHttp(
      'FundingSettlementResult',
      request.requestId,
      http.status,
      http.text,
    );
    if (!classified.accepted) return classified.denial;
    const accepted = validateSettlementAccepted(request, classified.body);
    if (accepted.ok) {
      const pin = pins.get(request.fundingRef);
      const cumulativeMicros = usdToMicros(accepted.cumulativeSettledUsd);
      if (pin && cumulativeMicros !== null && cumulativeMicros > pin.ceilingMicros) {
        return denyResult(
          'FundingSettlementResult',
          request.requestId,
          'funding.ceiling_exceeded',
          'settlement result exceeded the admitted ceiling',
        );
      }
    }
    return accepted;
  }

  async function cancel(request: FundingCancellationRequest): Promise<FundingCancellationResult> {
    const requestId = validRequestIdFrom(request) ?? FALLBACK_REQUEST_ID;
    const invalid = validateCancellationRequest(request);
    if (invalid) {
      return denyResult('FundingCancellationResult', requestId, 'funding.invalid_request', invalid);
    }
    const bindingDenial = pinBindingDenial('FundingCancellationResult', request);
    if (bindingDenial) return bindingDenial;
    const http = await postFundingJson(config, 'cancel', request);
    if (!http.ok) {
      return denyResult(
        'FundingCancellationResult',
        requestId,
        http.code,
        http.message,
        http.retryable,
      );
    }
    const classified = classifyHttp(
      'FundingCancellationResult',
      request.requestId,
      http.status,
      http.text,
    );
    if (!classified.accepted) return classified.denial;
    const accepted = validateCancellationAccepted(request, classified.body);
    if (accepted.ok) {
      const pin = pins.get(request.fundingRef);
      const releasedMicros = usdToMicros(accepted.releasedUsd);
      if (pin && releasedMicros !== null && releasedMicros > pin.ceilingMicros) {
        return denyResult(
          'FundingCancellationResult',
          request.requestId,
          'funding.ceiling_exceeded',
          'cancellation released amount exceeded the admitted ceiling',
        );
      }
    }
    return accepted;
  }

  async function reconcile(
    request: FundingReconciliationRequest,
  ): Promise<FundingReconciliationResult> {
    const requestId = validRequestIdFrom(request) ?? FALLBACK_REQUEST_ID;
    const invalid = validateReconciliationRequest(request);
    if (invalid) {
      return denyResult(
        'FundingReconciliationResult',
        requestId,
        'funding.invalid_request',
        invalid,
      );
    }
    const bindingDenial = pinBindingDenial('FundingReconciliationResult', request);
    if (bindingDenial) return bindingDenial;
    const http = await postFundingJson(config, 'reconcile', request);
    if (!http.ok) {
      return denyResult(
        'FundingReconciliationResult',
        requestId,
        http.code,
        http.message,
        http.retryable,
      );
    }
    const classified = classifyHttp(
      'FundingReconciliationResult',
      request.requestId,
      http.status,
      http.text,
    );
    if (!classified.accepted) return classified.denial;
    const accepted = validateReconciliationAccepted(request, classified.body);
    if (accepted.ok) {
      const pin = pins.get(request.fundingRef);
      if (pin) {
        const ceilingMicros = usdToMicros(accepted.ceilingUsd);
        if (ceilingMicros !== null && ceilingMicros !== pin.ceilingMicros) {
          return denyResult(
            'FundingReconciliationResult',
            request.requestId,
            ceilingMicros > pin.ceilingMicros
              ? 'funding.ceiling_exceeded'
              : 'funding.invalid_request',
            'reconciliation result ceiling does not match the admitted ceiling',
          );
        }
        const expiresAtMs = Date.parse(accepted.expiresAt);
        if (Number.isFinite(expiresAtMs) && expiresAtMs !== pin.expiresAtMs) {
          return denyResult(
            'FundingReconciliationResult',
            request.requestId,
            'funding.invalid_request',
            'reconciliation result expiry does not match the admitted expiry',
          );
        }
      }
    }
    return accepted;
  }

  return { admit, settle, cancel, reconcile };
}
