# Headways Project Governance

## Maintainers

Headways maintainers are the people granted write access by the project owner.
They review changes, protect the default branch, manage releases, and enforce the
project policies. Maintainers act in the interest of the project and its users.

## Decisions

Routine technical changes are decided by pull-request review with lazy
consensus: a change may merge when the relevant maintainers have had a
reasonable opportunity to review and no maintainer has an unresolved objection.

Larger changes should describe the problem, tradeoffs, migration path, and
rollback plan in an issue or design document before implementation. Changes to
the public contract, data model, security boundary, or release process need
review by the affected component owners.

When consensus cannot be reached, the project owner makes the final decision
and records the reason in the issue or pull request.

## Roles and responsibilities

- **Contributors** propose changes, tests, documentation, and bug reports.
- **Reviewers** review a change for correctness, security, compatibility, and
  maintainability within their area.
- **Maintainers** merge changes, manage releases, and resolve project-level
  decisions.
- **Security responders** handle private vulnerability reports through the
  process in [SECURITY.md](SECURITY.md).

A role is granted for a scope and can be removed when the person leaves the
project or does not meet the responsibility. The same person may hold more than
one role.

## Change review and release authority

A contributor must not merge their own pull request. The default branch is
protected. Release and production changes follow the repository release policy
and require the designated release authority; ordinary contributors do not have
production credentials.

## Amendments

Governance changes are made through a pull request and require maintainer
review. Material changes should describe the reason, scope, and effective date.
