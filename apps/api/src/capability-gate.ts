/**
 * Optional out-of-process capability-check seam ("Option B").
 *
 * OSS deployments leave the gate unconfigured: every authorized local
 * organization admin passes immediately with zero network calls and no hosted
 * dependency. A composition layer may instead point the gate at a separately
 * deployed service through this narrow, version-free HTTP contract:
 *
 *   POST <endpointUrl> { "orgId": "...", "capability": "webhooks.admin" }
 *   -> 2xx { "allow": true }
 *   -> 2xx { "allow": false, "code": "ADAPTER_CODE", "message": "..." }
 *
 * Any other outcome (timeout, network error, non-2xx, malformed JSON) fails
 * closed as CAPABILITY_GATE_UNAVAILABLE and affects only the guarded route.
 * Core contains no commercial entitlement logic.
 */
import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';

export const CAPABILITY_GATE_UNAVAILABLE = 'CAPABILITY_GATE_UNAVAILABLE' as const;
export const CAPABILITY_GATE_UNAVAILABLE_MESSAGE = 'capability gate unavailable';
export const CAPABILITY_GATE_DEFAULT_TIMEOUT_MS = 3_000;
export const CAPABILITY_GATE_MAX_TIMEOUT_MS = 10_000;
export const CAPABILITY_GATE_DENIED_FALLBACK_CODE = 'CAPABILITY_DENIED';
export const CAPABILITY_GATE_DENIED_FALLBACK_MESSAGE = 'capability denied';

export class CapabilityGateConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CapabilityGateConfigurationError';
  }
}

export type CapabilityGateConfig =
  | { enabled: false }
  | {
      enabled: true;
      endpointUrl: string;
      bearerToken?: string;
      timeoutMs?: number;
      fetchImpl?: typeof fetch;
    };

export type CapabilityCheckInput = {
  orgId: string;
  capability: string;
};

export type CapabilityGateDecision =
  | { status: 'allowed' }
  | { status: 'denied'; code: string; message: string }
  | { status: 'unavailable' };

export type CapabilityGate = {
  check(input: CapabilityCheckInput): Promise<CapabilityGateDecision>;
};

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost') return true;
  const version = isIP(host);
  if (version === 4) return host.split('.')[0] === '127';
  if (version === 6) return host === '::1' || host === '0:0:0:0:0:0:0:1';
  return false;
}

/** HTTPS is required for non-loopback gate endpoints; loopback HTTP is allowed for local tests. */
export function validateCapabilityGateEndpointUrl(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new CapabilityGateConfigurationError('capability gate endpoint must be an absolute URL');
  }
  if (parsed.username || parsed.password) {
    throw new CapabilityGateConfigurationError(
      'capability gate endpoint must not contain credentials',
    );
  }
  if (parsed.protocol === 'https:') return parsed;
  if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) return parsed;
  throw new CapabilityGateConfigurationError(
    'capability gate endpoint must use https unless it targets loopback',
  );
}

function validatedTimeoutMs(raw: number | undefined): number {
  const timeoutMs = raw ?? CAPABILITY_GATE_DEFAULT_TIMEOUT_MS;
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > CAPABILITY_GATE_MAX_TIMEOUT_MS
  ) {
    throw new CapabilityGateConfigurationError(
      `capability gate timeoutMs must be an integer between 1 and ${CAPABILITY_GATE_MAX_TIMEOUT_MS}`,
    );
  }
  return timeoutMs;
}

export function createCapabilityGate(config?: CapabilityGateConfig): CapabilityGate {
  if (config?.enabled !== true) {
    return {
      async check() {
        return { status: 'allowed' };
      },
    };
  }

  const endpointUrl = validateCapabilityGateEndpointUrl(config.endpointUrl);
  const timeoutMs = validatedTimeoutMs(config.timeoutMs);
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new CapabilityGateConfigurationError('capability gate requires a fetch implementation');
  }
  const bearerToken = config.bearerToken?.trim();
  const target = endpointUrl.toString();

  return {
    async check(input) {
      const headers: Record<string, string> = {
        accept: 'application/json',
        'content-type': 'application/json',
      };
      if (bearerToken) headers.authorization = `Bearer ${bearerToken}`;

      let response: Response;
      try {
        response = await fetchImpl(target, {
          method: 'POST',
          headers,
          body: JSON.stringify({ orgId: input.orgId, capability: input.capability }),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return { status: 'unavailable' };
      }

      if (!response.ok) return { status: 'unavailable' };

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        return { status: 'unavailable' };
      }
      if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
        return { status: 'unavailable' };
      }
      const record = payload as Record<string, unknown>;
      if (typeof record.allow !== 'boolean') return { status: 'unavailable' };
      if (record.allow) return { status: 'allowed' };

      const code =
        typeof record.code === 'string' && record.code.trim().length > 0
          ? record.code.trim()
          : CAPABILITY_GATE_DENIED_FALLBACK_CODE;
      const message =
        typeof record.message === 'string' && record.message.trim().length > 0
          ? record.message.trim()
          : CAPABILITY_GATE_DENIED_FALLBACK_MESSAGE;
      return { status: 'denied', code, message };
    },
  };
}

export type CapabilityGateMiddlewareOptions = {
  gate: CapabilityGate;
  capability: string;
  resolveOrgId: (c: Context) => string | undefined;
};

/**
 * Mounts the fail-closed HTTP mapping on one route group only. Denial uses the
 * adapter's typed code; an unavailable gate returns 503 for this group while
 * sibling routes such as `/health` stay untouched.
 */
export function createCapabilityGateMiddleware(
  options: CapabilityGateMiddlewareOptions,
): MiddlewareHandler {
  return async (c, next) => {
    const orgId = options.resolveOrgId(c);
    if (!orgId) {
      return c.json(
        {
          error: {
            code: 'ACTIVE_ORGANIZATION_REQUIRED',
            message: 'an active organization is required',
          },
        },
        403,
      );
    }
    const decision = await options.gate.check({ orgId, capability: options.capability });
    if (decision.status === 'denied') {
      return c.json({ error: { code: decision.code, message: decision.message } }, 403);
    }
    if (decision.status === 'unavailable') {
      return c.json(
        {
          error: {
            code: CAPABILITY_GATE_UNAVAILABLE,
            message: CAPABILITY_GATE_UNAVAILABLE_MESSAGE,
          },
        },
        503,
      );
    }
    await next();
  };
}
