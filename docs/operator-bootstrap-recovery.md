# Operator bootstrap issuance and recovery

This runbook is for the deployment operator (self-hosted and managed dedicated) and the
control plane (managed shared). It covers first-owner bootstrap claim issuance and recovery
through the deployment-local `@headways/db` runtime seam.

The seam adds no HTTP route. `POST /v1/bootstrap/claim` remains the only bootstrap HTTP
endpoint and only redeems an already-issued claim through a stock Web session. Issuance and
recovery require database and process access plus an explicit `authorizedBy` identity; there
is no operator, admin, machine, or customer issuance or recovery route, no API-key or bearer
path, and no alternate writer of owner membership.

## Invariants

- A claim is single-use and bound to one `(installationId, organizationId)` pair.
- `authorizedBy` records the authorizing deployment operator or control-plane actor in
  `bootstrap_claims.authorized_by` for database audit; it is not included in the redacted
  `observer` signals. It does not authenticate the caller: holding the deployment-local
  database credential is the authorization boundary, so `authorizedBy` must name the actor and
  change reference (for example `operator:change-1234` or
  `control-plane:organization-provisioning`). Never put a secret in it.
- Only the 32-byte SHA-256 `tokenHash` is stored. The plaintext token is returned once to the
  caller, and this seam never stores or logs it.
- `claimBootstrapOwner` remains the only writer of initial owner membership. Issuance and
  recovery never create or edit organizations, installations, users, or memberships.
- In `self_hosted` and `managed_dedicated` modes exactly one organization is allowed. The
  database trigger rejects creating a second organization, and issuance or recovery for any
  target that is not the sole organization fails with `ORGANIZATION_LIMIT_REACHED`.
- In `managed_shared` mode claims are scoped per organization. One organization's completed
  bootstrap does not block another organization. The control plane must verify tenant and
  provisioning eligibility before calling and records that asserted authorization in
  `authorizedBy`.
- Once any claim for the target is `claimed`, bootstrap is closed: both issuance and recovery
  fail closed with `ALREADY_CLAIMED`. There is no operator reset, unclaim, or token
  regeneration after a claim succeeds. Do not edit claim or membership rows directly; use the
  product's ownership recovery process instead.

## Issue a first-owner claim

Prerequisites:

1. The singleton `Installation` row exists with its explicit mode. Do not infer the mode or
   create a second installation.
2. The target organization exists, is not soft-deleted, and its current owner is the intended
   first owner. Only `organization.ownerId` can redeem the claim.
3. The first owner can sign in through the stock Web application at the configured `APP_URL`.
4. No claim for the target is already `claimed` and no active pending unexpired claim exists.

Call the issuance function from a deployment-local process with database access:

```ts
import { PrismaClient, issueBootstrapClaim } from '@headways/db';

const prisma = new PrismaClient();
const result = await issueBootstrapClaim(prisma, {
  installationId: '<singleton installation id>',
  organizationId: '<target organization id>',
  authorizedBy: 'operator:change-1234',
  // ttlMs: 900_000, // optional; default 15 minutes, maximum 24 hours
});

if (!result.ok) {
  // Handle result.code with the table below. Nothing was written.
}
// result: { ok: true, claimId, token, expiresAt, installationId, organizationId }
```

Issuance runs in one transaction: it locks the installation row (`FOR UPDATE`), locks live
pending/claimed claim rows (`FOR UPDATE`), locks the organization row (`FOR UPDATE`), enforces
the single-organization rule in non-shared modes, rejects `ALREADY_CLAIMED` or
`PENDING_CLAIM_EXISTS`, then stores a new `pending` claim whose only token material is the
32-byte SHA-256 hash.

- `ttlMs`: optional positive integer at most `86_400_000` (24 hours); default `900_000`
  (15 minutes). A zero, negative, fractional, non-finite, or over-bound value is rejected with
  `INVALID_INPUT` before any database work.
- `expiresAt` is ISO-8601 UTC. Redemption at or after `expiresAt` returns `EXPIRED` and does
  not create membership.
- The returned `token` is high-entropy random base64url (32 random bytes, 43 characters) when
  the caller does not supply one. Production callers must omit `token`; the optional input
  exists only for deterministic seeds and tests.

Deliver the token to the first owner out of band over an approved channel. Do not put the
plaintext token in logs, tickets, chat, commits, configuration, or monitoring. Do not try to
read it back from the database: only the hash is stored. If the token is lost, expired, or
never delivered, use recovery before any claim succeeds.

### Redemption

The first owner signs in to the stock Web application, then submits `{ claimId, token }` to
`POST /v1/bootstrap/claim` from that same-origin session. The API authenticates the stock Web
session, validates the exact body, confirms the live user is not deleted or a service account,
and calls `claimBootstrapOwner` in one transaction. Results:

- `200` with `{ ok: true, claimId, organizationId, status: "claimed", alreadyClaimed: false }`
  on the first success; exactly one owner membership is created (`role: owner`,
  `identityState: active`).
- A same-owner retry returns `200` with `alreadyClaimed: true` and does not write the claim or
  membership.
- A later different user gets `409 CLAIMED_BY_OTHER_USER`; a wrong token gets
  `403 INVALID_TOKEN`; a revoked token gets `410 REVOKED`; an expired token gets `410 EXPIRED`.
- After the first success, both `issueBootstrapClaim` and `recoverBootstrapClaim` return
  `ALREADY_CLAIMED`.

## Recover an unclaimed bootstrap

Use recovery when the claim expired or was revoked, the token was lost or never delivered, or
the pending claim must be replaced before the first owner completes redemption.

Precondition: no claim for the target has been `claimed`. If any claim is already `claimed`,
recovery returns `ALREADY_CLAIMED` and changes nothing. That is intentional: there is no
alternate writer and no post-claim overwrite.

```ts
import { PrismaClient, recoverBootstrapClaim } from '@headways/db';

const prisma = new PrismaClient();
const result = await recoverBootstrapClaim(prisma, {
  installationId: '<singleton installation id>',
  organizationId: '<target organization id>',
  authorizedBy: 'operator:change-1234',
});
// result: { ok: true, claimId, token, expiresAt, revokedClaimIds, installationId, organizationId }
```

Recovery runs in one transaction with the same locks and scope checks as issuance. It first
fails closed if any claim is `claimed`; otherwise it marks every `pending` claim for that
installation and organization as `revoked` (including pending rows whose expiry has passed)
and inserts a fresh `pending` claim with a new high-entropy token. `revokedClaimIds` lists the
rows that were revoked.

- Every old pending token is rejected with `410 REVOKED`; the old token cannot be redeemed
  even if it had not yet expired.
- Recovery with no pending claim is allowed (for example, the token was lost after expiry); it
  returns `revokedClaimIds: []` and a fresh token.
- Recovery may be repeated while no claim is `claimed`; each call revokes the previous pending
  claims and issues the only redeemable token.
- After recovery, `issueBootstrapClaim` returns `PENDING_CLAIM_EXISTS` until the new claim is
  redeemed or replaced. Deliver the new token out of band and destroy the old one.

## Failure codes

Issuance and recovery share these codes. A failed call writes nothing.

| Code                         | Meaning                                                                                                                                              | Operator action                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_INPUT`              | Missing or blank `installationId`, `organizationId`, or `authorizedBy`; invalid `ttlMs`; invalid clock; blank supplied token; non-function observer. | Correct the call. No transaction was opened.                                                                                     |
| `INSTALLATION_NOT_FOUND`     | No singleton installation matches `installationId`.                                                                                                  | Verify the initialized installation and its id. Do not create a second installation.                                             |
| `ORGANIZATION_NOT_FOUND`     | The organization is missing or soft-deleted.                                                                                                         | Verify the target organization. A deleted organization is not recovered through this seam.                                       |
| `ORGANIZATION_LIMIT_REACHED` | Non-shared mode target is not the sole organization, or the database holds more than one organization.                                               | Stop. Do not create a second organization. Treat the database state as an incident and follow the single-organization invariant. |
| `ALREADY_CLAIMED`            | Some claim for the installation and organization is already `claimed`.                                                                               | Bootstrap is closed. Do not reset rows; use the ownership recovery process.                                                      |
| `PENDING_CLAIM_EXISTS`       | Issuance only: an unexpired `pending` claim already exists.                                                                                          | Deliver the existing token, wait for expiry, or run recovery.                                                                    |
| `TOKEN_CONFLICT`             | A caller-supplied token hashes to an existing `bootstrap_claims.token_hash`; the transaction rolled back.                                            | Omit `token` in production. For a test seed, use a fresh token.                                                                  |

For reference, redemption codes are `AUTHENTICATION_REQUIRED` (401), `INVALID_CLAIM_REQUEST`
(400), `CLAIM_NOT_FOUND` (404), `NOT_AUTHORIZED_OWNER` (403), `INVALID_TOKEN` (403),
`CLAIM_ORGANIZATION_MISSING` (409), `CLAIM_ORGANIZATION_NOT_FOUND` (404),
`CLAIMED_BY_OTHER_USER` (409), `ORGANIZATION_LIMIT_REACHED` (409), `EXPIRED` (410), and
`REVOKED` (410).

## Observability and audit

Pass an optional `observer` callback to receive redacted `BootstrapClaimSignal` events from the
accepted deployment-mode seam. A successful issuance emits `bootstrap.claim.created`; a
successful recovery emits `bootstrap.claim.revoked` for each revoked pending claim followed by
`bootstrap.claim.created` for the replacement. Signals carry `claimId`, `installationId`,
`organizationId`, `status`, `redacted: true`, and `kind` values such as `audit`, `log`, and
`metric`; `authorizedBy`, plaintext tokens, and token hashes are never included.

Signals are collected during the transaction and delivered only after commit when the function
returns `ok: true`; a rejected or rolled-back call emits nothing. If an observer throws after
commit, the claim is already committed and the plaintext token cannot be recovered; in that
case call `recoverBootstrapClaim` with a fresh authorization to revoke the pending claim and
issue a replacement.

`authorizedBy` and claim state are visible to database audit. Use read-only queries to verify
state, for example:

```sql
SELECT id,
       installation_id,
       organization_id,
       status,
       expires_at,
       claimed_at,
       claimed_by_user_id,
       authorized_by,
       encode(token_hash, 'hex') AS token_hash_hex
FROM bootstrap_claims
WHERE installation_id = '<installation id>'
ORDER BY created_at ASC, id ASC;
```

Expect only a 64-hex-character SHA-256 digest in `token_hash_hex`; there is no plaintext token
column. Confirm that at most one row per installation and organization is `claimed`, and that
in non-shared modes `SELECT count(*) FROM organizations` is `1` with the target as that row.

## Boundaries

- No HTTP issuance, recovery, revocation, admin, machine, or customer bootstrap route exists;
  these functions are deployment-local and require database access.
- The seam does not create installations, organizations, users, or memberships. The target
  organization and its owner must already exist under the installation's mode policy.
- There is no post-claim recovery, unclaim, or operator membership rewrite through this seam,
  and no alternate writer competing with the stock Web session plus `claimBootstrapOwner`.
- Live deployment, ingress, TLS, and reverse-proxy configuration are out of scope here; follow
  the stock Web and API configuration rules (`APP_URL`, `BETTER_AUTH_SECRET`, and the explicit
  loopback `HOST` rule for plain-HTTP bootstrap).
