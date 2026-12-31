# Egress gateway (bounded pure-policy, HTTP/CONNECT, and opt-in forward slice)

This directory is currently a **source-only isolated slice**, not the full
egress gateway application. It has no package manifest, is not in the pnpm
workspace, and has no process entrypoint or default credential-forwarding wiring.
The slice carries the pure policy helpers and the standalone runtime modules
(handle verification, injectable allow-list, the L4 CONNECT proxy factory, the
standalone HTTP/CONNECT server factory, and the opt-in `forward.ts` factory
mounted on `POST /v1/egress/forward` only when `forwardHandler` is supplied;
omitting it preserves `404`). The full gateway still requires DB-backed
connector policy, SpiceDB/run-liveness authorization, OAuth refresh, Slack
verification and a production entrypoint; those items are not claimed here.

## What is here

- `src/agent-run-connector-policy.ts` — pure destination policy helpers ported
  from the pinned gateway:
  - `isPublicDestinationAddress` rejects private, loopback, link-local,
    metadata, CGNAT and multicast IPv4/IPv6 literals;
  - `isIdentityOrMetadataHost` recognizes identity/metadata and loopback host
    names;
  - `isRedirectOnlyHost` matches `EGRESS_REDIRECT_ONLY_HOSTS` exact or
    `*.suffix` patterns;
  - `canonicalRequestDigest` computes the SHA-256 binding digest over method,
    fragment-free URL and raw or base64 body.
- `src/agent-run-limits.ts` — pure in-memory shared-intermediary limiter:
  - `egressLimiterConfig` parses `EGRESS_*` overrides with `positiveInt` from
    `packages/db/src/positive-int.ts`;
  - `EgressLimiter` enforces per-assignment, per-tenant and fleet concurrency
    and per-minute rate windows, with idempotent release and `reset()`;
  - `sharedEgressLimiter` is the process-wide instance.
- `src/audit.ts` — structured JSON console emission for decision and CONNECT
  proxy events (`egress.decision`, `egress.proxy_connect`).
- `src/handle-resolver.ts` — verifies an opaque per-run `connection_handle` via
  the Core `packages/auth/src/connection-handle.ts` leaf (relative source
  import, no workspace manifest change):
  - `resolveConnectionHandle(handle)` returns the detailed verification
    (`{ ok: true, claims }` or `{ ok: false, reason: 'invalid' | 'expired' }`);
  - it authenticates the HMAC + TTL only; run liveness and the SpiceDB `use`
    check belong to the forwarding path and are not implemented here.
- `src/allow-list.ts` — remote-MCP egress allow-list (RM15), fail-closed:
  - `STATIC_ALLOWED_HOSTS` (Anthropic, GCS and the `VERTEX_LOCATION`-derived
    Vertex AI host, evaluated at module load), `getAllowedHosts` and
    `isHostAllowed` keep the pinned behavior, including the 60-second TTL
    caches, per-organization catalog scoping and the warm-pool `-slot-N`
    static-only restriction;
  - an empty, malformed, throwing or absent catalog yields only the static
    hosts, never `*`;
  - `isTargetAllowed(host, port, sandbox)` adds the pinned TLS-only port rule
    (`EGRESS_ALLOWED_PORT = 443`) in front of the host check;
  - the catalog source is the injectable `AllowListStore` seam
    (`listRemoteMcpConnectors(orgId?)`), installed with
    `configureAllowListStore(store)`; with no store configured the module runs
    standalone at static-only hosts. `__resetAllowListCache()` drops cached
    host sets without unconfiguring the store.
- `src/connect-proxy.ts` — non-injecting L4 CONNECT forward proxy (RM14) factory:
  - `createConnectProxy(deps)` returns a Node `http.Server` that serves CONNECT
    only (plain HTTP requests get `405 CONNECT only`);
  - ticket auth accepts `Proxy-Authorization: Bearer <ticket>` or
    `Basic base64(user:<ticket>)`, verified with the Core
    `packages/auth/src/egress-proxy-ticket.ts` leaf; missing, invalid, tampered
    or expired tickets get `407`; bootstrap warm-pool tickets get `403` and
    never reach the allow-list or upstream;
  - malformed targets, non-443 ports and disallowed hosts get `403`; an
    allow-listed but unreachable upstream gets `502`; an upstream connect
    timeout gets `504`; a `503` is returned once `MAX_TUNNELS` (`128`) tunnels
    are open on that server instance;
  - an established tunnel is a raw TCP splice (no TLS termination, no HTTP
    parsing, no credential injection) with the pinned connect, idle and
    absolute-lifetime timeouts;
  - open tunnels are rechecked every 5 seconds through the `revalidate` seam
    and closed when it returns false or throws. With no revalidator configured,
    human tickets fail closed at the first recheck (no authoritative run,
    membership or organization-execution store is wired in this slice);
    bootstrap and NetworkPolicy-only callers keep the pinned exemption;
  - every allow and deny decision emits `auditProxyConnect`;
  - `ConnectProxyDeps` supports `isAllowed`, `authenticate`, `revalidate` and a
    test/ops `revalidateIntervalMs` override (default 5000 ms); the tunnel cap,
    `MAX_TUNNELS`, and all other timeouts are pinned constants.
- `src/server.ts` — standalone HTTP/CONNECT server factory (T202k-S7):
  - `createCoreEgressGatewayServer({ allowListStore?, connectProxyDeps?, checkReady? })`
    returns `{ server, start(options?), close() }` for one `node:http` listener
    that serves probes and L4 CONNECT tunneling;
  - `GET /health` returns `200 {"status":"ok"}` without running `checkReady`;
  - `GET /readyz` runs the optional `checkReady()` and returns
    `200 {"status":"ready"}`, or `503 {"status":"not_ready"}` when the check
    throws, rejects or returns `false`;
  - unknown HTTP routes return `404 {"error":"not_found"}`; non-GET methods on
    `/health` and `/readyz` return `405 {"error":"method_not_allowed"}` with
    `Allow: GET`;
  - the listener reuses the `http.Server` from `createConnectProxy`: its
    plain-HTTP `request` handler is replaced by the probe router while its
    `'connect'` listener and tunnel state are untouched, so ticket auth,
    allow-list, revalidation, audit, tunnel limits and raw TCP splicing are
    exactly the `connect-proxy` behavior described above;
  - `start({ host?, port? })` defaults to `127.0.0.1:0` (ephemeral), returns the
    bound `{ host, port }` and is idempotent while listening; invalid bind
    options reject and a failed bind leaves the server startable again;
  - `close()` stops accepting connections, destroys tracked sockets (including
    open CONNECT tunnels), waits for the listener to close and is idempotent;
  - a supplied `allowListStore` is installed with `configureAllowListStore` on
    `start()` and reset to the static-only default on `close()`; when
    `allowListStore` is omitted the process-global store is left untouched.

Intended future wiring for the allow-list seam (the server accepts a store via
`allowListStore`; no Prisma query is present in this slice):

```ts
configureAllowListStore({
  listRemoteMcpConnectors: (orgId) =>
    prisma.connector.findMany({
      where: {
        integrationType: 'remote_mcp',
        ...(orgId ? { connections: { some: { organizationId: orgId } } } : {}),
      },
      select: { configTemplate: true },
    }),
});
```

`packages/db/src/positive-int.ts` is extracted verbatim with the
`./positive-int` subpath export in `packages/db/package.json`. The two egress
auth leaves (`packages/auth/src/connection-handle.ts` and
`packages/auth/src/egress-proxy-ticket.ts`) are consumed by relative source path
from this slice.

## Explicit non-claims

- **Not the full gateway.** There is no `forward.ts`, `enforce.ts`,
  `credential-inject.ts`, `policy-cache.ts`, `meter.ts`, `drift-check.ts`,
  Slack verification or DB-backed connector policy here. `server.ts` is only the
  bounded probe + CONNECT factory: it has no `/v1/egress/forward`,
  `/v1/internal/slack/verify` or `/healthz` route, no process entrypoint, no
  environment/Helm port wiring, no TLS termination, no HTTP forwarding, no
  redirect handling, no approval/effect binding, no persistence and no runner
  integration.
- **Bounded server semantics.** `/health` and `/readyz` are unauthenticated
  plain HTTP endpoints; there is no `/healthz` alias, no trailing-slash
  normalization and no readiness caching or timeout around `checkReady()` (a
  hanging check holds the request open until the probe client times out). A
  combined server returns `404` for plain HTTP routes other than `/health` and
  `/readyz`, while the standalone `createConnectProxy` factory keeps its own
  `405 CONNECT only` response. `start()` binds loopback port `0` by default, so
  deployment callers must pass the real host/port. The allow-list store remains
  process-global: while a server installs `allowListStore`, every proxy in that
  process shares it, and `close()` restores the static-only default. Active
  CONNECT tunnels are cut immediately on `close()` with no drain grace period;
  each already emitted its allow audit event when it opened. A server instance
  starts once — `start()` after `close()` rejects.
- **No Prisma wiring and no default revalidator.** `AllowListStore` is an
  injectable seam only; the pinned Prisma catalog queries, the pinned
  `defaultRevalidate` queries against active runs, organization execution state
  and org membership are not ported. Without an injected revalidator, a human
  ticket tunnel is closed at the first recheck instead of staying open on
  unverified state.
- **Inherited mode A is not a fail-closed auth mode.** As in the pinned proxy,
  if no ticket-signing secret is configured the default authenticator runs in
  NetworkPolicy-only mode (mode A): callers are allowed unattributed and mode A
  tunnels are exempt from the default revalidation failure. This slice keeps
  that behavior for parity; it is only safe behind NetworkPolicy, and the
  standalone default allow-list still limits reachable hosts to the static
  platform set.
- **No new dependencies or enterprise code.** The slice imports only
  `node:http`, `node:net`, `node:crypto` (through the relative auth leaves),
  relative local files, `@types/node` types and `vitest` in tests. It does not
  import any `@headways/*` workspace package specifier, does not import
  `@headways/enterprise-identity` or any proprietary SDK, and adds no manifest
  dependency or lockfile change.
- **Not a T202/T202k completion claim.** `src/forward.ts` provides a fail-closed,
  seam-injected forwarder (`createEgressForwarder`, `createSecretStoreCredentialResolver`,
  `forwardStatusCode`, `hostAllowed`) and `src/server.ts` mounts it on
  `POST /v1/egress/forward` only when `forwardHandler` is explicitly provided
  (default-off `404` otherwise). DB-backed policy and store wiring, SpiceDB
  `use`-checks, OAuth token refresh, sandbox integration, and a production
  entrypoint remain open.
- **Inherited policy and runtime limitations.** The extracted modules keep the
  pinned behavior: address checks operate on literal strings and never resolve
  DNS; only dotted IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is normalized and
  rechecked, while non-dotted mapped/embedded forms are not; malformed strings
  containing `:` are not validated as IPv6; `positiveInt` falls back for
  non-finite, zero or negative values but floors positive fractions (for example
  `0.5` yields `0`); and `isRedirectOnlyHost` lowercases the host but does not
  trim or strip a trailing dot from it. For the added runtime modules:
  - `STATIC_ALLOWED_HOSTS` is evaluated once at module load, host matching is
    exact and case-sensitive, and a failed or malformed catalog lookup is
    cached as static-only for the 60-second TTL;
  - the allow-list store is process-global configuration with process-global
    caches, so one store is shared by every proxy in the process;
  - `CONNECT` targets are split on the last colon with IPv6 brackets stripped;
    hostnames are not normalized before matching or dialing, and no DNS
    resolution or address check happens inside the proxy;
  - the `128`-tunnel cap and open-tunnel counter are per proxy server instance
    and process-local (not shared across replicas);
  - the proxy is transport-blind L4 only; it does not inspect or validate inner
    TLS/HTTP, and the audit emitters write one JSON line to `console.log` only —
    no sink, redaction or retention is included.
  - the server routes on the WHATWG URL pathname only (query strings ignored,
    trailing slashes significant); `checkReady` is awaited without a timeout and
    its error detail is never returned to the probe; `close()` destroys sockets
    instead of draining in-flight requests.

## Tests

Run from the repository root:

```bash
pnpm exec vitest run apps/egress-gateway/src/*.test.ts
```

The suite is dependency-free of any database, Prisma client, external network
or DNS: `handle-resolver.test.ts` and `allow-list.test.ts` are pure unit tests
(with environment and fake-timer control), and `connect-proxy.test.ts` starts
real `net.createServer` echo servers and `http.createServer` proxies on
`127.0.0.1:0`, exercising ticket auth, allow-list denials, raw byte tunneling,
revalidation-driven tunnel closure, audit events and the `128`-tunnel cap. All
listeners and sockets are tracked and closed after each test. `server.test.ts`
starts the combined HTTP/CONNECT listener on `127.0.0.1:0` and covers `/health`,
`/readyz` (ready, not ready, thrown/rejected/false check), `404`, `405`,
allowed and denied CONNECT tunnels on the same port, allow-list store
installation/restoration, bind failures and clean shutdown.
