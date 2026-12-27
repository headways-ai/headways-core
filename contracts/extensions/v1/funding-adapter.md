# Funding Adapter v1 Contract

- **Contract version**: `1.0.0`
- **Machine-readable schema**: [`funding-adapter.v1.schema.json`](./funding-adapter.v1.schema.json)
- **Runtime boundary**: separate deployment service; core owns authorization and run admission.

This is the versioned message contract for the tenant-bound funding adapter. It
does not require a particular adapter implementation or a production funding
policy. A local adapter and a separately deployed managed adapter use the same
shapes.

## Tenant binding

Admission names the organization, run, actor, agent, start method, credential
mode, optional routine, and requested ceiling. Core has already made the
authorization verdict. The adapter may only accept or deny funding for that
exact binding and may return a lower ceiling.

A successful admission echoes the request id, organization, and run. Core
verifies those values before persisting the result or dispatching the run. A
mismatch is rejected. The adapter cannot change the actor, widen an
organization, grant access, or select another payer.

The admitted `fundingRef`, `payerRef`, `ceilingUsd`, and `expiresAt` are pinned
to the run. Later settlement, cancellation, and reconciliation use that
`fundingRef`; they must not re-admit the run or infer a new payer from the
current plan or balance.

## Admission reservation

`FundingAdmissionResult` with `ok: true` creates a reserved funding reference.
The response includes a stable `fundingRef`, a stable payer reference, a
non-negative ceiling in USD, and an expiry time. The request id is the
idempotency key.

A denial is a typed `FundingAdmissionResult` with `ok: false`, a `funding.*`
code, and a retryable flag. An admission denial or adapter unavailability rejects
the run. Core must not silently try a personal balance, another payer, or the
local adapter as a fallback.

## Settlement and receipts

Each metered delta has a stable `usageEventId`. Settlement carries its own
stable request id, the admitted funding reference, exact organization and run,
amount, and occurrence time. A successful result returns one receipt id, the
settled amount, the cumulative settled amount, and `duplicate`.

Repeating the same request id or usage event id returns the same receipt with
`duplicate: true` and has one effect. A conflicting reuse fails with
`funding.idempotency_conflict`. Amounts beyond the remaining ceiling fail with
`funding.ceiling_exceeded`.

On a retryable failure or transport timeout, core keeps the charge pending and
retries with the same event and request identity. It must not create a second
debit, fall back to another payer, or drop the charge. Reconciliation returns
the terminal state, ceiling, settled total, expiry, and receipts so the pending
record can be compared and completed. The states are `reserved`,
`partially_settled`, `settled`, `expired`, `cancelled`, and `released`.

## Expiry, cancellation, and recovery

`expiresAt` is a hard deadline. Core checks it before dispatch and settlement.
An expired reference is not extended silently. Cancellation releases the unused
reservation and returns the same cancellation receipt on replay. A terminal
reference cannot be reopened. After expiry or cancellation, a new attempt needs
a new admission and request identity; it never inherits the old payer or
ceiling.

## Adapter outage

Unavailability fails only the named capability. A new admission fails closed
instead of widening access. Already admitted work keeps its recorded reference
and ceiling; pending settlement remains queued for retry under the same event
and request identity. Unrelated core work continues without a synchronous
entitlement or adapter dependency. An unavailable adapter must not cause a
silent payer switch or a dropped charge.

## Content and credentials

Adapter messages contain identifiers, amounts, timestamps, and typed outcomes.
They do not contain prompts, documents, files, model output, provider
credentials, or browser credentials. The core-to-adapter service credential is
deployment configuration and is not part of the payload. Non-loopback adapters
require authenticated TLS; disposable loopback HTTP is proof-only.

## Compatibility and failure codes

All messages carry `apiVersion: extensions.headways.dev/v1` and a message
`kind`. Additive fields are a minor change. Removing or renaming fields or
changing settlement or payer semantics requires a new major contract version.
An adapter that does not accept the selected contract version must fail before
admission.

Failure codes are `funding.denied`, `funding.unavailable`,
`funding.binding_mismatch`, `funding.ceiling_exceeded`, `funding.expired`,
`funding.idempotency_conflict`, and `funding.invalid_request`. A retryable
failure leaves the same operation pending; a non-retryable denial is terminal
for that admission or settlement request.
