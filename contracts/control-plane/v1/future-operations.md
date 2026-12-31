# Control-Plane Future Operations v1

**Status: reserved contract. These operations are not implemented in v1.**

This document defines the v1 semantics for the reserved operations in the
control-plane contract: upgrade, organization lifecycle suspension, recovery,
retirement, retention, export availability, support access, and verified
deletion. Their request and state shapes are in
[`openapi.json`](./openapi.json). The public contract path is
`/internal/control-plane/v1`; all common authentication, transport, redaction,
idempotency, and error rules from the control-plane contract apply.

The existing per-organization **execution emergency stop** is an implemented,
separate authority. It is not organization lifecycle suspension and is not
deferred by this document. Its admission and resume denial, generation and
assignment revocation, trusted retirement evidence, and audited re-enable
remain mandatory independently of every future operation below.
See [execution-stop.md](./execution-stop.md) for its managed contract.

## Common model

Every operation has:

- one explicit target: one organization, one placement/data plane, or one
  declared organization-scoped data category. There is no implicit fleet-wide
  target and no "all organizations" request;
- one immutable `operationId`, a request digest, a contract version, an actor
  and authority class, and the expected current state/version;
- declared compatibility inputs and a fail-safe result for every non-complete
  state;
- durable audit intent before a mutation and durable outcome after it;
- no customer content, secret value, session token, archive content, SQL, or
  stack trace in a request, event, or error.

Common state names are `requested`, `preflight`, `awaiting_approval`,
`executing`, `verifying`, `completed`, `rejected`, `recoverable`, `failed`, and
`cancelled`. An operation-specific state is valid only where listed below.
Terminal states never silently return to an earlier state. A retry of the same
operation and digest returns the recorded state; a conflicting digest returns
`409 IDEMPOTENCY_CONFLICT` before mutation.

### Compatibility

- A caller sends `X-Headways-Contract-Version`. A major version mismatch is
  `CONTRACT_VERSION_UNSUPPORTED` before any read of customer state or mutation.
- Additive fields are minor-version compatible. Removing or renaming a field,
  changing target scope, or changing fail-safe semantics is a major change.
- An operation must declare the current and candidate core release, schema,
  deployment, control-plane, archive, and operation semantics it relies on. An
  incompatible or unknown required version fails closed.
- A placement that is unavailable, an authority that is not current, or a
  missing preflight result is not compatible. The control plane does not infer
  compatibility from a release tag alone.

### Audit record

Every transition appends an audit record with `operationId`, operation kind,
target organization/placement/category, actor and authority class, approval
references, request digest, previous state, next state, status, fail-safe state,
timestamps, reason, and evidence references. Upgrade records also carry both
release identities and manifest digests. Support access records name the person
and are customer-visible. Deletion records carry multi-store evidence. Values
matching a configured secret are redacted.

Audit writes do not grant content access. A missing or failed audit write stops
the operation before the next mutation; it never converts an unknown state to
success.

### Fail-safe rules

- If authority, compatibility, audit, or current state cannot be verified, the
  operation remains in the previous state and returns a typed rejection.
- If a control-plane request is lost or its response is unavailable, the data
  plane keeps serving existing authorized work where its local policy permits;
  it does not infer suspension, deletion, or a new release from the silence.
- A partial effect is `recoverable` or `failed`, never `completed`. The
  previous externally visible state stays intact until the switch is verified.
- A failed lifecycle operation may not widen access. A failed suspension keeps
  the organization suspended; a failed reinstatement keeps it suspended; a
  failed deletion keeps data and blocks retry until evidence is reconciled.
- No operation here requires restoring a live production database to recover
  availability.

## Target scope

| Operation            | Target                                  | May span organizations?                                                   | Customer approval                                    |
| -------------------- | --------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------- |
| Upgrade              | one placement or data plane             | Only its declared existing tenants; every affected organization is listed | No new tenant-content permission                     |
| Lifecycle suspension | one organization                        | No                                                                        | Policy-based, recorded                               |
| Recovery             | one organization or one named placement | Only explicitly named affected organizations                              | Operator authority; customer impact recorded         |
| Retirement           | one organization                        | No                                                                        | Export/retention window recorded                     |
| Retention            | one organization and declared category  | No                                                                        | Policy basis recorded                                |
| Export availability  | one organization                        | No                                                                        | Customer-visible status                              |
| Support access       | one organization                        | No                                                                        | Explicit customer approval, named person, time bound |
| Verified deletion    | one organization                        | No                                                                        | Retention/legal checks and named approver            |

## Upgrade

**Scope and compatibility.** Upgrade targets one registered placement and one
signed, authorized release manifest. It requires the supported change-combination
matrix, current/candidate schema and contract compatibility, healthy surge
capacity, a verified backup or recovery prerequisite, a prior compatible
manifest, and compatible control-plane/data-plane overlap. A self-hosted or
arbitrary-source target is rejected.

**States.** `requested` → `preflight` → (`awaiting_approval`) → `executing` →
`verifying` → `completed`. A preflight failure is `rejected`; a stage or SLO
failure is `recoverable` and can move to `recovering` → `recovered` or `failed`.
Later targets stop until the failed target is resolved.

**Fail-safe.** Before the first mutation the current release remains fully
serving. During rollout healthy capacity, drain, session/WebSocket recovery,
durable work, and persistence checks follow the release contract. A failure
stops later targets, records the affected components and environments, and uses
the declared prior compatible manifest or a tagged corrective release. A
destructive cleanup is forward-only after its compatibility window and never
requires restoring the live production database for availability.

## Organization lifecycle suspension

**Scope and effect.** Suspension targets one organization, not a placement, a
run, a session, or a support grant. The request names an explicit effect
profile (for example sign-in, new mutations, export availability, and billing
continuity). It does not delete content, change retention, grant access, or
replace the separate execution emergency stop.

**States.** `requested` → `preflight` → `suspending` → `suspended` →
`reinstating` → `active`. A failed suspension leaves the organization
`suspended`; a failed reinstatement leaves it `suspended`. A stale expected
version or a conflicting prior operation is `rejected`.

**Fail-safe.** Suspension fails closed for access it is authorized to block and
cannot be interpreted from unavailable control-plane state. Reinstatement is
idempotent and requires the current operator authority and a recorded reason.
Existing customer-owned data remains readable through the declared export path
unless a separate retention or legal constraint says otherwise. Execution stop
state is checked independently; either the lifecycle decision or execution stop
may deny execution, and neither can override the other.

## Recovery

**Scope and inputs.** Recovery names its source backup or portable archive and
one target organization or placement. It requires a verified source digest,
compatible archive/release/schema versions, a declared ownership boundary,
available capacity, and an idempotent restore plan. "Latest" and an unnamed
target are rejected.

**States.** `requested` → `preflight` → `staging` → `verifying` → `switching` →
`completed`. Integrity or compatibility failure is `recoverable` or `failed`; a
cancelled operation is `cancelled`. A resume continues the recorded operation
and target, not a new implicit restore.

**Fail-safe.** The source remains unchanged. The target is not opened for
customer traffic until integrity, tenant ownership, schema compatibility, and
authorization checks pass. A failed or cancelled restore leaves the target
closed and inspectable, with partial staging isolated. Restoring an archive
creates no live execution assignment, deployment credential, or platform
authority.

## Retirement

**Scope and preconditions.** Retirement targets one organization. Before it can
leave the active lifecycle state, an export availability decision, a retention
owner, a retention policy, open legal holds, and a bounded export window must be
recorded. Retirement is not deletion.

**States.** `requested` → `export_window` → `export_ready` → `retiring` →
`retired`. A missing export prerequisite is `blocked`; an expired window returns
to `blocked` with a reason and remediation. Reinstatement remains possible only
while the retention and export policy permits it.

**Fail-safe.** New normal customer work stops at the declared transition point;
existing export availability and retention remain intact. The system does not
delete data when an export fails or when the organization is suspended for
billing or lifecycle reasons. Audit records identify the retention owner and
the customer-visible export deadline.

## Retention

**Scope and policy.** Retention targets one organization and one declared data
category. The policy names its owner, category, period, start point, legal
basis, and override/hold rule. A category cannot be inferred from a table name,
and an unspecified category means no deletion decision.

**States.** `policy_recorded` → `active` → `deletion_due` → `applied`, with
`held` possible from `active` or `deletion_due`. A hold wins over an expiry or
deletion request. An invalid or unknown policy is `rejected`; an unavailable
category verification is `recoverable`.

**Fail-safe.** Unknown policy, unresolved legal hold, or incomplete category
scope blocks deletion and retains data. Expiry is not deletion. A changed
retention rule creates a new versioned policy and audit record rather than
silently rewriting the old one.

## Export availability

**Scope and states.** Export availability is a customer-visible property of one
organization and its supported categories. It is `available`, `preparing`,
`ready`, `blocked`, or `expired`. A blocked or expired decision carries a
machine-readable reason and remediation; it never claims an export exists.

**Fail-safe.** Export remains available through suspension and the recorded
retirement window unless an explicit legal hold or deletion decision blocks
it. Preparing or unavailable export does not trigger deletion. An export has a
declared expiry and can be re-issued under the same authorization policy.
Export content remains data-plane content and is not copied into control-plane
audit records.

## Support access

**Scope.** Support access targets one organization, one named support person,
an explicit approved scope, and a bounded time window. It requires explicit
customer approval, a recorded purpose, and customer-visible audit. It never
creates a standing membership, impersonates a customer, or grants platform
provisioning authority.

**States.** `requested` → `awaiting_customer_approval` → `approved` → `active`
→ `expired` or `revoked`; denial is `denied`. A stale, replayed, or mismatched
approval is rejected. Expiry and revocation are effective immediately.

**Fail-safe.** Default is denied. Missing approval, unavailable approval
verification, expired window, wrong person, wrong organization, or revocation
denies access. Support access can read or change only the approved scope and
records every command or read against the support grant in a customer-visible
audit trail. It cannot widen its scope or approve its own extension.

## Verified deletion

**Scope and preconditions.** Verified deletion targets one organization and is
irreversible after `deleted`. It requires retention expiry, no legal hold, a
completed export window and customer-visible record, resolved backup/archive
scope, and named operator and approver identities. It covers every store named
in the data-boundary inventory; an unverified store is a blocker.

**States.** `requested` → `blockers_cleared` → `approved` → `deleting` →
`verification` → `deleted`. Any failed or unknown store result is
`failed_with_evidence`, not `deleted`; retrying uses the same operation and
evidence set. A stale approval or changed retention policy rejects the
operation.

**Fail-safe.** No hard delete runs while a blocker, hold, or unverified store
remains. Partial deletion is isolated and reported with per-store evidence and
is never reported as complete. The completion record contains only the
operation identity, target opaque identifiers, timestamps, approvals, and
evidence references; it contains no customer content and is retained as the
irreversible audit tombstone. Deletion does not create a resurrection path from
a backup outside the declared retention scope.

## Contract tests required before implementation

- A request with an unnamed, multi-organization, stale, or incompatible target
  fails before mutation.
- Every operation has a typed rejection, idempotent replay, conflicting-digest
  rejection, and a fail-safe state that does not widen access.
- Audit intent precedes effect; every transition and failure has a complete
  redacted record; a failed audit write stops the next mutation.
- Support access is denied without the named customer approval and expires
  immediately at its bound; it cannot act as a membership or platform role.
- Execution emergency stop remains independently enforceable when the
  control-plane lifecycle path is unavailable or suspended.
- Verified deletion reports `deleted` only after every declared store returns
  evidence; an unknown store blocks completion.
