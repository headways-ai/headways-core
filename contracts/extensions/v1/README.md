# Extension and Private Composition Contracts v1

These contracts define the compile-time UI extension manifest, the private
deployment composition manifest, and the smallest fixtures needed for the Wave
0 composition proof. The funding adapter schema is the v1 public message
contract used by production compositions and by the proof; it does not implement
an adapter or add a general plugin system. The composition-proof fixture is
**proof-only**. The private composition manifest is the signed deployment
contract; it does not permit a general plugin runtime.

| File                                                                         | Purpose                                                                                            |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [`funding-adapter.v1.schema.json`](./funding-adapter.v1.schema.json)         | Tenant-bound admission, reservation, settlement, cancellation, and reconciliation messages         |
| [`composition-proof.v1.schema.json`](./composition-proof.v1.schema.json)     | Stock, adapter-only, and private-web proof shapes                                                  |
| [`extension-manifest.v1.schema.json`](./extension-manifest.v1.schema.json)   | Compile-time UI extension manifest for routes, navigation, and settings panels                     |
| [`private-composition.v1.schema.json`](./private-composition.v1.schema.json) | Public core reference, reused image digests, adapter bindings, and optional private web provenance |
| [`identity-adapter.v1.schema.json`](./identity-adapter.v1.schema.json)       | Tenant-bound identity assertions, lifecycle commands, receipts, bindings, and failure codes        |

The shared TypeScript types for the UI extension manifest and private
composition manifest are in
`packages/workspace-types/src/extensions/v1.ts`.

The interface notes are in
[`wiki/pages/engineering/open-source-platform/contracts/composition-proof.md`](../../../wiki/pages/engineering/open-source-platform/contracts/composition-proof.md).

The remote identity adapter contract and compatibility notes are in
[`wiki/pages/engineering/open-source-platform/contracts/identity-adapter.md`](../../../wiki/pages/engineering/open-source-platform/contracts/identity-adapter.md).

The normative funding adapter notes are in
[`funding-adapter.md`](./funding-adapter.md).

## Reused paths

The proof must exercise the real web, API, worker, and runner/proxy artifacts.
It must not introduce a parallel workflow.

| Stage                              | Existing path reused by the proof                                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Organization routine configuration | Existing organization routine UI and workspace routes; no new settings system                                                             |
| Admission                          | `apps/api/src/v1/workspace/runs.ts` and `routines.ts` call `admitOrganizationRun` in `packages/billing/src/run-admission-organization.ts` |
| Durable dispatch and retry         | Existing `dispatchRun` DBOS workflow in `apps/worker/src/workflows/dispatch-run.ts`, plus queue recovery in `dispatch-queued-runs.ts`     |
| Execution and proxy                | Stock runner and trusted egress/proxy artifacts; no proof-specific runner code                                                            |
| Result delivery                    | Existing workspace event stream and run records; no proof-only API                                                                        |
| Settlement                         | Existing `settleTurnUsage` call site in `apps/api/src/v1/workspace/lib/settle-turn.ts` and recorded organization run context              |
| Configuration                      | Existing deployment configuration selects the local adapter or an external adapter endpoint and credential                                |

The local funding adapter uses operator-configured limits and takes no network
dependency. An external adapter is a separately deployed process. The core
images stay unchanged in both cases.

## Funding adapter HTTP contract

The adapter implements four JSON endpoints:

| Method and path              | Request `kind`                 | Result `kind`                 |
| ---------------------------- | ------------------------------ | ----------------------------- |
| `POST /v1/funding/admit`     | `FundingAdmissionRequest`      | `FundingAdmissionResult`      |
| `POST /v1/funding/settle`    | `FundingSettlementRequest`     | `FundingSettlementResult`     |
| `POST /v1/funding/cancel`    | `FundingCancellationRequest`   | `FundingCancellationResult`   |
| `POST /v1/funding/reconcile` | `FundingReconciliationRequest` | `FundingReconciliationResult` |

Every message carries `apiVersion: "extensions.headways.dev/v1"` and a `kind`.
The adapter authenticates the core as a deployment service with a bearer
credential stored outside the payload. That credential is never sent to a
browser. The disposable proof may use loopback HTTP; any non-loopback adapter
requires authenticated TLS. No request or result contains prompts, documents,
files, model output, or provider credentials.

### Admission

`FundingAdmissionRequest` carries the stable organization, run, actor, agent,
start method, credential mode, optional routine, requested ceiling, and an
idempotency `requestId`. Core has already made the authorization decision; the
adapter may only accept or deny funding for that exact binding and may return a
lower ceiling. It cannot grant access or change the actor or tenant.

A successful result returns:

- the same organization and run;
- a stable `fundingRef` tied to that binding;
- a non-negative `ceilingUsd`;
- an expiration time;
- an opaque payer reference.

Core verifies the echoed organization, run, and request before persisting and
dispatching. A mismatch is rejected. The original `requestId` is retained so a
retry is identical. Reusing it with a different binding or payload returns
`funding.idempotency_conflict`.

The adapter may deny with a typed code and `retryable`. Admission denial or
unavailability rejects the run. Core never silently tries a personal balance,
another payer, or the local adapter as a fallback. Already-admitted work keeps
its recorded reference and ceiling; pending settlement retries do not re-admit
the run.

### Settlement and reconciliation

Each metered delta has a stable `usageEventId`. Settlement also carries a
stable idempotency `requestId`, the admitted `fundingRef`, the exact
organization and run, the amount, and the event time. The adapter returns one
receipt and the cumulative settled amount. Repeating the same request or the
same `usageEventId` returns the same receipt with `duplicate: true` and has one
effect. A conflicting reuse is rejected with `funding.idempotency_conflict`.
Amounts beyond the remaining ceiling are rejected with
`funding.ceiling_exceeded`.

On a retryable failure or transport timeout, core keeps the settlement pending
and retries with the same event and request identity. It must not create a
second debit, fall back to another payer, or drop the charge. Reconciliation
returns the terminal state, ceiling, settlement total, expiry, and receipts so
the pending record can be compared and finished.

### Expiry, cancellation, and recovery

- `expiresAt` is a hard deadline. Core checks it before dispatch and settlement;
  an expired reference is not silently extended.
- `POST /v1/funding/cancel` releases the unused reservation. Repeating the same
  cancellation returns the same receipt; a terminal reference cannot be
  re-opened.
- `POST /v1/funding/reconcile` returns `reserved`, `partially_settled`,
  `settled`, `expired`, `cancelled`, or `released` with its receipts.
- If a reservation expires or is cancelled, a new attempt needs a new admission
  and request identity. It never inherits the old payer or ceiling.
- An unavailable adapter does not block unrelated core work, and does not widen
  access.

## Private web composition proof

`CompositionProofV1` describes one pinned core input and one of three shapes:

| Shape            | Fields                                                          | Expected artifact rule                                                       |
| ---------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Standalone stock | no `externalAdapter`, no `privateWeb`                           | All stock images, including web, by published digest                         |
| External adapter | `externalAdapter` present, no `privateWeb`                      | Every stock image digest stays unchanged; the adapter runs separately        |
| Private web      | `privateWeb` present; optionally with the same external adapter | Only the web image may differ; every other core image digest stays unchanged |

The private web shape carries:

- a non-empty justification for why the route must be in the SSR bundle;
- one reserved route under `/settings/extensions/<id>` with a label and
  compatibility declaration;
- the synthetic extension's source and manifest digests;
- the unmodified public `core-web-build` base digest, matching
  `core.coreWebBuildDigest`;
- an extension source digest matching the extension declaration;
- an output image digest and zero dependency overrides or patched core files.

The extension route is present only in the composed web image. It is absent from
the stock and adapter-only images, and removing the overlay restores the stock
web digest. The proof may not substitute a runner or proxy, rebuild another core
image, patch released files, or add a dependency override to the core graph.

## What this does not authorize

This fixture does not implement hosted billing, real entitlements, a provider
credential fallback, a control-plane call, or a general extension framework.
Passing this proof is required before the full release build or commercial
extraction, but it does not certify OSS purity or production readiness.
