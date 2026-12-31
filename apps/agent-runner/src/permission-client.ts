/**
 * HTTP permission client for the open runner (T202k-S5).
 *
 * Extracted from the pinned runner `apps/agent-runner/src/permission.ts`
 * (`PermissionResponse`, `PermissionCheckArgs`, `PermissionClient` and
 * `createHttpPermissionClient`) and adapted to the Core open-runner contract.
 * For every tool call the runner round-trips to
 * `POST ${baseUrl}/v1/workspace/runs/:id/permission-check` with the run JWT and
 * relays the API-side verdict; authorization stays API-side (SpiceDB via
 * `packages/agent-permission`).
 *
 * Adaptations over the pinned client:
 * - Fail closed: transport faults, timeouts, redirects, non-2xx responses,
 *   malformed JSON and unexpected verdicts all resolve to
 *   `{ behavior: 'deny', message }`. This client never fails open and never
 *   returns an unvalidated `allow`.
 * - Bounded timeout (`timeoutMs`, default {@link DEFAULT_PERMISSION_TIMEOUT_MS})
 *   combined with the caller's optional `AbortSignal`.
 * - `redirect: 'error'` so a permission gate redirect can never become an
 *   unauthenticated or alternate-destination check.
 * - Destination rules: HTTPS is required for non-loopback URLs; plain HTTP is
 *   allowed only on loopback (`localhost`, `127.0.0.1`, `::1`) for local
 *   tests. URL credentials, query strings and fragments are rejected.
 *
 * The exported types intentionally mirror `open-runner-tool-turn.ts`'s
 * `PermissionClient` / `PermissionResponse` / `PermissionCheckArgs` so a client
 * built here is assignable to `makeCanUseTool` / `runToolTurn` without that
 * file importing this module.
 */

export type PermissionResponse = {
  /**
   * `ask` parks the open-runner tool loop on the approval channel. The runner
   * emits `awaiting_input` and resolves the decision from `/user-input`.
   */
  behavior: 'allow' | 'deny' | 'ask';
  updatedInput?: Record<string, unknown> | null;
  message?: string | null;
  /** Optional action-card hint surfaced with the `awaiting_input` frame. */
  actionCardKind?: string | null;
};

export type PermissionCheckArgs = {
  toolName: string;
  input: unknown;
  toolCallSeq: number;
};

export type PermissionClient = {
  check(
    runId: string,
    args: PermissionCheckArgs,
    signal?: AbortSignal,
  ): Promise<PermissionResponse>;
};

/**
 * The open runner's permission-check callback shape (see
 * `open-runner-tool-turn.ts`). A run-bound adapter returned by
 * {@link asRunnerPermissionChecker} is directly assignable to this type.
 */
export type RunnerPermissionChecker = PermissionClient;

export const DEFAULT_PERMISSION_TIMEOUT_MS = 10_000;

type FetchLike = typeof fetch;

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

/**
 * Validate and normalize a base URL. Plain HTTP is accepted only on loopback;
 * anything else must be HTTPS. Returns `origin + pathname` without trailing
 * slashes so endpoint appending is deterministic.
 */
function normalizeBaseUrl(rawBaseUrl: string, label: string): string {
  let url: URL;
  try {
    url = new URL(rawBaseUrl);
  } catch {
    throw new Error(`${label} is not a URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${label} must be http(s)`);
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    throw new Error(`${label} must use https outside loopback`);
  }
  if (url.username || url.password) {
    throw new Error(`${label} must not carry URL credentials`);
  }
  if (url.search || url.hash || rawBaseUrl.includes('?') || rawBaseUrl.includes('#')) {
    throw new Error(`${label} must not carry query or fragment`);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function normalizeTimeoutMs(value: number | undefined): number {
  if (value === undefined) return DEFAULT_PERMISSION_TIMEOUT_MS;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error('permission client timeoutMs must be a positive finite number');
  }
  return value;
}

type AbortHandle = {
  signal: AbortSignal;
  timedOut: () => boolean;
  dispose: () => void;
};

/** Combine a hard timeout with an optional caller signal. */
function combineAbort(timeoutMs: number, callerSignal?: AbortSignal): AbortHandle {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`permission-check timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  let onCallerAbort: (() => void) | undefined;
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      onCallerAbort = () => controller.abort(callerSignal.reason);
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      if (onCallerAbort && callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deny(message: string): PermissionResponse {
  return { behavior: 'deny', message };
}

/**
 * Validate a raw response payload and return a canonical `PermissionResponse`.
 * Unknown extra fields are ignored; any missing or ill-typed required field
 * fails closed to `deny`.
 */
function parsePermissionResponse(payload: unknown): PermissionResponse {
  if (!isPlainObject(payload)) {
    return deny('permission gate returned an invalid verdict');
  }
  const rawBehavior = payload.behavior;
  if (rawBehavior !== 'allow' && rawBehavior !== 'deny' && rawBehavior !== 'ask') {
    return deny('permission gate returned an invalid verdict');
  }
  const behavior: PermissionResponse['behavior'] = rawBehavior;

  let updatedInput: Record<string, unknown> | null | undefined;
  if (payload.updatedInput !== undefined) {
    if (payload.updatedInput !== null && !isPlainObject(payload.updatedInput)) {
      return deny('permission gate returned an invalid updatedInput');
    }
    updatedInput = payload.updatedInput as Record<string, unknown> | null;
  }

  let message: string | null | undefined;
  if (payload.message !== undefined) {
    if (payload.message !== null && typeof payload.message !== 'string') {
      return deny('permission gate returned an invalid message');
    }
    message = payload.message;
  }

  let actionCardKind: string | null | undefined;
  if (payload.actionCardKind !== undefined) {
    if (payload.actionCardKind !== null && typeof payload.actionCardKind !== 'string') {
      return deny('permission gate returned an invalid actionCardKind');
    }
    actionCardKind = payload.actionCardKind;
  }

  const out: PermissionResponse = { behavior };
  if (updatedInput !== undefined) out.updatedInput = updatedInput;
  if (message !== undefined) out.message = message;
  if (actionCardKind !== undefined) out.actionCardKind = actionCardKind;
  return out;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message && !error.message.includes(cause.message)) {
      return `${error.message}: ${cause.message}`;
    }
    return error.message;
  }
  return String(error);
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Best-effort cleanup: the HTTP status is the failure.
  }
}

export function createHttpPermissionClient(opts: {
  baseUrl: string;
  runJwt: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}): PermissionClient {
  const base = normalizeBaseUrl(opts.baseUrl, 'API endpoint');
  const timeoutMs = normalizeTimeoutMs(opts.timeoutMs);
  const doFetch = opts.fetchImpl ?? fetch;

  return {
    async check(runId, args, signal) {
      if (typeof runId !== 'string' || runId.length === 0) {
        return deny('permission gate has no run to check');
      }
      const abort = combineAbort(timeoutMs, signal);
      try {
        let response: Response;
        try {
          response = await doFetch(
            `${base}/v1/workspace/runs/${encodeURIComponent(runId)}/permission-check`,
            {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${opts.runJwt}`,
              },
              body: JSON.stringify(args),
              signal: abort.signal,
              redirect: 'error',
            },
          );
        } catch (error) {
          if (abort.timedOut()) {
            return deny(`permission gate timed out after ${timeoutMs}ms`);
          }
          if (signal?.aborted) {
            return deny('permission gate request was aborted');
          }
          return deny(`permission gate unreachable: ${errorMessage(error)}`);
        }

        if (!response.ok) {
          await cancelBody(response);
          return deny(`permission-check failed: HTTP ${response.status}`);
        }

        let payload: unknown;
        try {
          payload = await response.json();
        } catch (error) {
          if (abort.timedOut()) {
            return deny(`permission gate timed out after ${timeoutMs}ms`);
          }
          if (signal?.aborted) {
            return deny('permission gate request was aborted');
          }
          return deny('permission gate returned malformed JSON');
        }
        return parsePermissionResponse(payload);
      } finally {
        abort.dispose();
      }
    },
  };
}

/**
 * Bind a permission client to one run for the open runner's permission gate.
 *
 * The returned checker is assignable to `open-runner-tool-turn.ts`'s
 * `PermissionClient` (and therefore to `makeCanUseTool` / `runToolTurn`). The
 * run ID is fixed at construction: a check naming any other run fails closed
 * without touching the network, so a bound checker cannot be redirected to
 * another run.
 */
export function asRunnerPermissionChecker(
  client: PermissionClient,
  runId: string,
): RunnerPermissionChecker {
  if (typeof runId !== 'string' || runId.length === 0) {
    throw new Error('runner permission checker requires a run id');
  }
  return {
    check(requestedRunId, args, signal) {
      if (requestedRunId !== runId) {
        return Promise.resolve(deny('permission gate refused a check for a different run'));
      }
      return client.check(runId, args, signal);
    },
  };
}
