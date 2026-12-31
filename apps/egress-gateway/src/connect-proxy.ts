/**
 * Non-injecting CONNECT forward proxy (RM14 / Constitution IX exception).
 *
 * Recovers the single network chokepoint for the remote-MCP path: the agent pod's
 * only route off-cluster is this proxy (enforced by NetworkPolicy — RM17). It is
 * transport-blind L4 — it terminates NO TLS, parses NO HTTP, and NEVER sees the
 * bearer token or MCP payload. It only:
 *   1. validates the CONNECT target host against the remote-MCP allow-list (RM15),
 *   2. audits the attempt (RM14), and
 *   3. splices raw TCP to the upstream on success.
 *
 * So a prompt-injected pod that recovers the token from memory still has nowhere to
 * send it: a non-allow-listed `CONNECT` is refused before any byte flows, and the
 * NetworkPolicy denies every other egress path. This is the property that lets the
 * pod hold the token (D22) without it being exfiltratable.
 */
import http from 'node:http';
import net from 'node:net';
import {
  verifyEgressProxyTicket,
  egressProxyTicketSecret,
} from '../../../packages/auth/src/egress-proxy-ticket.js';
import { isTargetAllowed } from './allow-list.js';
import { auditProxyConnect } from './audit.js';

/**
 * Auth verdict: allow (with sandbox attribution + human-generation binding), or
 * null to refuse with 407. `bootstrap` tickets permit only control traffic and
 * can never perform human upstream catalog access.
 */
export type AuthResult = {
  sandboxId: string;
  bootstrap?: boolean;
  orgId?: string;
  principalUserId?: string;
  actorMembershipGeneration?: string;
  runId?: string;
  expiresAt?: number;
} | null;

export type ConnectProxyDeps = {
  /** Target allow-list check; defaults to the port-443-gated static ∪ catalog allow-list. */
  isAllowed?: (host: string, port: number, sandboxId?: string, orgId?: string) => Promise<boolean>;
  /** Caller auth; defaults to per-run ticket verification (Phase E / RM14 B). */
  authenticate?: (req: http.IncomingMessage) => AuthResult;
  /** Recurring authorization recheck for an open tunnel; defaults to fail-closed
   *  for human tickets (bootstrap and NetworkPolicy-only callers stay open). */
  revalidate?: (auth: AuthResult) => Promise<boolean>;
  /** Test/ops override for the revalidation cadence; defaults to 5000 ms. */
  revalidateIntervalMs?: number;
};

/** Open tunnels recheck authorization every five seconds and close on mismatch. */
const REVALIDATE_INTERVAL_MS = 5_000;
const CONNECT_TIMEOUT_MS = 10_000;
const IDLE_TIMEOUT_MS = 5 * 60_000;
const MAX_TUNNEL_LIFETIME_MS = 60 * 60_000;
export const MAX_TUNNELS = 128;

/**
 * Re-check an already-authenticated tunnel's authorization. Bootstrap tickets
 * (warm-pool) are control-only and remain valid without a human binding; a
 * NetworkPolicy-only caller (no ticket) has nothing to re-check. A human ticket
 * needs an authoritative run/membership store, which this standalone slice does
 * not wire, so with no `revalidate` dependency configured it fails closed rather
 * than leaving a stale or revoked tunnel open.
 */
async function defaultRevalidate(auth: AuthResult): Promise<boolean> {
  if (!auth) return false;
  if (auth.bootstrap) return true;
  if (auth.sandboxId === '') return true; // NetworkPolicy-only mode (no ticket)
  if (auth.expiresAt !== undefined && Date.now() > auth.expiresAt) return false;
  return false;
}

/**
 * Extract the run ticket from a `Proxy-Authorization` header. Two forms:
 *   - `Basic base64(user:<ticket>)` — the PRODUCTION path: the claude CLI honors
 *     standard HTTPS_PROXY and forwards the proxy URL's userinfo as Basic. The ticket
 *     is the password; the username is ignored. Tickets are base64url + a `.`
 *     separator (mintEgressProxyTicket), so they never contain the `:` we split on.
 *   - `Bearer <ticket>` — a direct caller that sets Proxy-Authorization itself (raw
 *     ticket, no Basic wrapper).
 */
function ticketFromProxyAuth(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  if (header.startsWith('Bearer ')) return header.slice(7) || null;
  if (header.startsWith('Basic ')) {
    // Buffer.from(_, 'base64') is lenient (drops invalid chars, never throws); a
    // colon-less or empty-password decode falls through to null → refused.
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    return colon >= 0 ? decoded.slice(colon + 1) || null : null;
  }
  return null;
}

/**
 * Default caller auth. If no ticket-signing secret is configured the proxy runs in
 * NetworkPolicy-only mode (mode A) — every caller is allowed, unattributed. When a
 * secret IS configured (mode B), a valid ticket (Bearer or Basic-password) is
 * REQUIRED; missing/forged/expired → refuse.
 */
function defaultAuthenticate(req: http.IncomingMessage): AuthResult {
  let secret: string;
  try {
    secret = egressProxyTicketSecret();
  } catch {
    return { sandboxId: '' }; // mode A — not configured for ticket auth
  }
  const token = ticketFromProxyAuth(req.headers['proxy-authorization']);
  const claims = token ? verifyEgressProxyTicket(token, { secret }) : null;
  if (!claims) return null;
  return {
    sandboxId: claims.sandboxId,
    bootstrap: claims.bootstrap,
    orgId: claims.orgId,
    principalUserId: claims.principalUserId,
    actorMembershipGeneration: claims.actorMembershipGeneration,
    runId: claims.runId,
    expiresAt: claims.exp,
  };
}

export function createConnectProxy(deps: ConnectProxyDeps = {}): http.Server {
  const isAllowed =
    deps.isAllowed ??
    (async (host, port, sandboxId, orgId) =>
      isTargetAllowed(host, port, { sandboxId: sandboxId ?? '', orgId }));
  const authenticate = deps.authenticate ?? defaultAuthenticate;
  const revalidate = deps.revalidate ?? defaultRevalidate;
  const revalidateIntervalMs = deps.revalidateIntervalMs ?? REVALIDATE_INTERVAL_MS;
  let activeTunnels = 0;

  // Plain HTTP requests are not a thing here — this server exists for CONNECT only.
  const server = http.createServer((_req, res) => {
    res.writeHead(405, { 'content-type': 'text/plain' }).end('CONNECT only');
  });

  server.on('connect', (req, clientSocket: net.Socket, head: Buffer) => {
    // Attach an error handler IMMEDIATELY: the allow-list check below is async (a DB
    // round-trip on cache miss), and a client RST during that window would otherwise
    // emit 'error' with no listener — which Node throws, crashing the whole proxy.
    clientSocket.on('error', () => clientSocket.destroy());

    const target = req.url ?? '';
    const lastColon = target.lastIndexOf(':');
    let host = lastColon > 0 ? target.slice(0, lastColon) : target;
    const port = lastColon > 0 ? Number(target.slice(lastColon + 1)) : NaN;
    // CONNECT [::1]:443 → strip the IPv6 brackets so the host matches + dials.
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);

    const reply = (statusLine: string, reason: string) => {
      auditProxyConnect({ host, port: Number.isFinite(port) ? port : 0, allowed: false, reason });
      if (clientSocket.writable) clientSocket.write(`HTTP/1.1 ${statusLine}\r\n\r\n`);
      clientSocket.end();
    };

    // Authenticate the caller (RM14 B) before any allow-list/upstream work.
    const auth = authenticate(req);
    if (!auth) {
      reply('407 Proxy Authentication Required', 'unauthorized');
      return;
    }

    // Unbound warm-pool bootstrap tickets are control-only — never human
    // upstream catalog access under a synthetic identity.
    if (auth.bootstrap) {
      reply('403 Forbidden', 'bootstrap_control_only');
      return;
    }

    if (!host || !Number.isFinite(port)) {
      reply('403 Forbidden', 'malformed_target');
      return;
    }

    void isAllowed(host, port, auth.sandboxId || undefined, auth.orgId)
      .then((ok) => {
        if (!ok) {
          reply('403 Forbidden', 'host_not_allowed');
          return;
        }
        if (activeTunnels >= MAX_TUNNELS) {
          reply('503 Service Unavailable', 'tunnel_limit');
          return;
        }
        auditProxyConnect({ host, port, allowed: true, sandboxId: auth.sandboxId || undefined });
        activeTunnels += 1;
        const upstream = net.connect(port, host);
        let established = false;
        let closed = false;
        let revalidateTimer: ReturnType<typeof setInterval> | undefined;
        let lifetimeTimer: ReturnType<typeof setTimeout> | undefined;
        const finish = () => {
          if (closed) return;
          closed = true;
          activeTunnels = Math.max(0, activeTunnels - 1);
          if (connectTimer) clearTimeout(connectTimer);
          if (lifetimeTimer) clearTimeout(lifetimeTimer);
          if (revalidateTimer) clearInterval(revalidateTimer);
          revalidateTimer = undefined;
          upstream.destroy();
          clientSocket.destroy();
        };
        const connectTimer = setTimeout(() => {
          if (established || closed) return;
          if (clientSocket.writable) {
            clientSocket.write('HTTP/1.1 504 Gateway Timeout\r\n\r\n');
          }
          finish();
        }, CONNECT_TIMEOUT_MS);
        upstream.on('connect', () => {
          established = true;
          if (connectTimer) clearTimeout(connectTimer);
          if (!clientSocket.writable) {
            finish();
            return;
          }
          clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          if (head && head.length) upstream.write(head);
          upstream.pipe(clientSocket);
          clientSocket.pipe(upstream);

          // Idle sockets and the absolute lifetime bound background tunnels.
          upstream.setTimeout(IDLE_TIMEOUT_MS, finish);
          clientSocket.setTimeout(IDLE_TIMEOUT_MS, finish);
          lifetimeTimer = setTimeout(finish, MAX_TUNNEL_LIFETIME_MS);

          // Revalidate authorization while the tunnel is open; close on a
          // mismatch, an expired ticket, or a store failure.
          revalidateTimer = setInterval(() => {
            void revalidate(auth)
              .then((stillOk) => {
                if (!stillOk) finish();
              })
              .catch(() => finish());
          }, revalidateIntervalMs);
        });
        upstream.on('error', () => {
          // Allow-listed but unreachable → surface a 502 (not a silent reset) before
          // the tunnel is established; after that it's a normal teardown.
          if (!established && clientSocket.writable) {
            clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          }
          finish();
        });
        upstream.on('close', finish);
        clientSocket.on('error', finish);
        clientSocket.on('close', finish);
      })
      .catch(() => reply('403 Forbidden', 'allow_list_error')); // fail-closed
  });

  return server;
}
