# Execution Emergency Stop — Installation-Local Contract

- **Contract version**: `1.0.0`
- **Scope**: installation-local operators on self-hosted and managed-dedicated data planes.
- **Authority**: the installation operator, limited to the installation's bootstrap organization.

This contract describes the same existing execution emergency stop as the
managed contract. It is not organization lifecycle suspension, retirement, or
feature configuration. It requires no control-plane service, Cloud identity,
remote content access, or hosted signup.

## Authority and one-organization scope

The installation operator may use this authority for the bootstrap organization
only. The local path does not create a second organization or grant a general
tenant-administration power. Every command targets that one organization.
Suspension MUST change only its execution row, runs, assignments, input
requests, pod slots, and draining state. No other organization may be created,
suspended, or modified through this authority.

The installation-local path MUST preserve the same feature-030 enforcement as
the managed path. An installation that lacks local execution-stop access MUST
fail closed rather than silently admitting work.

## Operations and state machine

| Operation   | Required evidence                                                                  | Result                                                                                       |
| ----------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `suspend`   | bootstrap organization id, non-empty reason, unique request key, operator identity | state `suspended`; generation advances; a pending stop is recorded                           |
| `status`    | bootstrap organization id                                                          | state, generation, stop id, and confirmation state, without content                          |
| `reconcile` | pending stop id and local trustworthy pod retirement evidence                      | stop remains `pending`, becomes `unconfirmed`, or becomes `confirmed`                        |
| `re-enable` | bootstrap organization id, non-empty reason, operator identity                     | only after the latest stop is `confirmed`; state returns to `approved` with a new generation |

Replaying the same request key for the bootstrap organization returns the
original stop id, generation, and confirmation state with `idempotent: true`.
It must not create another stop or repeat cancellations. A key already used for
another target returns `REQUEST_KEY_CONFLICT`; a new key while suspended returns
`ALREADY_SUSPENDED`.

Suspension atomically advances the target generation, cancels its runs in
`queued`, `running`, or `awaiting_input`, revokes their assignments, supersedes
open input requests, releases their pod slots, marks eligible pods draining, and
records an audit event. While suspended, fresh starts, retries, routine
admissions, queued claims, resumes, and pod admission MUST fail closed. Stale
generations and revoked assignments must not gain authority. Re-enable does not
revive cancelled runs or assignments.

## Retirement evidence and re-enable

Confirmation requires trustworthy evidence that the originally captured pod UID
was retired: the original UID is observed with containers terminated, or the
captured pod object is definitively gone. A recreated pod under the same name,
a missing captured UID, an observation failure, or absent evidence is not
retirement evidence. A stop stays `pending` until evidence arrives or its
deadline makes it `unconfirmed`; execution remains suspended.

Re-enable MUST fail with `STOP_UNCONFIRMED` until the latest stop is confirmed.
After confirmation, re-enable advances the generation and returns the
organization to `approved` without reviving cancelled work. New work is admitted
only if it carries the new generation and satisfies the ordinary authorization
checks.

## Audit and content boundary

The local audit record contains operator identity, organization id, reason,
generation, stop id, request key, and count of cancelled runs. Telemetry may
expose identifiers, state, codes, and counts only. It must not expose customer
file, message, prompt, run, or credential content, or raw tokens. No Cloud
credential or private service is required to operate or verify this contract.
