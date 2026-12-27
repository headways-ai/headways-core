# Execution Emergency Stop — Managed Operator Contract

- **Contract version**: `1.0.0`
- **Scope**: Headways Cloud managed data planes.
- **Authority**: a separately authorized one-organization operator path, distinct from the control-plane provisioner.

This is the existing execution emergency stop. It is not organization lifecycle
suspension, retirement, or feature configuration. The Cloud authority MUST NOT
impersonate a customer, use a customer session, or read customer content.

## Authority and one-organization scope

The stop authority is a unique workload identity with a purpose-bound grant. It
may suspend or re-enable execution for one named organization. It cannot create
an organization, change billing, read files, messages, runs, skills, routines,
or connections, or act for a customer. Organization administrators, ordinary
users, API keys, workers, and the provisioning identity cannot invoke this
contract.

Every command targets exactly one organization. Suspension MUST change only that
organization's execution row, runs, assignments, input requests, pod slots, and
draining state. Another organization's approved state and active work MUST
remain unchanged.

## Operations

| Operation   | Required evidence                                                               | Result                                                                                                   |
| ----------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `suspend`   | target organization id, non-empty reason, unique request key, operator identity | target execution is `suspended`; a pending stop exists; generation advances; active work is fenced       |
| `status`    | target organization id                                                          | execution state, generation, stop id, and confirmation state, without content                            |
| `reconcile` | pending stop id and trusted installation-local retirement evidence              | stop becomes `pending`, `unconfirmed`, or `confirmed`                                                    |
| `re-enable` | target organization id, non-empty reason, operator identity                     | allowed only after the latest stop is `confirmed`; execution returns to `approved` with a new generation |

`requestKey` is scoped to the installation. Replaying the same key for the same
organization returns the original stop id, generation, and confirmation state
with `idempotent: true`; it must not create a second stop or repeat cancellations.
The same key for another organization returns `REQUEST_KEY_CONFLICT`. A new key
while already suspended returns `ALREADY_SUSPENDED`.

## Suspension and admission

Suspension holds a per-installation decision lock and atomically:

1. sets the target organization's execution state to `suspended` and increments
   its generation;
2. cancels every target run in `queued`, `running`, or `awaiting_input`;
3. sets each cancelled run's assignment state to `revoked` and supersedes open
   input requests;
4. releases the target's pod slots and marks only its eligible pods as draining;
5. records a `pending` stop and an audit event.

While suspended, fresh starts, retries, routine admissions, queued claims,
resumes, and pod admission MUST fail closed against the stored execution state.
A stale generation or revoked assignment MUST NOT regain authority. Re-enable
does not revive cancelled runs or reverse revoked assignments; new work must be
admitted under the new approved generation.

## Trusted retirement evidence

A stop is confirmed only when every pod recorded for the target's stop is
retired by trustworthy evidence: the originally captured pod UID is observed
with kubelet-confirmed container termination, or the captured pod object is
definitively gone. A replacement pod under the same name, a missing captured
UID, an unverifiable observation, or an observation failure is not retirement
evidence. Such a stop stays `pending` until evidence arrives or its deadline
makes it `unconfirmed`; execution remains suspended in both states.

Re-enable MUST be rejected with `STOP_UNCONFIRMED` until the latest stop is
confirmed. Confirmation is evidence about the original pod UID, not a request
from the caller.

## Audit and content boundary

Each suspension audit record contains the operator identity, organization id,
reason, generation, stop id, request key, and count of cancelled runs. The
result and telemetry may expose identifiers, state, codes, and counts, but never
run content, file content, messages, prompts, emails, credentials, or raw tokens.
The audit record cannot be used as a customer-content read.
