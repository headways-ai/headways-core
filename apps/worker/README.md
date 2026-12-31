# @headways/worker

Scoped Core slice of the pinned worker webhook outbox: an explicitly invoked
drain over the `webhook_deliveries` table and the existing guarded
`@headways/webhook-emitter` delivery module.

## Compiled artifact

`pnpm --filter @headways/worker build` emits an ESM bundle at `dist/index.js`
with declarations at `dist/index.d.ts`; the package `exports` entry points there.
The bundle inlines the source-only `@headways/webhook-emitter` and
`@headways/url-guard` packages (and their `undici` dependency), so a Node
consumer needs no TypeScript loader. The Prisma client stays external and is
only referenced by types; the build generates its types but the artifact does
not import or instantiate it.

The target is Node (`node22`), not a portable edge or browser bundle. Because
`undici` is CommonJS, the emitted ESM carries a Node `createRequire` bridge for
its built-in module imports.

Importing the artifact is inert: it reads no credential or database environment,
performs no query, opens no connection, and does not run the drain. There is no
`start` script, entrypoint, timer, or scheduler. A caller invokes
`drainWebhookOutbox` explicitly with its Prisma client, clock, and (for local
tests) synthetic transport.

`drainWebhookOutbox(db, now?, fetchImpl?, claimClock?)` performs the pinned drain
policy: reclaim stale `DELIVERING` leases, scan due `PENDING` rows, claim with a
compare-and-set, decrypt the endpoint secret, POST the signed envelope through
`deliverWebhook` (URL re-validated and redirects refused unless a test injects
its own transport), record the response, retry with
`30s · 2^(attempts−1)` backoff, and mark `FAILED` at five attempts. A disabled
endpoint row is completed without a send, matching the pinned workflow.

This is at-least-once delivery, not exactly-once: a receiver can see the same
`webhook-id` more than once. It is drain-only. The transactional producer
(`writeWebhookOutbox`), admin configuration routes, `webhook.test` enqueue,
scheduler wiring, the retention sweep, and the worker metrics counters are not
part of this slice. There is no timer and no automatic invocation.

## Credential custody

Endpoint secrets are stored encrypted at rest in the pinned format
(base64url of `iv_hex:tag_hex:ciphertext_hex`, AES-256-GCM). `apps/worker` reads
the operator-supplied `CREDENTIAL_ENCRYPTION_KEY` (64 hex characters, 32 bytes)
and has no default. The drain validates that configuration before it reclaims or
claims any row; failures carry a fixed message and never include key material,
ciphertext, or plaintext. Undecryptable endpoint secrets throw the pinned
redacted `credential unavailable` error. Deployments must supply the key
themselves; this package does not provision or manage it.

## Claim CAS, lease identity, and tenant scope

The pinned workflow claimed rows with a compare-and-set but then updated the
outcome by `id` alone. This Core slice rechecks the observed `attempts`,
`nextAttemptAt`, `claimedAt: null`, `PENDING` status and current due time in the
claim predicate, so a stale scan cannot claim a row that another drain has
already retried (early send or reset attempt count).

Each claim also writes a fresh opaque `claimToken` (a UUID) and takes its
`claimedAt` from a fresh `claimClock()` reading (default: the system clock per
claim). Every outcome write requires that exact token. Stale reclaim checks the
timestamp and clears the token, as does a recorded outcome. A lost claim logs `lease_lost` and is
not counted. Lease identity therefore does not depend on timestamp uniqueness:
an old claimant's late acknowledgment cannot match a later claim even when both
claims recorded the same `claimedAt`.

The delivery's endpoint lookup is scoped to both its endpoint id and its
organization id. The shipping schema also enforces this: `webhook_endpoints`
is unique on `(id, organization_id)` and `webhook_deliveries` references that
pair, so a delivery row cannot name an endpoint from another organization. A
lookup miss (only reachable if constraints were bypassed) completes the row as
`skipped` with no payload sent. These are correctness hardenings of the pinned
workflow, not new delivery or retention policy.

## Tests

`pnpm --filter @headways/worker test:acceptance` runs the opt-in acceptance
suite. It starts a disposable PostgreSQL container through the local Docker Unix
socket only (remote Docker selectors are rejected before contact), applies the
shipping migrations, checks for schema drift, and exercises the drain with
synthetic injected transports against loopback PostgreSQL. No live URL,
credential, or production state is used.

`pnpm --filter @headways/worker test:artifact` builds the compiled bundle and
imports that emitted JavaScript explicitly (never the source modules) while
reusing the same disposable local PostgreSQL harness and synthetic injected
transport. It checks the build seam, export map, inert import, and the drain,
retry, lease, and credential-guard behavior.
