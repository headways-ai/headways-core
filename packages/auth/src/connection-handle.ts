/**
 * Opaque per-run `connection_handle` (007 / Phase 6 / T080). The agent runtime
 * references a connection only by this handle — never a credential and never a
 * raw `connectionId` it could forge. The handle binds (runId, connectionId,
 * principal) under an HMAC with a 1-hour TTL; the egress gateway verifies it,
 * rejects it once its run reaches a terminal state, then still runs the SpiceDB
 * `use`-check before resolving the credential (defence in depth — the handle is
 * an authenticated hint, not the authz).
 *
 * HMAC-SHA256 over a base64url payload, mirroring `oauth-state.ts`.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const CONNECTION_HANDLE_VERSION = 3;

export type ConnectionHandleClaims = {
  runId: string;
  connectionId: string;
  principalUserId: string;
  /** Claim schema version; a present-but-unsupported version is rejected. */
  v?: number;
  /** Audience — a handle is only valid for the egress connector surface. */
  aud?: 'connector_handle';
  /** Organization + immutable actor membership generation at mint time. */
  orgId?: string;
  /** Current run assignment identity/generation the handle was minted for. */
  assignmentId?: string;
  assignmentGeneration?: number;
  /** Minted only for an admitted Organization run: the credential is the org's,
   *  so a per-person `use` grant does not apply. */
  organizationRun?: boolean;
  actorMembershipGeneration?: string;
  actorPolicyGeneration?: string;
};

type Payload = ConnectionHandleClaims & { exp: number };

export type ConnectionHandleVerification =
  | { ok: true; claims: ConnectionHandleClaims }
  | { ok: false; reason: 'invalid' | 'expired' };

// No re-mint path yet; 1h matches the run token, and liveness + per-call checks revoke.
const DEFAULT_TTL_SEC = 60 * 60;

export function mintConnectionHandle(
  claims: ConnectionHandleClaims,
  opts: { secret: string; ttlSec?: number; now?: number },
): string {
  const now = opts.now ?? Date.now();
  const payload: Payload = {
    v: CONNECTION_HANDLE_VERSION,
    aud: 'connector_handle',
    ...claims,
    exp: now + (opts.ttlSec ?? DEFAULT_TTL_SEC) * 1000,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', opts.secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/**
 * Verify signature + claims; distinguishes an expired handle from a malformed
 * or forged one so the caller can choose between retry/re-mint and rejection.
 * Never throws.
 */
export function verifyConnectionHandleDetailed(
  token: string,
  opts: { secret: string; now?: number },
): ConnectionHandleVerification {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return { ok: false, reason: 'invalid' };
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac('sha256', opts.secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'invalid' };

  let payload: Payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (!payload || typeof payload !== 'object') {
    return { ok: false, reason: 'invalid' };
  }
  if (!payload.runId || !payload.connectionId || !payload.principalUserId) {
    return { ok: false, reason: 'invalid' };
  }
  // Handles are versioned credentials: legacy/unversioned shapes are rejected.
  if (payload.v !== CONNECTION_HANDLE_VERSION) {
    return { ok: false, reason: 'invalid' };
  }
  if (payload.aud !== undefined && payload.aud !== 'connector_handle') {
    return { ok: false, reason: 'invalid' };
  }
  if (typeof payload.exp !== 'number') return { ok: false, reason: 'invalid' };
  if ((opts.now ?? Date.now()) > payload.exp) return { ok: false, reason: 'expired' };

  return {
    ok: true,
    claims: {
      runId: payload.runId,
      connectionId: payload.connectionId,
      principalUserId: payload.principalUserId,
      ...(payload.v !== undefined ? { v: payload.v } : {}),
      ...(payload.aud !== undefined ? { aud: payload.aud } : {}),
      ...(payload.orgId !== undefined ? { orgId: payload.orgId } : {}),
      ...(payload.assignmentId !== undefined ? { assignmentId: payload.assignmentId } : {}),
      ...(payload.assignmentGeneration !== undefined
        ? { assignmentGeneration: payload.assignmentGeneration }
        : {}),
      ...(payload.organizationRun === true ? { organizationRun: true } : {}),
      ...(payload.actorMembershipGeneration !== undefined
        ? { actorMembershipGeneration: payload.actorMembershipGeneration }
        : {}),
      ...(payload.actorPolicyGeneration !== undefined
        ? { actorPolicyGeneration: payload.actorPolicyGeneration }
        : {}),
    },
  };
}

/** Back-compat wrapper: claims when valid, otherwise null. */
export function verifyConnectionHandle(
  token: string,
  opts: { secret: string; now?: number },
): ConnectionHandleClaims | null {
  const result = verifyConnectionHandleDetailed(token, opts);
  return result.ok ? result.claims : null;
}

/**
 * The signing secret, shared by the api (mint) and the egress gateway (verify).
 * Falls back to `OAUTH_STATE_SECRET` so dev needs no extra env (the handle is
 * also gated by the SpiceDB `use`-check at the gateway).
 */
export function connectionHandleSecret(): string {
  const k = process.env.CONNECTION_HANDLE_SECRET ?? process.env.OAUTH_STATE_SECRET;
  if (!k) throw new Error('CONNECTION_HANDLE_SECRET (or OAUTH_STATE_SECRET) not set');
  return k;
}
