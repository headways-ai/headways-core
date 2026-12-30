# Egress gateway (bounded pure-policy slice)

This directory is currently a **source-only isolated policy slice**, not the
full egress gateway application. It has no package manifest, is not in the pnpm
workspace, and is not wired into `forward.ts`, a CONNECT proxy, an HTTP server
or any default path. The full gateway still requires the DB-backed connector
policy, destination lookup, forwarding and server work; those items are not
claimed here.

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

`packages/db/src/positive-int.ts` is extracted verbatim with the
`./positive-int` subpath export in `packages/db/package.json`.

## Explicit non-claims

- **Not the full gateway.** There is no `forward.ts`, `allow-list.ts`,
  `connect-proxy.ts`, `enforce.ts`, `credential-inject.ts`, `handle-resolver.ts`,
  `policy-cache.ts`, `meter.ts`, `drift-check.ts`, `server.ts`, Slack
  verification or DB-backed connector policy here. No network listener, TLS,
  HTTP forwarding, redirect handling, approval/effect binding, persistence or
  runner integration is present or claimed.
- **No new dependencies or enterprise code.** The slice imports only
  `node:crypto`, relative local files and `@types/node` types. It does not
  import any `@headways/*` workspace package specifier, does not import
  `@headways/enterprise-identity`, `@headways/auth` or any proprietary SDK, and
  adds no manifest dependency or lockfile change.
- **Not a T202/T202k completion claim.** Agent-runner wiring, the model broker,
  the CONNECT proxy, sandbox integration and deployment qualification remain
  open.
- **Inherited policy limitations.** The extracted modules keep the pinned
  behavior verbatim: address checks operate on literal strings and never
  resolve DNS; only dotted IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is normalized
  and rechecked, while non-dotted mapped/embedded forms are not; malformed
  strings containing `:` are not validated as IPv6; `positiveInt` falls back
  for non-finite, zero or negative values but floors positive fractions (for
  example `0.5` yields `0`); and `isRedirectOnlyHost` lowercases the host but
  does not trim or strip a trailing dot from it. The audit emitters write one
  JSON line to `console.log` only; no sink, redaction or retention is included.

## Tests

Run from the repository root:

```bash
pnpm exec vitest run \
  apps/egress-gateway/src/agent-run-connector-policy.test.ts \
  apps/egress-gateway/src/agent-run-limits.test.ts \
  apps/egress-gateway/src/audit.test.ts
```

The tests are pure and dependency-free: they cover destination policy
classification and boundaries, canonical digest determinism, limiter
enforcement/precedence/release/reset/rate windows, invalid `EGRESS_*` parsing,
and structured audit emission with fake timers. No database, network listener
or forwarder is exercised.
