# @headways/api: read-only capabilities producer and bootstrap claim route

Minimal stock Core API runtime for the existing Cloud control-plane shadow client. It exposes one
approved read-only control-plane operation, the existing first-owner bootstrap claim redemption
route, and the two operator health probes. It is not a full API replacement and does not implement
provisioning, identity, configuration, claim issuance, recovery, or customer-content routes.

## Routes

| Method | Path                                      | Behaviour                                                                                                                                           |
| ------ | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/internal/control-plane/v1/capabilities` | Contract `1.0.0` response built from the shipping Prisma `Installation` row and the count of non-deleted `Organization` rows.                       |
| GET    | `/health`                                 | Liveness: `{"status":"ok"}`.                                                                                                                        |
| GET    | `/health/ready`                           | Scoped readiness for this slice: performs PostgreSQL `SELECT 1`.                                                                                    |
| POST   | `/v1/bootstrap/claim`                     | Redeems a pre-issued, hashed bootstrap claim through the accepted `claimBootstrapOwner` transaction. Disabled unless shared Web auth is configured. |

The capabilities response contains only: installation id, installation mode, release version,
schema version, supported contract versions, archive format version, capacity (configured
organization limit, non-deleted organization count, accepting-placements boolean), and health.
No organization names, slugs, users, credentials, or other customer content are selected or
returned. The only method registered under `/internal/control-plane/v1` is `GET /capabilities`;
provisioning, configuration, and operation paths are absent.

## Authentication

The endpoint is disabled by default. Set `CONTROL_PLANE_API_ENABLED=true` with:

- `CONTROL_PLANE_MANAGEMENT_AUDIENCE`: the explicit receiver audience for the control-plane workload token.
- `CONTROL_PLANE_WORKLOAD_IDENTITY`: the required stable `sub` of the control-plane workload sender.
- `CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL` (optional): a second check; when set, the token email must
  be present, `email_verified: true`, and match case-insensitively.

Enabled configuration is incomplete without an audience and a stable subject, and the process
refuses to listen in that state. While disabled, partial authentication configuration is ignored
safely. Matching by email alone is never allowed. There is no shared-token environment branch or
fallback. These values are separate from hosted-identity adapter bindings and audiences.

Every request needs `X-Request-ID`, `X-Headways-Contract-Version: 1.0.0`, and
`Authorization: Bearer <Google ID token>`. The production verifier is the pinned
`google-auth-library` ID-token verification path; isolated tests inject a synthetic verifier and
never contact Google or a JWKS endpoint. Responses fail closed: 400 for a missing request id or an
unsupported contract version, 401 for a missing or unauthorised workload identity, 403 for an
installation whose mode is not `managed_shared`, and 503 when the installation or database is
unavailable. Errors follow the contract error envelope and never include SQL, stack traces, or
secrets.

`CONTROL_PLANE_ORGANIZATION_LIMIT` (default `100`) supplies the capacity limit only.

## Bootstrap claim route

The claim route is the pinned `POST /v1/bootstrap/claim` shape. It accepts only a JSON body with
exactly `claimId` (UUID) and `token` (non-empty). The acting user is always the live user proven by
the Better Auth session cookie; a user id in the body or headers, a bearer/API-key credential, and a
non-session cookie are never accepted. A missing or malformed session, a signed-out or tampered
session, a two-factor challenge-only state, and a live user who is soft-deleted or classified as a
service account all return `401 AUTHENTICATION_REQUIRED` before any claim mutation.

The route composes `createLocalAuth` from `@headways/auth/local-auth` over the shipping Prisma
client with the same `APP_URL` base origin and `BETTER_AUTH_SECRET` as the stock Web app. It adds no
cookie prefix, trusted origin, provider, adapter, or weaker session path. If either shared auth
setting is missing or empty, the route is disabled (`404`) without validating the remaining value,
so existing API contracts are unchanged. Only a fully supplied pair is validated: a malformed
`APP_URL`, a short secret, or a plain-HTTP `APP_URL` refuses startup unless both the `APP_URL`
hostname and the explicit bind `HOST` are loopback. An unset `HOST` is not loopback for this HTTP
exception and keeps the API's existing default bind; the listener and validation use the same
resolved bind host. HTTPS is allowed with any bind.

Because this is a cookie-authenticated state-changing route, it also preserves the stock Web
request boundary as a configured-origin allowlist: when `Origin` is present it must equal the
configured `APP_URL` origin; without `Origin`, `Sec-Fetch-Site` may only be absent, `same-origin`, or
`none`. Other browser requests get `403 Cross-origin request blocked.`. Forwarded host/proto
headers are ignored, no CORS header is added, and no wildcard trust or ingress/reverse-proxy
assumption is configured. Cookies are host-scoped, not port-scoped: an API on another port of the
same host can still receive the host-only cookie, but a browser cross-origin fetch is subject to
browser CORS, which this slice does not add. The allowlist is not literal request-origin equality;
browser-visible `APP_URL`/proxy topology must match the configured `APP_URL` origin.

Responses keep the pinned claim errors: `400 INVALID_CLAIM_REQUEST`, `401 AUTHENTICATION_REQUIRED`,
`403 INVALID_TOKEN` / `NOT_AUTHORIZED_OWNER`, `404 CLAIM_NOT_FOUND` /
`CLAIM_ORGANIZATION_NOT_FOUND`, `409 CLAIMED_BY_OTHER_USER` /
`CLAIM_ORGANIZATION_MISSING` / `ORGANIZATION_LIMIT_REACHED`, and `410 EXPIRED` / `REVOKED`.
`INVALID_CLAIM_STATE` keeps the pinned fallback `400`. A successful same-owner retry returns
`alreadyClaimed: true` without writing the claim or membership rows. Claim rows and organizations
are pre-issued outside this runtime (synthetic rows in local tests); no issuance, operator, admin,
or recovery route exists.

## Health scope

`/health/ready` is deliberately scoped to this slice: it checks only that the PostgreSQL
dependency used by the capability read is reachable. It returns
`{"status":"ready","scope":"core-api-capabilities","database":"ok"}` (or HTTP 503 with
`database: "down"`). It does not claim a full release runtime or health of components that this
slice does not include (workers, object storage, queues, auth providers, and so on). Installation
presence, mode, authentication, and contract failures stay per-request failures on the
capabilities route.

The contract's `health` field in a successful capabilities response is the pinned `ready` value
after the installation and count read succeeds. It describes the capability read path only and is
not a full release-runtime qualification.

## Production artifact

`pnpm --filter @headways/api build` generates the shipping Prisma client and bundles the API into
`dist/index.js`. `pnpm --filter @headways/api start` then runs that file with
`node --enable-source-maps`. `tsx` is a development-only dependency used by `dev`; the compiled
entry, build, and generated Prisma client closure do not load it.

The bundle keeps the generated Prisma client (`@headways/db/schema`) external instead of inlining
the engine. The generated client and its query engine for the host platform must therefore be
present in the installed workspace; `pnpm --filter @headways/api build` regenerates the client
before bundling. The default listen port is `8080`, matching the portable API chart's container
port; `PORT` overrides it. The chart's liveness probe `/health` and readiness probe `/health/ready`
are the health routes this artifact serves.

## Local operation and checks

`DATABASE_URL` must point at the shipping Prisma schema. `pnpm --filter @headways/api build`
generates the client and `pnpm --filter @headways/api start` serves the compiled artifact (default
port `8080`). `pnpm --filter @headways/api dev` still runs the source entry through `tsx`. Local
proof uses only a disposable loopback PostgreSQL container:

- `pnpm --filter @headways/api test`: unit tests (no database).
- `pnpm --filter @headways/api test:acceptance`: creates, migrates, verifies, and removes its own
  local Docker container; refuses remote Docker selectors and inherited DSNs. Set
  `CORE_API_CAPABILITIES_CLOUD_ENTRY` to the built Cloud `packages/control-plane-client` entry to
  add the cross-repository client check.
- `pnpm --filter @headways/api test:artifact`: builds the bundle, then boots the shipping `start`
  entrypoint against its own fresh disposable PostgreSQL container. It checks the compiled routes,
  the default-off capabilities boundary, missing-database readiness, and the chart default port
  probes; it refuses remote Docker selectors and inherited DSNs.
- `pnpm --filter @headways/api test:acceptance:bootstrap-claim`: boots the real stock Web build and
  the compiled API against one fresh disposable PostgreSQL container, signs in over the Web
  `/api/auth/sign-in/email` route (including MFA), and exercises the claim route with that real
  Web-issued cookie. It covers denial, cross-tenant, malformed, bad-token, replay, CSRF/origin,
  live service-account/deletion, and missing/invalid configuration cases.

This slice does not build an image, install a chart, or qualify deployment.
