/**
 * Opt-in Core run-runtime routes (permission-check and Funding Adapter v1).
 *
 * Mounted at `/v1/workspace/runs` only when `runRuntime` is explicitly enabled.
 * Default-off keeps existing route tables and OSS deployments unchanged.
 *
 * Every request verifies `Authorization: Bearer <runJwt>` via `verifyRunToken`
 * before reading the body, and enforces `claims.runId === :id`.
 *
 * `POST /:id/permission-check` caches deterministic `(runId, toolCallSeq)`
 * decisions so replays return the exact same verdict and conflicting tool names
 * on an already-seen sequence number return `409`. When `evaluatePermission` is
 * omitted, throws, or returns an invalid verdict, the route fails closed with
 * `{ behavior: 'deny', message }`.
 */
import { Hono, type Context } from 'hono';
import {
  createCoreRunFundingService,
  FUNDING_ADAPTER_CONTRACT_VERSION,
  type FundingAdapterV1,
  type FundingErrorCode,
  type FundingResultKind,
} from './funding.js';

export const RUN_RUNTIME_BASE_PATH = '/v1/workspace/runs' as const;

export type RunTokenClaims = {
  runId: string;
  organizationId: string;
  userId?: string;
  [key: string]: unknown;
};

export type RunTokenVerifier = (
  token: string,
) => Promise<RunTokenClaims | null> | RunTokenClaims | null;

export type PermissionDecision = {
  behavior: 'allow' | 'deny' | 'ask';
  updatedInput?: Record<string, unknown> | null;
  message?: string | null;
  actionCardKind?: string | null;
};

export type PermissionEvaluationArgs = {
  runId: string;
  organizationId: string;
  claims: RunTokenClaims;
  toolName: string;
  input: unknown;
  toolCallSeq: number;
};

export type PermissionEvaluator = (
  args: PermissionEvaluationArgs,
) => Promise<PermissionDecision> | PermissionDecision;

export type CoreRunRuntimeApiConfig =
  | { enabled: false }
  | {
      enabled: true;
      verifyRunToken: RunTokenVerifier;
      fundingAdapter: FundingAdapterV1;
      evaluatePermission?: PermissionEvaluator;
    };

export type EnabledCoreRunRuntimeApiConfig = Extract<CoreRunRuntimeApiConfig, { enabled: true }>;

type CachedPermissionEntry = {
  toolName: string;
  promise: Promise<PermissionDecision>;
};

const VALID_BEHAVIORS = new Set<string>(['allow', 'deny', 'ask']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function extractBearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

function errorJson(c: Context, status: 400 | 401 | 403 | 409, code: string, message: string) {
  return c.json({ error: { code, message } }, status);
}

function fundingErrorStatus(code: FundingErrorCode): 400 | 402 | 403 | 409 | 503 {
  switch (code) {
    case 'funding.invalid_request':
      return 400;
    case 'funding.binding_mismatch':
      return 403;
    case 'funding.idempotency_conflict':
      return 409;
    case 'funding.unavailable':
      return 503;
    case 'funding.denied':
    case 'funding.ceiling_exceeded':
    case 'funding.expired':
      return 402;
  }
}

function normalizePermissionDecision(raw: unknown): PermissionDecision {
  if (!isRecord(raw) || typeof raw.behavior !== 'string' || !VALID_BEHAVIORS.has(raw.behavior)) {
    return { behavior: 'deny', message: 'permission evaluation returned an invalid decision' };
  }
  const decision: PermissionDecision = {
    behavior: raw.behavior as PermissionDecision['behavior'],
  };
  if (raw.updatedInput !== undefined) {
    if (raw.updatedInput !== null && !isRecord(raw.updatedInput)) {
      return { behavior: 'deny', message: 'permission evaluation returned an invalid updatedInput' };
    }
    decision.updatedInput = raw.updatedInput;
  }
  if (raw.message !== undefined) {
    if (raw.message !== null && typeof raw.message !== 'string') {
      return { behavior: 'deny', message: 'permission evaluation returned an invalid message' };
    }
    decision.message = raw.message;
  }
  if (raw.actionCardKind !== undefined) {
    if (raw.actionCardKind !== null && typeof raw.actionCardKind !== 'string') {
      return {
        behavior: 'deny',
        message: 'permission evaluation returned an invalid actionCardKind',
      };
    }
    decision.actionCardKind = raw.actionCardKind;
  }
  return decision;
}

async function authenticateRunRequest(
  c: Context,
  routeRunId: string,
  verifyRunToken: RunTokenVerifier,
): Promise<{ ok: true; claims: RunTokenClaims } | { ok: false; response: Response }> {
  const token = extractBearerToken(c.req.header('authorization'));
  if (!token) {
    return {
      ok: false,
      response: errorJson(c, 401, 'AUTHENTICATION_REQUIRED', 'missing or malformed bearer run token'),
    };
  }
  let claims: RunTokenClaims | null;
  try {
    claims = await verifyRunToken(token);
  } catch {
    return {
      ok: false,
      response: errorJson(c, 401, 'INVALID_RUN_TOKEN', 'invalid run token'),
    };
  }
  if (
    !claims ||
    !isNonEmptyString(claims.runId) ||
    !isNonEmptyString(claims.organizationId)
  ) {
    return {
      ok: false,
      response: errorJson(c, 401, 'INVALID_RUN_TOKEN', 'invalid run token'),
    };
  }
  if (claims.runId !== routeRunId) {
    return {
      ok: false,
      response: errorJson(c, 403, 'RUN_SCOPE_MISMATCH', 'run token is not authorized for this run'),
    };
  }
  return { ok: true, claims };
}

function invalidFundingBodyResponse(c: Context, kind: FundingResultKind) {
  return c.json(
    {
      apiVersion: FUNDING_ADAPTER_CONTRACT_VERSION,
      kind,
      ok: false,
      requestId: 'invalid-request',
      code: 'funding.invalid_request' as const,
      retryable: false,
      message: 'request body must be a JSON object',
    },
    400,
  );
}

export function createRunRuntimeRoutes(config: EnabledCoreRunRuntimeApiConfig): Hono {
  const app = new Hono({ strict: false });
  const funding = createCoreRunFundingService({ adapter: config.fundingAdapter });
  const permissionCache = new Map<string, CachedPermissionEntry>();

  app.post('/:id/permission-check', async (c) => {
    const runId = c.req.param('id');
    const auth = await authenticateRunRequest(c, runId, config.verifyRunToken);
    if (!auth.ok) return auth.response;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return errorJson(c, 400, 'INVALID_PERMISSION_REQUEST', 'request body must be valid JSON');
    }
    if (!isRecord(rawBody)) {
      return errorJson(c, 400, 'INVALID_PERMISSION_REQUEST', 'request body must be a JSON object');
    }

    const { toolName, input, toolCallSeq } = rawBody;
    if (!isNonEmptyString(toolName)) {
      return errorJson(
        c,
        400,
        'INVALID_PERMISSION_REQUEST',
        'toolName must be a non-empty string',
      );
    }
    if (typeof toolCallSeq !== 'number' || !Number.isSafeInteger(toolCallSeq) || toolCallSeq < 0) {
      return errorJson(
        c,
        400,
        'INVALID_PERMISSION_REQUEST',
        'toolCallSeq must be a non-negative safe integer',
      );
    }

    const cacheKey = `${runId}\0${toolCallSeq}`;
    const existing = permissionCache.get(cacheKey);
    if (existing) {
      if (existing.toolName !== toolName) {
        return errorJson(
          c,
          409,
          'TOOL_CALL_SEQ_CONFLICT',
          'toolCallSeq was already evaluated for a different toolName',
        );
      }
      const decision = await existing.promise;
      return c.json(decision, 200);
    }

    const evaluator = config.evaluatePermission;
    const promise: Promise<PermissionDecision> = evaluator
      ? Promise.resolve()
          .then(() =>
            evaluator({
              runId,
              organizationId: auth.claims.organizationId,
              claims: auth.claims,
              toolName,
              input,
              toolCallSeq,
            }),
          )
          .then(normalizePermissionDecision)
          .catch(() => ({ behavior: 'deny' as const, message: 'permission evaluation failed' }))
      : Promise.resolve({
          behavior: 'deny' as const,
          message: 'permission evaluation is not configured',
        });

    permissionCache.set(cacheKey, { toolName, promise });
    const decision = await promise;
    return c.json(decision, 200);
  });

  app.post('/:id/funding/admit', async (c) => {
    const runId = c.req.param('id');
    const auth = await authenticateRunRequest(c, runId, config.verifyRunToken);
    if (!auth.ok) return auth.response;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return invalidFundingBodyResponse(c, 'FundingAdmissionResult');
    }
    if (!isRecord(rawBody)) {
      return invalidFundingBodyResponse(c, 'FundingAdmissionResult');
    }

    const result = await funding.admit(rawBody, {
      runId,
      organizationId: auth.claims.organizationId,
    });
    return c.json(result, result.ok ? 200 : fundingErrorStatus(result.code));
  });

  app.post('/:id/funding/settle', async (c) => {
    const runId = c.req.param('id');
    const auth = await authenticateRunRequest(c, runId, config.verifyRunToken);
    if (!auth.ok) return auth.response;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return invalidFundingBodyResponse(c, 'FundingSettlementResult');
    }
    if (!isRecord(rawBody)) {
      return invalidFundingBodyResponse(c, 'FundingSettlementResult');
    }

    const result = await funding.settle(rawBody, {
      runId,
      organizationId: auth.claims.organizationId,
    });
    return c.json(result, result.ok ? 200 : fundingErrorStatus(result.code));
  });

  app.post('/:id/funding/cancel', async (c) => {
    const runId = c.req.param('id');
    const auth = await authenticateRunRequest(c, runId, config.verifyRunToken);
    if (!auth.ok) return auth.response;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return invalidFundingBodyResponse(c, 'FundingCancellationResult');
    }
    if (!isRecord(rawBody)) {
      return invalidFundingBodyResponse(c, 'FundingCancellationResult');
    }

    const result = await funding.cancel(rawBody, {
      runId,
      organizationId: auth.claims.organizationId,
    });
    return c.json(result, result.ok ? 200 : fundingErrorStatus(result.code));
  });

  return app;
}
