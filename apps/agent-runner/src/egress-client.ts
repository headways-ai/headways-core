/**
 * HTTP egress client for the open runner (T202k-S5).
 *
 * Extracted from the pinned runner `apps/agent-runner/src/egress-client.ts`
 * (`makeHttpEgressClient`). The runtime's only way to reach a connector source
 * is `POST ${baseUrl}/v1/egress/forward`: the egress gateway authorizes the run
 * principal against the connection, resolves the credential and forwards the
 * request. The runtime sends a per-run `connectionHandle` (preferred) or, where
 * no handle is available, a `connectionId` — never a raw credential — and
 * authenticates with the run JWT.
 *
 * Adaptations over the pinned client:
 * - Destination rules: HTTPS is required for non-loopback gateway URLs; plain
 *   HTTP is allowed only on loopback (`localhost`, `127.0.0.1`, `::1`) for
 *   local tests. URL credentials, query strings and fragments are rejected.
 *   The pinned plaintext in-cluster default (`http://egress-gateway:8090`) is
 *   therefore replaced by the HTTPS default
 *   {@link DEFAULT_EGRESS_GATEWAY_URL}; set `EGRESS_GATEWAY_URL` explicitly for
 *   a loopback gateway.
 * - `redirect: 'error'` so a gateway redirect is never followed.
 * - Explicit timeout results (`GATEWAY_TIMEOUT`) and malformed-envelope
 *   rejection (`GATEWAY_MALFORMED`) instead of treating any JSON object with an
 *   `ok` key as a valid result.
 * - Only the documented forward fields are serialized, so an accidentally
 *   attached credential-looking property is never sent over the wire.
 */

/** An outbound HTTP request the egress gateway forwards (credential injected there). */
export type ProviderRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  /** Binary request body, base64-encoded — survives the JSON hop to the gateway. */
  bodyBase64?: string;
};

export type EgressForwardResult =
  | {
      ok: true;
      status: number;
      body: string;
      headers?: Record<string, string>;
      /** Set when the body is the gateway's base64 binary envelope. */
      binary?: { mediaType: string | null };
    }
  | { ok: false; code: string; reason: string; retryable?: boolean };

/** The gateway seam — the runtime references a connection only indirectly. */
export type EgressForwardArgs = {
  connectionId?: string;
  connectionHandle?: string;
  requestingUserId: string;
  request: ProviderRequest;
};

export interface EgressClient {
  forward(args: EgressForwardArgs): Promise<EgressForwardResult>;
}

/** HTTPS default for the in-cluster egress gateway (plain HTTP is loopback-only). */
export const DEFAULT_EGRESS_GATEWAY_URL = 'https://egress-gateway:8090';

export const DEFAULT_EGRESS_UPSTREAM_BODY_HARD_MS = 120_000;
export const DEFAULT_EGRESS_UPSTREAM_HEADERS_MS = 10_000;
export const DEFAULT_EGRESS_GATEWAY_TIMEOUT_MARGIN_MS = 5_000;

type FetchLike = typeof fetch;

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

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

function normalizeTimeoutMs(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error('egress gateway timeoutMs must be a positive finite number');
  }
  return value;
}

function numEnv(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const n = Number(env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Defense in depth: the gateway runs its own two-phase deadline on the upstream
 * call, so this outer bound must sit *above* the gateway's body hard ceiling —
 * otherwise it would kill a legitimately large download before the gateway can.
 * Derive it from the SAME env the gateway reads (`EGRESS_UPSTREAM_BODY_HARD_MS`)
 * so the two move together: raising the gateway ceiling cannot silently leave
 * this bound below it. It only catches a wholly hung gateway; the run-level
 * hard timeout is the real backstop.
 */
export function deriveGatewayTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number {
  return (
    numEnv(env, 'EGRESS_UPSTREAM_BODY_HARD_MS', DEFAULT_EGRESS_UPSTREAM_BODY_HARD_MS) +
    numEnv(env, 'EGRESS_UPSTREAM_HEADERS_MS', DEFAULT_EGRESS_UPSTREAM_HEADERS_MS) +
    numEnv(env, 'EGRESS_GATEWAY_TIMEOUT_MARGIN_MS', DEFAULT_EGRESS_GATEWAY_TIMEOUT_MARGIN_MS)
  );
}

type AbortHandle = {
  signal: AbortSignal;
  timedOut: () => boolean;
  dispose: () => void;
};

function combineAbort(timeoutMs: number): AbortHandle {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`egress gateway timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => clearTimeout(timer),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isPlainObject(value) && Object.values(value).every((entry) => typeof entry === 'string');
}

function isBinaryMarker(value: unknown): value is { mediaType: string | null } {
  return (
    isPlainObject(value) &&
    (value.mediaType === null || typeof value.mediaType === 'string') &&
    Object.keys(value).every((key) => key === 'mediaType')
  );
}

function reasonFromError(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause instanceof Error && cause.message && !error.message.includes(cause.message)) {
      return `${error.message}: ${cause.message}`;
    }
    return error.message;
  }
  return String(error);
}

/**
 * Serialize only the documented forward fields. Any extra property on the
 * caller's object (for example a mistakenly attached `credential` or `token`)
 * is dropped and never reaches the gateway.
 */
function buildForwardBody(args: EgressForwardArgs): Record<string, unknown> {
  const body: Record<string, unknown> = { request: args.request };
  if (args.connectionHandle !== undefined) body.connectionHandle = args.connectionHandle;
  if (args.connectionId !== undefined) body.connectionId = args.connectionId;
  if (args.requestingUserId !== undefined) body.requestingUserId = args.requestingUserId;
  return body;
}

function normalizeEnvelope(
  value: Record<string, unknown>,
  fallbackStatus: number,
): EgressForwardResult | null {
  if (value.ok === true) {
    if (typeof value.body !== 'string') return null;
    const status =
      typeof value.status === 'number' && Number.isFinite(value.status)
        ? value.status
        : fallbackStatus;
    const out: EgressForwardResult = { ok: true, status, body: value.body };
    if (value.headers !== undefined) {
      if (!isStringRecord(value.headers)) return null;
      out.headers = value.headers;
    }
    if (value.binary !== undefined) {
      if (!isBinaryMarker(value.binary)) return null;
      out.binary = { mediaType: value.binary.mediaType };
    }
    return out;
  }
  if (value.ok === false) {
    if (typeof value.code !== 'string' || value.code.length === 0) return null;
    if (typeof value.reason !== 'string') return null;
    const out: EgressForwardResult = { ok: false, code: value.code, reason: value.reason };
    if (value.retryable !== undefined) {
      if (typeof value.retryable !== 'boolean') return null;
      out.retryable = value.retryable;
    }
    return out;
  }
  return null;
}

function interpretForwardResponse(
  responseOk: boolean,
  status: number,
  text: string,
): EgressForwardResult {
  let parsed: unknown;
  let parsedJson = false;
  try {
    parsed = JSON.parse(text);
    parsedJson = true;
  } catch {
    // Not JSON — fall through to the status/raw-body handling below.
  }

  if (parsedJson && isPlainObject(parsed) && 'ok' in parsed) {
    // A success envelope is only trusted on a success HTTP status; a 5xx that
    // claims `ok: true` is still a gateway failure.
    if (parsed.ok === true && !responseOk) {
      return { ok: false, code: `HTTP_${status}`, reason: text.slice(0, 500) };
    }
    const envelope = normalizeEnvelope(parsed, status);
    if (envelope) return envelope;
    return {
      ok: false,
      code: 'GATEWAY_MALFORMED',
      reason: 'egress gateway returned a malformed result envelope',
    };
  }

  if (!responseOk) {
    // The gateway returns a typed `{ ok, code, reason, retryable }` envelope on
    // failures too (504/502/422), so we parse it before falling back to status —
    // otherwise a timeout would reach the agent as an opaque HTTP_504 it cannot
    // tell apart from a policy denial, with no retryability signal.
    return { ok: false, code: `HTTP_${status}`, reason: text.slice(0, 500) };
  }
  return { ok: true, status, body: text };
}

export function makeHttpEgressClient(opts: {
  runJwt: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  /** Optional override for the derived gateway timeout (tests/ops). */
  timeoutMs?: number;
}): EgressClient {
  const base = normalizeBaseUrl(
    opts.baseUrl ?? process.env.EGRESS_GATEWAY_URL ?? DEFAULT_EGRESS_GATEWAY_URL,
    'egress gateway URL',
  );
  const timeoutMs = normalizeTimeoutMs(opts.timeoutMs ?? deriveGatewayTimeoutMs());
  const doFetch = opts.fetchImpl ?? fetch;

  return {
    async forward(args) {
      const abort = combineAbort(timeoutMs);
      try {
        let response: Response;
        let text: string;
        try {
          response = await doFetch(`${base}/v1/egress/forward`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${opts.runJwt}`,
            },
            body: JSON.stringify(buildForwardBody(args)),
            redirect: 'error',
            signal: abort.signal,
          });
          text = await response.text();
        } catch (error) {
          if (abort.timedOut()) {
            return {
              ok: false,
              code: 'GATEWAY_TIMEOUT',
              reason: `egress gateway timed out after ${timeoutMs}ms`,
              retryable: true,
            };
          }
          return { ok: false, code: 'GATEWAY_UNREACHABLE', reason: reasonFromError(error) };
        }
        return interpretForwardResponse(response.ok, response.status, text);
      } finally {
        abort.dispose();
      }
    },
  };
}
