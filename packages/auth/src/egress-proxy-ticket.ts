/**
 * Per-sandbox egress-proxy ticket (Phase E / RM14 option B). A defense-in-depth
 * bearer the agent subprocess presents to the gateway CONNECT proxy as
 * `Proxy-Authorization: Bearer <ticket>`, so the proxy authenticates the caller
 * and attributes the tunnel to a sandbox — independent of network topology.
 *
 * Scoped to the SANDBOX (one gVisor container per thread), not the run: the
 * container has continuous egress for its whole mounted life, and a persistent
 * CLI subprocess bakes the ticket into an immutable `HTTPS_PROXY` env at spawn,
 * so a per-run ticket would strand the process on turn 1's ticket. Unlike
 * `connection_handle` (per-CONNECTION, gateway RPC path), the proxy gates at the
 * host level, not the connection level, so no handle is minted here. Same
 * HMAC-SHA256 primitive + signing-secret family as the handle, so the gateway
 * needs no new key material; the sandbox only ever holds its own ticket.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const EGRESS_PROXY_TICKET_VERSION = 2;

export type EgressProxyTicketClaims = {
  sandboxId: string;
  principalUserId: string;
  /** Claim schema version; a present-but-unsupported version is rejected. */
  v?: number;
  /** Audience — a ticket is only valid for the egress CONNECT proxy. */
  aud?: 'egress_proxy';
  /** Organization + immutable actor membership generation at mint time. */
  orgId?: string;
  actorMembershipGeneration?: string;
  actorPolicyGeneration?: string;
  /** Run this ticket is bound to, if any. */
  runId?: string;
  /** Slot assignment identity for a warm-pool pod, if any. */
  slotAssignment?: string;
  /** Bootstrap-only warm-pool ticket: permits control traffic, never human
   *  upstream catalog access before a current run assignment exists. */
  bootstrap?: boolean;
  /** Verification-only expiry (ms since epoch); ignored when minting. */
  exp?: number;
};

type Payload = EgressProxyTicketClaims & { exp: number };
// Pre-cutover tickets were run-scoped; verify still accepts them (mapping runId →
// the sandboxId subject for audit) so in-flight tickets survive the deploy window.
type LegacyPayload = { runId: string; principalUserId: string; exp: number };

// Sized to outlast a warm sandbox's active life (idle eviction reaps it well
// before this); blast radius is one thread's container. Re-minted on remount.
const DEFAULT_TTL_SEC = 24 * 60 * 60;

export function mintEgressProxyTicket(
  claims: EgressProxyTicketClaims,
  opts: { secret: string; ttlSec?: number; now?: number },
): string {
  const now = opts.now ?? Date.now();
  const payload: Payload = {
    v: EGRESS_PROXY_TICKET_VERSION,
    aud: 'egress_proxy',
    ...claims,
    exp: now + (opts.ttlSec ?? DEFAULT_TTL_SEC) * 1000,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', opts.secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

/** Verify signature + expiry; returns the claims or null (never throws). */
export function verifyEgressProxyTicket(
  token: string,
  opts: { secret: string; now?: number },
): EgressProxyTicketClaims | null {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot === token.length - 1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac('sha256', opts.secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload: Payload & Partial<LegacyPayload>;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload &
      Partial<LegacyPayload>;
  } catch {
    return null;
  }
  const sandboxId = payload.sandboxId ?? payload.runId;
  if (
    typeof payload.exp !== 'number' ||
    (opts.now ?? Date.now()) > payload.exp ||
    !sandboxId ||
    !payload.principalUserId
  ) {
    return null;
  }
  // Versioned claims: legacy tickets (no `v`) verify for drain; an unsupported
  // version is rejected outright.
  if (payload.v !== undefined && payload.v !== EGRESS_PROXY_TICKET_VERSION) return null;
  if (payload.aud !== undefined && payload.aud !== 'egress_proxy') return null;
  return {
    sandboxId,
    principalUserId: payload.principalUserId,
    ...(payload.v !== undefined ? { v: payload.v } : {}),
    ...(payload.aud !== undefined ? { aud: payload.aud } : {}),
    ...(payload.orgId !== undefined ? { orgId: payload.orgId } : {}),
    ...(payload.actorMembershipGeneration !== undefined
      ? { actorMembershipGeneration: payload.actorMembershipGeneration }
      : {}),
    ...(payload.actorPolicyGeneration !== undefined
      ? { actorPolicyGeneration: payload.actorPolicyGeneration }
      : {}),
    ...(payload.runId !== undefined ? { runId: payload.runId } : {}),
    ...(payload.slotAssignment !== undefined ? { slotAssignment: payload.slotAssignment } : {}),
    ...(payload.bootstrap !== undefined ? { bootstrap: payload.bootstrap } : {}),
    exp: payload.exp,
  };
}

/**
 * Same secret family as the connection handle (CONNECTION_HANDLE_SECRET, falling
 * back to OAUTH_STATE_SECRET) so mint (api) and verify (gateway) agree.
 *
 * Inlined rather than re-exported from `./connection-handle.js`: the egress-gateway
 * loads this leaf subpath from source (auth is external in its tsup build), and a
 * relative `.js` re-export can't be resolved there (ERR_MODULE_NOT_FOUND at boot).
 */
export function egressProxyTicketSecret(): string {
  const k = process.env.CONNECTION_HANDLE_SECRET ?? process.env.OAUTH_STATE_SECRET;
  if (!k) throw new Error('CONNECTION_HANDLE_SECRET (or OAUTH_STATE_SECRET) not set');
  return k;
}
