/**
 * Core egress-gateway forwarder (T202k-S8).
 *
 * Composes accepted Core modules (`handle-resolver`, `agent-run-connector-policy`,
 * `agent-run-limits`, `audit`, and `packages/auth/src/secret-store.ts`) behind
 * injected auth/authz/credential seams, with zero external dependencies and zero
 * `@headways/enterprise-identity` imports.
 *
 * Fails closed at every gate: run bearer auth, handle verification & binding,
 * destination/method/path policy, concurrency/rate limits, connection
 * authorization, credential resolution, `redirect: 'error'`, and bounded
 * timeouts/body size. Resolved credential values are injected solely onto the
 * outbound upstream request and never echoed in responses, errors, or audit.
 */
import net from 'node:net';
import type { ConnectionHandleClaims } from '../../../packages/auth/src/connection-handle.js';
import { getSecret, type SecretStoreClient } from '../../../packages/auth/src/secret-store.js';
import {
  isIdentityOrMetadataHost,
  isPublicDestinationAddress,
  isRedirectOnlyHost,
} from './agent-run-connector-policy.js';
import { sharedEgressLimiter, type EgressLimiter } from './agent-run-limits.js';
import { audit } from './audit.js';
import { resolveConnectionHandle } from './handle-resolver.js';

export const FORWARD_PATH = '/v1/egress/forward';

export type ForwardRequest = {
  connectionId?: string;
  requestingUserId?: string;
  connectionHandle?: string;
  request: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: string;
    bodyBase64?: string;
  };
};

export type ForwardErrorCode =
  | 'USE_DENIED'
  | 'AUTHORIZATION_DENIED'
  | 'NOT_USABLE'
  | 'POLICY_DENIED'
  | 'HANDLE_INVALID'
  | 'HANDLE_EXPIRED'
  | 'RUN_INACTIVE'
  | 'CONNECTION_NOT_IN_RUN_SELECTION'
  | 'BAD_REQUEST'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_TOO_SLOW'
  | 'UPSTREAM_TOO_LARGE'
  | 'UPSTREAM_UNREACHABLE'
  | 'LIMIT_EXCEEDED'
  | 'UNSAFE_DESTINATION'
  | 'REDIRECT_ONLY_ORIGIN';

export type ForwardResult =
  | {
      ok: true;
      status: number;
      body: string;
      headers: Record<string, string>;
      binary?: { mediaType: string | null };
    }
  | {
      ok: false;
      code: ForwardErrorCode;
      reason: string;
      retryable?: boolean;
    };

export type RunAuthClaims = {
  runId: string;
  principalUserId: string;
  orgId?: string;
  assignmentId?: string;
  assignmentGeneration?: number;
  organizationRun?: boolean;
};

export type RunAuthVerification =
  | { ok: true; claims: RunAuthClaims }
  | { ok: false; reason?: string };

export type ConnectionAuthContext = {
  runAuth: RunAuthClaims;
  handleClaims: ConnectionHandleClaims | null;
  connectionId: string;
  requestingUserId: string;
  orgId: string | null;
  method: string;
  url: string;
};

export type ConnectionAuthDecision =
  | boolean
  | { ok: true }
  | {
      ok: false;
      code?:
        | 'USE_DENIED'
        | 'AUTHORIZATION_DENIED'
        | 'NOT_USABLE'
        | 'RUN_INACTIVE'
        | 'CONNECTION_NOT_IN_RUN_SELECTION';
      reason?: string;
    };

export type ResolvedCredential = {
  header?: string;
  scheme?: 'Bearer' | 'Basic' | 'OAuth';
  value: string;
};

export type DestinationLookup = (host: string) => Promise<Array<{ address: string }>>;

export type ForwardPolicy = {
  allowedHosts?: string[];
  allowedMethods?: string[];
  allowedPathPatterns?: string[];
  /** Explicit opt-in for plain HTTP to loopback upstreams in local tests only. */
  allowLoopbackHttpForTests?: boolean;
  /** Optional DNS lookup hook for verifying resolved destination addresses. */
  destinationLookup?: DestinationLookup;
  headersMs?: number;
  bodyHardMs?: number;
  maxBodyBytes?: number;
  env?: NodeJS.ProcessEnv;
};

export type EgressForwarderDeps = {
  verifyRunAuth: (token: string) => Promise<RunAuthVerification> | RunAuthVerification;
  authorizeConnection: (
    ctx: ConnectionAuthContext,
  ) => Promise<ConnectionAuthDecision> | ConnectionAuthDecision;
  resolveCredential: (
    ctx: ConnectionAuthContext,
  ) => Promise<ResolvedCredential | null> | ResolvedCredential | null;
  limiter?: EgressLimiter;
  fetchImpl?: typeof fetch;
  policy?: ForwardPolicy;
};

export type EgressForwarder = {
  forward(body: ForwardRequest, meta?: { authorization?: string }): Promise<ForwardResult>;
};

const DEFAULT_HEADERS_MS = 10_000;
const DEFAULT_BODY_HARD_MS = 120_000;
const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

const FORBIDDEN_HEADERS = new Set([
  'connection',
  'transfer-encoding',
  'te',
  'trailer',
  'keep-alive',
  'upgrade',
  'proxy-authorization',
  'proxy-authenticate',
  'host',
  'content-length',
]);

const TEXT_LIKE_CONTENT_TYPES = [
  /^text\//,
  /^application\/(json|xml|javascript|typescript|x-yaml|yaml|csv|x-www-form-urlencoded|graphql|sql|toml|ndjson|markdown|html)/,
  /\/(json|xml|yaml|csv|html|markdown|toml|ndjson|xhtml|atom|rss)\+?(json|xml)?/,
];

function isTextLikeContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const ct = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  if (TEXT_LIKE_CONTENT_TYPES.some((re) => re.test(ct))) return true;
  return /\+json$/.test(ct) || /\+xml$/.test(ct);
}

function normalizeHost(hostname: string): string {
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

function isLoopbackHost(hostname: string): boolean {
  const h = normalizeHost(hostname);
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function isMetadataHost(hostname: string): boolean {
  const h = normalizeHost(hostname);
  return (
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h === 'instance-data' ||
    h === '169.254.169.254'
  );
}

function isLoopbackAddress(address: string): boolean {
  const normalized = normalizeHost(address);
  if (normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    return isLoopbackAddress(normalized.slice('::ffff:'.length));
  }
  const parts = normalized.split('.').map((p) => Number(p));
  return (
    parts.length === 4 &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    parts[0] === 127
  );
}

/**
 * Whether an allowedHosts entry admits a host. Exact match, or a leading `*.`
 * wildcard matching one subdomain level.
 */
export function hostAllowed(host: string, allowedHosts: string[]): boolean {
  const target = host.trim().toLowerCase();
  return allowedHosts.some((raw) => {
    const allowed = raw.trim().toLowerCase();
    if (!allowed) return false;
    if (allowed.startsWith('*.')) {
      const suffix = allowed.slice(1);
      return (
        target.endsWith(suffix) &&
        !target.slice(0, -suffix.length).includes('.') &&
        target.length > suffix.length
      );
    }
    return allowed === target;
  });
}

function pathMatches(pathname: string, patterns: string[]): boolean {
  if (patterns.length === 0) return false;
  return patterns.some((p) => {
    try {
      return new RegExp(`^(?:${p})$`).test(pathname);
    } catch {
      return false;
    }
  });
}

function extractBearerToken(authorization: string | undefined): string | null {
  if (!authorization || typeof authorization !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match ? match[1] : null;
}

function redactSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.split(secret).join('[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      out = out.split(encoded).join('[REDACTED]');
    }
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateForwardBody(raw: unknown): ForwardRequest | { error: string } {
  if (!isPlainObject(raw)) return { error: 'request body must be a JSON object' };
  const req = raw.request;
  if (!isPlainObject(req)) return { error: 'request field must be an object' };
  if (typeof req.method !== 'string' || !req.method.trim()) {
    return { error: 'request.method must be a non-empty string' };
  }
  if (typeof req.url !== 'string' || !req.url.trim()) {
    return { error: 'request.url must be a non-empty string' };
  }
  if (req.headers !== undefined) {
    if (
      !isPlainObject(req.headers) ||
      !Object.values(req.headers).every((v) => typeof v === 'string')
    ) {
      return { error: 'request.headers must be a string map' };
    }
  }
  if (req.body !== undefined && typeof req.body !== 'string') {
    return { error: 'request.body must be a string' };
  }
  if (req.bodyBase64 !== undefined && typeof req.bodyBase64 !== 'string') {
    return { error: 'request.bodyBase64 must be a string' };
  }
  if (req.body !== undefined && req.bodyBase64 !== undefined) {
    return { error: 'request.body and request.bodyBase64 are mutually exclusive' };
  }
  if (raw.connectionHandle !== undefined && typeof raw.connectionHandle !== 'string') {
    return { error: 'connectionHandle must be a string' };
  }
  if (raw.connectionId !== undefined && typeof raw.connectionId !== 'string') {
    return { error: 'connectionId must be a string' };
  }
  if (raw.requestingUserId !== undefined && typeof raw.requestingUserId !== 'string') {
    return { error: 'requestingUserId must be a string' };
  }
  return {
    ...(raw.connectionHandle !== undefined ? { connectionHandle: raw.connectionHandle } : {}),
    ...(raw.connectionId !== undefined ? { connectionId: raw.connectionId } : {}),
    ...(raw.requestingUserId !== undefined ? { requestingUserId: raw.requestingUserId } : {}),
    request: {
      method: req.method.trim().toUpperCase(),
      url: req.url.trim(),
      ...(req.headers !== undefined ? { headers: req.headers as Record<string, string> } : {}),
      ...(req.body !== undefined ? { body: req.body } : {}),
      ...(req.bodyBase64 !== undefined ? { bodyBase64: req.bodyBase64 } : {}),
    },
  };
}

function buildOutboundHeaders(
  callerHeaders: Record<string, string> | undefined,
  credential: ResolvedCredential,
): Record<string, string> {
  const targetHeader = (credential.header ?? 'authorization').trim().toLowerCase();
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(callerHeaders ?? {})) {
    const lower = key.toLowerCase();
    if (FORBIDDEN_HEADERS.has(lower)) continue;
    if (lower === targetHeader) continue;
    out[lower] = value;
  }
  const scheme = credential.scheme;
  out[targetHeader] = scheme ? `${scheme} ${credential.value}` : credential.value;
  return out;
}

function collectResponseHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === 'set-cookie') return;
    out[lower] = value;
  });
  return out;
}

function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

async function readUpstreamBody(
  resp: Response,
  opts: { bodyHardMs: number; maxBodyBytes: number },
): Promise<
  | { ok: true; body: string; binary?: { mediaType: string | null } }
  | {
      ok: false;
      code: 'UPSTREAM_TOO_SLOW' | 'UPSTREAM_TOO_LARGE' | 'UPSTREAM_UNREACHABLE';
      retryable: boolean;
      reason: string;
    }
> {
  const contentType = resp.headers.get('content-type');
  const binary = !isTextLikeContentType(contentType);
  const reader = resp.body?.getReader?.();
  if (!reader) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ceiling = new Promise<'ceiling'>((resolve) => {
      timer = setTimeout(() => resolve('ceiling'), opts.bodyHardMs);
    });
    try {
      const dataPromise = resp.arrayBuffer();
      const winner = await Promise.race([dataPromise, ceiling]);
      if (winner === 'ceiling') {
        return {
          ok: false,
          code: 'UPSTREAM_TOO_SLOW',
          retryable: false,
          reason: `upstream body exceeded the ${opts.bodyHardMs}ms hard ceiling`,
        };
      }
      if (winner.byteLength > opts.maxBodyBytes) {
        return {
          ok: false,
          code: 'UPSTREAM_TOO_LARGE',
          retryable: false,
          reason: `upstream body exceeded ${opts.maxBodyBytes} bytes`,
        };
      }
      if (binary) {
        return {
          ok: true,
          body: JSON.stringify({
            binary: true,
            encoding: 'base64',
            mediaType: contentType,
            data: Buffer.from(winner).toString('base64'),
          }),
          binary: { mediaType: contentType },
        };
      }
      return { ok: true, body: Buffer.from(winner).toString('utf8') };
    } catch (error) {
      return {
        ok: false,
        code: 'UPSTREAM_UNREACHABLE',
        retryable: true,
        reason: error instanceof Error ? error.message : 'failed reading upstream body',
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const deadline = Date.now() + opts.bodyHardMs;
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          code: 'UPSTREAM_TOO_SLOW',
          retryable: false,
          reason: `upstream body exceeded the ${opts.bodyHardMs}ms hard ceiling`,
        };
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ceiling = new Promise<'ceiling'>((resolve) => {
        timer = setTimeout(() => resolve('ceiling'), remaining);
      });
      const step = await Promise.race([reader.read(), ceiling]).finally(() => {
        if (timer) clearTimeout(timer);
      });
      if (step === 'ceiling') {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          code: 'UPSTREAM_TOO_SLOW',
          retryable: false,
          reason: `upstream body exceeded the ${opts.bodyHardMs}ms hard ceiling`,
        };
      }
      if (step.done) break;
      const chunk = step.value;
      total += chunk.byteLength;
      if (total > opts.maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          code: 'UPSTREAM_TOO_LARGE',
          retryable: false,
          reason: `upstream body exceeded ${opts.maxBodyBytes} bytes`,
        };
      }
      chunks.push(chunk);
    }
  } catch (error) {
    return {
      ok: false,
      code: 'UPSTREAM_UNREACHABLE',
      retryable: true,
      reason: error instanceof Error ? error.message : 'failed reading upstream body',
    };
  }

  const buf = Buffer.concat(chunks, total);
  if (binary) {
    return {
      ok: true,
      body: JSON.stringify({
        binary: true,
        encoding: 'base64',
        mediaType: contentType,
        data: buf.toString('base64'),
      }),
      binary: { mediaType: contentType },
    };
  }
  return { ok: true, body: buf.toString('utf8') };
}

/** Map a `ForwardResult` envelope to its HTTP status code. */
export function forwardStatusCode(result: ForwardResult): number {
  if (result.ok) return 200;
  switch (result.code) {
    case 'BAD_REQUEST':
      return 400;
    case 'AUTHORIZATION_DENIED':
    case 'HANDLE_INVALID':
    case 'HANDLE_EXPIRED':
      return 401;
    case 'USE_DENIED':
    case 'NOT_USABLE':
    case 'POLICY_DENIED':
    case 'RUN_INACTIVE':
    case 'CONNECTION_NOT_IN_RUN_SELECTION':
    case 'UNSAFE_DESTINATION':
    case 'REDIRECT_ONLY_ORIGIN':
      return 403;
    case 'LIMIT_EXCEEDED':
      return 429;
    case 'UPSTREAM_TOO_LARGE':
      return 502;
    case 'UPSTREAM_UNREACHABLE':
      return 502;
    case 'UPSTREAM_TIMEOUT':
    case 'UPSTREAM_TOO_SLOW':
      return 504;
  }
}

/**
 * Adapter composing `getSecret` from `packages/auth/src/secret-store.ts` with a
 * caller-supplied lookup from authorized connection context to `(orgId, secretRef)`.
 */
export function createSecretStoreCredentialResolver(opts: {
  db: SecretStoreClient;
  resolveSecretRef: (
    ctx: ConnectionAuthContext,
  ) => Promise<{
    orgId: string;
    secretRef: string;
    header?: string;
    scheme?: 'Bearer' | 'Basic' | 'OAuth';
  } | null>;
}): (ctx: ConnectionAuthContext) => Promise<ResolvedCredential | null> {
  return async (ctx) => {
    const ref = await opts.resolveSecretRef(ctx);
    if (!ref || !ref.orgId || !ref.secretRef) return null;
    const value = await getSecret(opts.db, ref.orgId, ref.secretRef);
    if (!value) return null;
    return {
      value,
      header: ref.header ?? 'authorization',
      scheme: ref.scheme ?? 'Bearer',
    };
  };
}

export function createEgressForwarder(deps: EgressForwarderDeps): EgressForwarder {
  const limiter = deps.limiter ?? sharedEgressLimiter;
  const doFetch = deps.fetchImpl ?? fetch;
  const policy = deps.policy ?? {};
  const headersMs = policy.headersMs ?? DEFAULT_HEADERS_MS;
  const bodyHardMs = policy.bodyHardMs ?? DEFAULT_BODY_HARD_MS;
  const maxBodyBytes = policy.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const env = policy.env ?? process.env;

  async function deny(
    code: ForwardErrorCode,
    reason: string,
    ctx: {
      orgId?: string | null;
      runId?: string | null;
      assignmentId?: string | null;
      connectionId?: string | null;
      secrets?: string[];
      retryable?: boolean;
    } = {},
  ): Promise<ForwardResult> {
    const safeReason = redactSecrets(reason, ctx.secrets ?? []);
    await audit({
      action: 'egress.forward',
      allowed: false,
      orgId: ctx.orgId,
      runId: ctx.runId,
      assignmentId: ctx.assignmentId,
      connectionId: ctx.connectionId,
      code,
      reason: safeReason,
    });
    const out: ForwardResult = { ok: false, code, reason: safeReason };
    if (ctx.retryable !== undefined) out.retryable = ctx.retryable;
    return out;
  }

  return {
    async forward(rawBody: ForwardRequest, meta?: { authorization?: string }): Promise<ForwardResult> {
      const secrets: string[] = [];

      // 1. Verify run bearer token (fail closed).
      const bearerToken = extractBearerToken(meta?.authorization);
      if (!bearerToken) {
        return deny('AUTHORIZATION_DENIED', 'missing or malformed run bearer token');
      }
      let runAuthResult: RunAuthVerification;
      try {
        runAuthResult = await deps.verifyRunAuth(bearerToken);
      } catch {
        return deny('AUTHORIZATION_DENIED', 'run authentication failed');
      }
      if (!runAuthResult || !runAuthResult.ok) {
        return deny(
          'AUTHORIZATION_DENIED',
          runAuthResult?.reason ?? 'invalid run bearer token',
        );
      }
      const runAuth = runAuthResult.claims;
      if (!runAuth.runId || !runAuth.principalUserId) {
        return deny('AUTHORIZATION_DENIED', 'run auth claims missing runId or principalUserId');
      }

      // 2. Validate request envelope shape.
      const validated = validateForwardBody(rawBody);
      if ('error' in validated) {
        return deny('BAD_REQUEST', validated.error, {
          orgId: runAuth.orgId,
          runId: runAuth.runId,
          assignmentId: runAuth.assignmentId,
        });
      }
      const { method, url: rawUrl, headers: callerHeaders, body, bodyBase64 } = validated.request;
      if (!ALLOWED_METHODS.has(method)) {
        return deny('POLICY_DENIED', `HTTP method ${method} is not allowed`, {
          orgId: runAuth.orgId,
          runId: runAuth.runId,
          assignmentId: runAuth.assignmentId,
        });
      }

      // 3. Resolve & bind connection handle (when present) or validate direct ids.
      let handleClaims: ConnectionHandleClaims | null = null;
      let connectionId: string;
      let requestingUserId: string;
      let orgId: string | null = runAuth.orgId ?? null;

      if (validated.connectionHandle !== undefined) {
        if (!validated.connectionHandle.trim()) {
          return deny('HANDLE_INVALID', 'connectionHandle must be non-empty', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
          });
        }
        let verification;
        try {
          verification = resolveConnectionHandle(validated.connectionHandle);
        } catch {
          return deny('HANDLE_INVALID', 'connection handle verifier unavailable', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
          });
        }
        if (!verification.ok) {
          return deny(
            verification.reason === 'expired' ? 'HANDLE_EXPIRED' : 'HANDLE_INVALID',
            verification.reason === 'expired'
              ? 'connection handle has expired'
              : 'connection handle is invalid',
            { orgId, runId: runAuth.runId, assignmentId: runAuth.assignmentId },
          );
        }
        handleClaims = verification.claims;
        if (handleClaims.runId !== runAuth.runId) {
          return deny('HANDLE_INVALID', 'connection handle does not belong to this run', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
            connectionId: handleClaims.connectionId,
          });
        }
        if (handleClaims.principalUserId !== runAuth.principalUserId) {
          return deny('HANDLE_INVALID', 'connection handle principal does not match run principal', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
            connectionId: handleClaims.connectionId,
          });
        }
        if (runAuth.orgId && handleClaims.orgId && handleClaims.orgId !== runAuth.orgId) {
          return deny('HANDLE_INVALID', 'connection handle organization does not match run', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
            connectionId: handleClaims.connectionId,
          });
        }
        if (
          runAuth.assignmentId &&
          handleClaims.assignmentId &&
          handleClaims.assignmentId !== runAuth.assignmentId
        ) {
          return deny('HANDLE_INVALID', 'connection handle assignment does not match run', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
            connectionId: handleClaims.connectionId,
          });
        }
        if (
          validated.connectionId !== undefined &&
          validated.connectionId !== handleClaims.connectionId
        ) {
          return deny('HANDLE_INVALID', 'connectionId does not match connection handle', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
            connectionId: handleClaims.connectionId,
          });
        }
        if (
          validated.requestingUserId !== undefined &&
          validated.requestingUserId !== handleClaims.principalUserId
        ) {
          return deny('HANDLE_INVALID', 'requestingUserId does not match connection handle', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
            connectionId: handleClaims.connectionId,
          });
        }
        connectionId = handleClaims.connectionId;
        requestingUserId = handleClaims.principalUserId;
        orgId = handleClaims.orgId ?? runAuth.orgId ?? null;
      } else {
        if (!validated.connectionId || !validated.connectionId.trim()) {
          return deny('BAD_REQUEST', 'connectionHandle or connectionId is required', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
          });
        }
        if (
          validated.requestingUserId !== undefined &&
          validated.requestingUserId !== runAuth.principalUserId
        ) {
          return deny('AUTHORIZATION_DENIED', 'requestingUserId does not match run principal', {
            orgId,
            runId: runAuth.runId,
            assignmentId: runAuth.assignmentId,
            connectionId: validated.connectionId,
          });
        }
        connectionId = validated.connectionId;
        requestingUserId = runAuth.principalUserId;
      }

      const auditBase = {
        orgId,
        runId: runAuth.runId,
        assignmentId: handleClaims?.assignmentId ?? runAuth.assignmentId ?? null,
        connectionId,
      };

      // 4. Parse URL and enforce connector destination/method/path policy.
      let target: URL;
      try {
        target = new URL(rawUrl);
      } catch {
        return deny('BAD_REQUEST', 'request.url is not a valid URL', auditBase);
      }
      if (target.username || target.password) {
        return deny('UNSAFE_DESTINATION', 'URL credentials are not allowed', auditBase);
      }
      const hostname = normalizeHost(target.hostname);
      const loopbackAllowed =
        policy.allowLoopbackHttpForTests === true && isLoopbackHost(hostname);

      if (target.protocol !== 'https:' && !(target.protocol === 'http:' && loopbackAllowed)) {
        return deny(
          'UNSAFE_DESTINATION',
          `protocol ${target.protocol} is not allowed`,
          auditBase,
        );
      }
      if (isRedirectOnlyHost(hostname, env)) {
        return deny(
          'REDIRECT_ONLY_ORIGIN',
          `host ${hostname} may only be used as a redirect target`,
          auditBase,
        );
      }
      if (isMetadataHost(hostname) || (isIdentityOrMetadataHost(hostname) && !loopbackAllowed)) {
        return deny('UNSAFE_DESTINATION', `destination host ${hostname} is not allowed`, auditBase);
      }
      if (net.isIP(hostname) !== 0) {
        if (!isPublicDestinationAddress(hostname) && !(loopbackAllowed && isLoopbackAddress(hostname))) {
          return deny(
            'UNSAFE_DESTINATION',
            `destination address ${hostname} is not public`,
            auditBase,
          );
        }
      } else if (policy.destinationLookup) {
        let addresses: string[];
        try {
          addresses = (await policy.destinationLookup(hostname)).map((r) => r.address);
        } catch {
          return deny(
            'UNSAFE_DESTINATION',
            `failed to resolve destination host ${hostname}`,
            auditBase,
          );
        }
        if (addresses.length === 0) {
          return deny(
            'UNSAFE_DESTINATION',
            `destination host ${hostname} did not resolve to any address`,
            auditBase,
          );
        }
        for (const addr of addresses) {
          if (!isPublicDestinationAddress(addr) && !(loopbackAllowed && isLoopbackAddress(addr))) {
            return deny(
              'UNSAFE_DESTINATION',
              `destination host ${hostname} resolved to a non-public address`,
              auditBase,
            );
          }
        }
      }

      if (policy.allowedHosts && !hostAllowed(target.host, policy.allowedHosts)) {
        return deny('POLICY_DENIED', `host ${target.host} is not allowed by policy`, auditBase);
      }
      if (
        policy.allowedMethods &&
        !policy.allowedMethods.map((m) => m.toUpperCase()).includes(method)
      ) {
        return deny('POLICY_DENIED', `method ${method} is not allowed by policy`, auditBase);
      }
      if (policy.allowedPathPatterns && !pathMatches(target.pathname, policy.allowedPathPatterns)) {
        return deny(
          'POLICY_DENIED',
          `path ${target.pathname} is not allowed by policy`,
          auditBase,
        );
      }

      // 5. Enforce concurrency and rate limits.
      const grant = limiter.acquire({
        assignmentKey: auditBase.assignmentId ?? runAuth.runId,
        tenantKey: orgId ?? runAuth.principalUserId,
      });
      if (!grant.ok) {
        return deny('LIMIT_EXCEEDED', grant.reason, { ...auditBase, retryable: true });
      }

      try {
        const authCtx: ConnectionAuthContext = {
          runAuth,
          handleClaims,
          connectionId,
          requestingUserId,
          orgId,
          method,
          url: target.toString(),
        };

        // 6. Authorize connection use (fail closed; never resolve credential on denial).
        let authz: ConnectionAuthDecision;
        try {
          authz = await deps.authorizeConnection(authCtx);
        } catch {
          return deny('AUTHORIZATION_DENIED', 'connection authorization check failed', auditBase);
        }
        if (authz === false) {
          return deny('USE_DENIED', 'caller is not authorized to use this connection', auditBase);
        }
        if (typeof authz === 'object' && authz !== null && !authz.ok) {
          return deny(
            authz.code ?? 'USE_DENIED',
            authz.reason ?? 'caller is not authorized to use this connection',
            auditBase,
          );
        }

        // 7. Resolve credential (kept strictly in memory for the outbound call).
        let credential: ResolvedCredential | null;
        try {
          credential = await deps.resolveCredential(authCtx);
        } catch {
          return deny('NOT_USABLE', 'credential resolution failed', auditBase);
        }
        if (!credential || typeof credential.value !== 'string' || !credential.value) {
          return deny('NOT_USABLE', 'connection credential is unavailable', auditBase);
        }
        secrets.push(credential.value);

        // 8. Build outbound request with injected credential and redirect: 'error'.
        const outboundHeaders = buildOutboundHeaders(callerHeaders, credential);
        const controller = new AbortController();
        let headersTimedOut = false;
        const headersTimer = setTimeout(() => {
          headersTimedOut = true;
          controller.abort();
        }, headersMs);

        let outboundBody: string | ArrayBuffer | undefined;
        if (bodyBase64 !== undefined) {
          const buf = Buffer.from(bodyBase64, 'base64');
          outboundBody = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        } else if (body !== undefined) {
          outboundBody = body;
        }

        let resp: Response;
        try {
          resp = await doFetch(target.toString(), {
            method,
            headers: outboundHeaders,
            ...(outboundBody !== undefined && method !== 'GET' && method !== 'HEAD'
              ? { body: outboundBody }
              : {}),
            redirect: 'error',
            signal: controller.signal,
          });
        } catch (error) {
          if (headersTimedOut) {
            return deny(
              'UPSTREAM_TIMEOUT',
              `upstream did not respond with headers within ${headersMs}ms`,
              { ...auditBase, secrets, retryable: true },
            );
          }
          const msg = error instanceof Error ? error.message : 'upstream fetch failed';
          return deny('UPSTREAM_UNREACHABLE', msg, {
            ...auditBase,
            secrets,
            retryable: false,
          });
        } finally {
          clearTimeout(headersTimer);
        }

        // Defense in depth for custom fetchImpls that return a 3xx instead of throwing.
        if (isRedirectStatus(resp.status)) {
          await resp.body?.cancel?.().catch(() => undefined);
          return deny('UNSAFE_DESTINATION', 'upstream redirect rejected', {
            ...auditBase,
            secrets,
            retryable: false,
          });
        }

        const bodyResult = await readUpstreamBody(resp, { bodyHardMs, maxBodyBytes });
        if (!bodyResult.ok) {
          return deny(bodyResult.code, bodyResult.reason, {
            ...auditBase,
            secrets,
            retryable: bodyResult.retryable,
          });
        }

        await audit({
          action: 'egress.forward',
          allowed: true,
          orgId: auditBase.orgId,
          runId: auditBase.runId,
          assignmentId: auditBase.assignmentId,
          connectionId: auditBase.connectionId,
        });

        const result: ForwardResult = {
          ok: true,
          status: resp.status,
          body: bodyResult.body,
          headers: collectResponseHeaders(resp.headers),
          ...(bodyResult.binary ? { binary: bodyResult.binary } : {}),
        };
        return result;
      } finally {
        grant.release();
      }
    },
  };
}
