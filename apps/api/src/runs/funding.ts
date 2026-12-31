/**
 * Core run-runtime wrapper over the accepted Funding Adapter v1 contract
 * (`extensions.headways.dev/v1`).
 *
 * This module contains zero commercial, billing, pricing, or wallet logic.
 * It validates envelope shape and run/organization binding before delegating
 * to the caller-supplied `FundingAdapterV1` (local OSS or hosted HTTP), and
 * fails closed with `funding.unavailable` if the adapter throws or returns a
 * malformed result. It never silently falls back from a hosted HTTP adapter to
 * a local payer.
 */

export const FUNDING_ADAPTER_CONTRACT_VERSION = 'extensions.headways.dev/v1' as const;
export type FundingAdapterApiVersion = typeof FUNDING_ADAPTER_CONTRACT_VERSION;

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

export type FundingStartMethod =
  | 'manual'
  | 'schedule'
  | 'share_link'
  | 'ad_hoc'
  | 'source_change'
  | 'messaging'
  | 'conversation_message'
  | 'retry';

export type FundingCredentialMode = 'headways' | 'personal' | 'byok' | 'payg';

export type FundingCancellationReason =
  | 'run.terminal'
  | 'run.failed'
  | 'proof.cleanup'
  | 'recovery'
  | 'expiry';

export type FundingState =
  | 'reserved'
  | 'partially_settled'
  | 'settled'
  | 'expired'
  | 'cancelled'
  | 'released';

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

export interface FundingAdapterV1 {
  admit(request: FundingAdmissionRequest): Promise<FundingAdmissionResult>;
  settle(request: FundingSettlementRequest): Promise<FundingSettlementResult>;
  cancel(request: FundingCancellationRequest): Promise<FundingCancellationResult>;
  reconcile(request: FundingReconciliationRequest): Promise<FundingReconciliationResult>;
}

export type FundingResultKind =
  | 'FundingAdmissionResult'
  | 'FundingSettlementResult'
  | 'FundingCancellationResult'
  | 'FundingReconciliationResult';

export type FundingRequestKind =
  | 'FundingAdmissionRequest'
  | 'FundingSettlementRequest'
  | 'FundingCancellationRequest'
  | 'FundingReconciliationRequest';

export type CoreRunFundingBinding = {
  runId: string;
  organizationId: string;
};

export type CoreRunFundingService = {
  admit(request: unknown, binding: CoreRunFundingBinding): Promise<FundingAdmissionResult>;
  settle(request: unknown, binding: CoreRunFundingBinding): Promise<FundingSettlementResult>;
  cancel(request: unknown, binding: CoreRunFundingBinding): Promise<FundingCancellationResult>;
  reconcile(request: unknown, binding: CoreRunFundingBinding): Promise<FundingReconciliationResult>;
};

const ERROR_CODE_SET = new Set<string>(FUNDING_ERROR_CODES);
const FALLBACK_REQUEST_ID = 'invalid-request';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 1 && value.length <= 200;
}

function denyFunding<K extends FundingResultKind>(
  kind: K,
  requestId: string,
  code: FundingErrorCode,
  message: string,
  retryable = false,
): {
  apiVersion: FundingAdapterApiVersion;
  kind: K;
  ok: false;
  requestId: string;
  code: FundingErrorCode;
  retryable: boolean;
  message: string;
} {
  return {
    apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
    kind,
    ok: false,
    requestId,
    code,
    retryable,
    message,
  };
}

function requestIdFrom(payload: unknown): string {
  if (isRecord(payload) && isNonEmptyId(payload.requestId)) {
    return payload.requestId;
  }
  return FALLBACK_REQUEST_ID;
}

function validateEnvelope(
  payload: unknown,
  expectedRequestKind: FundingRequestKind,
  expectedResultKind: FundingResultKind,
  binding: CoreRunFundingBinding,
) {
  const requestId = requestIdFrom(payload);
  if (!isRecord(payload)) {
    return {
      ok: false as const,
      denial: denyFunding(
        expectedResultKind,
        requestId,
        'funding.invalid_request',
        'funding request body must be a JSON object',
      ),
    };
  }
  if (payload.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) {
    return {
      ok: false as const,
      denial: denyFunding(
        expectedResultKind,
        requestId,
        'funding.invalid_request',
        `apiVersion must be ${FUNDING_ADAPTER_CONTRACT_VERSION}`,
      ),
    };
  }
  if (payload.kind !== expectedRequestKind) {
    return {
      ok: false as const,
      denial: denyFunding(
        expectedResultKind,
        requestId,
        'funding.invalid_request',
        `kind must be ${expectedRequestKind}`,
      ),
    };
  }
  if (!isNonEmptyId(payload.requestId)) {
    return {
      ok: false as const,
      denial: denyFunding(
        expectedResultKind,
        requestId,
        'funding.invalid_request',
        'requestId must be a non-empty string',
      ),
    };
  }
  if (!isNonEmptyId(payload.runId) || !isNonEmptyId(payload.organizationId)) {
    return {
      ok: false as const,
      denial: denyFunding(
        expectedResultKind,
        requestId,
        'funding.invalid_request',
        'runId and organizationId must be non-empty strings',
      ),
    };
  }
  if (payload.runId !== binding.runId || payload.organizationId !== binding.organizationId) {
    return {
      ok: false as const,
      denial: denyFunding(
        expectedResultKind,
        requestId,
        'funding.binding_mismatch',
        'funding request runId or organizationId does not match the authenticated run',
      ),
    };
  }
  return { ok: true as const, requestId, payload };
}

function isValidResultEnvelope(value: unknown, expectedKind: FundingResultKind): boolean {
  if (!isRecord(value)) return false;
  if (value.apiVersion !== FUNDING_ADAPTER_CONTRACT_VERSION) return false;
  if (value.kind !== expectedKind) return false;
  if (typeof value.ok !== 'boolean') return false;
  if (!isNonEmptyId(value.requestId)) return false;
  if (value.ok === false) {
    return (
      typeof value.code === 'string' &&
      ERROR_CODE_SET.has(value.code) &&
      typeof value.retryable === 'boolean'
    );
  }
  return true;
}

async function invokeAdapter<TReq, TRes>(
  expectedRequestKind: FundingRequestKind,
  expectedResultKind: FundingResultKind,
  rawRequest: unknown,
  binding: CoreRunFundingBinding,
  call: (request: TReq) => Promise<TRes>,
): Promise<TRes> {
  const checked = validateEnvelope(rawRequest, expectedRequestKind, expectedResultKind, binding);
  if (!checked.ok) {
    return checked.denial as unknown as TRes;
  }
  try {
    const result = await call(checked.payload as TReq);
    if (!isValidResultEnvelope(result, expectedResultKind)) {
      return denyFunding(
        expectedResultKind,
        checked.requestId,
        'funding.unavailable',
        'funding adapter returned an invalid result envelope',
        true,
      ) as unknown as TRes;
    }
    return result;
  } catch {
    return denyFunding(
      expectedResultKind,
      checked.requestId,
      'funding.unavailable',
      'funding adapter unavailable',
      true,
    ) as unknown as TRes;
  }
}

export function createCoreRunFundingService(options: {
  adapter: FundingAdapterV1;
}): CoreRunFundingService {
  const { adapter } = options;
  return {
    admit(request, binding) {
      return invokeAdapter<FundingAdmissionRequest, FundingAdmissionResult>(
        'FundingAdmissionRequest',
        'FundingAdmissionResult',
        request,
        binding,
        (req) => adapter.admit(req),
      );
    },
    settle(request, binding) {
      return invokeAdapter<FundingSettlementRequest, FundingSettlementResult>(
        'FundingSettlementRequest',
        'FundingSettlementResult',
        request,
        binding,
        (req) => adapter.settle(req),
      );
    },
    cancel(request, binding) {
      return invokeAdapter<FundingCancellationRequest, FundingCancellationResult>(
        'FundingCancellationRequest',
        'FundingCancellationResult',
        request,
        binding,
        (req) => adapter.cancel(req),
      );
    },
    reconcile(request, binding) {
      return invokeAdapter<FundingReconciliationRequest, FundingReconciliationResult>(
        'FundingReconciliationRequest',
        'FundingReconciliationResult',
        request,
        binding,
        (req) => adapter.reconcile(req),
      );
    },
  };
}
