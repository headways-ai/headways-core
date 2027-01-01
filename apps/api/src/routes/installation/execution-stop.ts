import { randomUUID } from 'node:crypto';
import {
  ExecutionApprovalError,
  getExecutionStatus,
  reconcileExecutionStop,
  reEnableExecution,
  suspendExecution,
  type ExecutionActorScope,
  type ExecutionApprovalStore,
  type PodRetirementObservation,
} from '../../../../../packages/db/src/execution-approval.ts';

export type ExecutionStopAction = 'suspend' | 'status' | 'reconcile' | 're-enable';

export interface ExecutionStopHttpRequest {
  action: ExecutionStopAction;
  organizationId: string;
  headers: Record<string, string | undefined>;
  body?: Record<string, unknown>;
}

export interface ExecutionStopHttpResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface StopOperatorIdentity {
  subject: string;
  purpose: 'execution_stop' | 'provisioning' | 'customer_session' | 'api_key' | 'worker';
}

export type StopTokenVerifier = (input: {
  token: string;
  audience: string;
}) => Promise<StopOperatorIdentity | null>;

export interface ManagedOperatorExecutionStopOptions {
  store: ExecutionApprovalStore;
  audience: string;
  expectedStopSubject: string;
  provisionerSubject: string;
  verifyWorkloadIdentity: StopTokenVerifier;
  getInstallationMode: () => Promise<string | null>;
}

export interface InstallationOperatorExecutionStopOptions {
  store: ExecutionApprovalStore;
  audience: string;
  verifyInstallationOperator: StopTokenVerifier;
  getInstallationMode: () => Promise<string | null>;
  allowInManagedShared?: boolean;
}

const FORBIDDEN_CONTENT_FIELDS = new Set([
  'files',
  'messages',
  'prompts',
  'runs',
  'content',
  'emails',
  'credentials',
  'rawToken',
]);

function header(headers: Record<string, string | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

function bearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

function errorResponse(
  status: number,
  requestId: string,
  code: string,
  message: string,
): ExecutionStopHttpResponse {
  return {
    status,
    body: {
      error: {
        code,
        message,
        requestId,
        retryable: false,
      },
    },
  };
}

function rejectContentFields(
  requestId: string,
  body: Record<string, unknown> | undefined,
): ExecutionStopHttpResponse | null {
  if (!body) return null;
  for (const key of Object.keys(body)) {
    if (FORBIDDEN_CONTENT_FIELDS.has(key)) {
      return errorResponse(
        403,
        requestId,
        'CONTENT_ACCESS_FORBIDDEN',
        `execution-stop command does not accept customer-content field "${key}"`,
      );
    }
  }
  return null;
}

async function dispatchExecutionStopAction(
  store: ExecutionApprovalStore,
  actorId: string,
  actorScope: ExecutionActorScope,
  requestId: string,
  req: ExecutionStopHttpRequest,
): Promise<ExecutionStopHttpResponse> {
  const contentError = rejectContentFields(requestId, req.body);
  if (contentError) return contentError;

  const body = req.body ?? {};
  try {
    if (req.action === 'status') {
      const status = getExecutionStatus(store, req.organizationId);
      return { status: 200, body: { ...status } };
    }

    if (req.action === 'suspend') {
      const result = await suspendExecution(store, {
        organizationId: req.organizationId,
        reason: String(body.reason ?? ''),
        requestKey: String(body.requestKey ?? ''),
        operatorIdentity: actorId,
        actorScope,
        deadlineMs: typeof body.deadlineMs === 'number' ? body.deadlineMs : undefined,
      });
      return { status: 200, body: { ...result } };
    }

    if (req.action === 'reconcile') {
      const observations = Array.isArray(body.observations)
        ? (body.observations as PodRetirementObservation[])
        : [];
      const result = await reconcileExecutionStop(store, {
        organizationId: req.organizationId,
        stopId: String(body.stopId ?? ''),
        observations,
        operatorIdentity: actorId,
        actorScope,
        now: typeof body.now === 'string' ? new Date(body.now) : undefined,
      });
      return { status: 200, body: { ...result } };
    }

    if (req.action === 're-enable') {
      const result = await reEnableExecution(store, {
        organizationId: req.organizationId,
        reason: String(body.reason ?? ''),
        operatorIdentity: actorId,
        actorScope,
        requestKey: typeof body.requestKey === 'string' ? body.requestKey : undefined,
      });
      return { status: 200, body: { ...result } };
    }

    return errorResponse(400, requestId, 'INVALID_ACTION', 'unsupported execution-stop action');
  } catch (error) {
    if (error instanceof ExecutionApprovalError) {
      return errorResponse(error.status, requestId, error.code, error.message);
    }
    throw error;
  }
}

export function createManagedOperatorExecutionStopHandler(
  options: ManagedOperatorExecutionStopOptions,
) {
  return async function handleManagedExecutionStop(
    req: ExecutionStopHttpRequest,
  ): Promise<ExecutionStopHttpResponse> {
    const requestId = header(req.headers, 'x-request-id')?.trim() || randomUUID();
    const token = bearerToken(header(req.headers, 'authorization'));
    if (!token) {
      return errorResponse(401, requestId, 'UNAUTHORIZED', 'operator workload identity required');
    }

    let identity: StopOperatorIdentity | null = null;
    try {
      identity = await options.verifyWorkloadIdentity({ token, audience: options.audience });
    } catch {
      identity = null;
    }

    if (!identity) {
      return errorResponse(401, requestId, 'UNAUTHORIZED', 'operator workload identity invalid');
    }
    if (identity.subject === options.provisionerSubject || identity.purpose === 'provisioning') {
      return errorResponse(
        403,
        requestId,
        'PROVISIONER_IDENTITY_FORBIDDEN',
        'the provisioning identity cannot invoke execution-stop commands',
      );
    }
    if (identity.purpose !== 'execution_stop' || identity.subject !== options.expectedStopSubject) {
      return errorResponse(
        403,
        requestId,
        'INSUFFICIENT_SCOPE',
        'a purpose-bound execution_stop workload identity is required',
      );
    }

    const mode = await options.getInstallationMode();
    if (mode !== 'managed_shared') {
      return errorResponse(
        403,
        requestId,
        'INSTALLATION_MODE_FORBIDDEN',
        'managed operator execution-stop commands are available only in managed_shared mode',
      );
    }

    return dispatchExecutionStopAction(
      options.store,
      identity.subject,
      'managed_operator',
      requestId,
      req,
    );
  };
}

export function createInstallationOperatorExecutionStopHandler(
  options: InstallationOperatorExecutionStopOptions,
) {
  return async function handleInstallationExecutionStop(
    req: ExecutionStopHttpRequest,
  ): Promise<ExecutionStopHttpResponse> {
    const requestId = header(req.headers, 'x-request-id')?.trim() || randomUUID();
    const token = bearerToken(header(req.headers, 'authorization'));
    if (!token) {
      return errorResponse(
        401,
        requestId,
        'UNAUTHORIZED',
        'local installation operator credential required',
      );
    }

    let identity: StopOperatorIdentity | null = null;
    try {
      identity = await options.verifyInstallationOperator({ token, audience: options.audience });
    } catch {
      identity = null;
    }

    if (!identity) {
      return errorResponse(
        401,
        requestId,
        'UNAUTHORIZED',
        'local installation operator credential invalid',
      );
    }
    if (identity.purpose !== 'execution_stop') {
      return errorResponse(
        403,
        requestId,
        'INSUFFICIENT_SCOPE',
        'a dedicated local installation-operator execution_stop credential is required',
      );
    }

    const mode = await options.getInstallationMode();
    if (mode === null) {
      return errorResponse(
        503,
        requestId,
        'INSTALLATION_MODE_UNAVAILABLE',
        'installation mode could not be determined',
      );
    }
    if (mode === 'managed_shared' && !options.allowInManagedShared) {
      return errorResponse(
        403,
        requestId,
        'INSTALLATION_MODE_FORBIDDEN',
        'local installation-operator route is disabled in managed_shared mode',
      );
    }

    return dispatchExecutionStopAction(
      options.store,
      identity.subject,
      'installation_operator',
      requestId,
      req,
    );
  };
}
