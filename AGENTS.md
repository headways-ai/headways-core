# Repository guide for contributors and coding agents

This repository is the public open-source core of Headways. Read
[`README.md`](README.md) first, then [`CONVENTIONS.md`](CONVENTIONS.md) for the
code, comment, and UI rules.

## Ground rules

- The repository is public. Do not add private implementation, private registry
  or package references, production or internal values, customer material, or
  credentials. `pnpm boundary:check` is the local guard.
- Every workspace package is licensed under Apache-2.0. Keep the `license`
  field on each `packages/*/package.json` and the root manifest.
- Do not copy code that is not reviewed for this repository. When a change
  needs material from another Headways repository, open an issue or pull
  request first and describe the source and its license.
- Add no dependency without updating `pnpm-lock.yaml`. Dependency sources,
  overrides, and patch entries are part of the boundary review.
- Do not weaken tests or scan rules to make a check pass. Record a known failure
  instead.

## Checks

Run these from the repository root:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm type-check
pnpm lint
pnpm test
pnpm boundary:check
pnpm boundary:test
pnpm license:check
pnpm license:test
pnpm classification:check
pnpm classification:test
pnpm docs-assets:check
pnpm docs-assets:test
```

`pnpm test` stops at the first failing task. Use
`pnpm -r --no-bail --workspace-concurrency=1 test` for the full recursive
result. Two tests read schemas from `packages/db`, which is not in this seed
yet; see the README for the exact files.

## Layout

- `packages/*` — shared TypeScript packages (workspace glob is `packages/*`)
- `contracts/` — public JSON Schema and narrative contracts
- `deploy/` — public Helm chart, reference OpenTofu modules, and operator scripts
- `tests/` — contract and acceptance tests
- `scripts/` — repository checks such as `check-boundary.mjs` and
  `check-licensing.mjs`
- `docs/` — public development and licensing notes

Package tests live beside the source (`src/*.test.ts` or `test/*.test.ts`) and
run with Vitest. Cross-package contract tests live under `tests/contracts/` and
`tests/acceptance/`.

## Dependencies and assets

- Add a new external package through the root manifest or the workspace package
  that uses it, then regenerate the lockfile with the pinned pnpm version.
- Every binary or media asset must be listed in
  `config/publication/asset-provenance.yaml` with its source and license before
  `pnpm license:check` can pass. The seed currently declares no assets.
- Run `pnpm licenses list --json` after dependency changes and update
  `THIRD_PARTY_NOTICES.md` when the installed license inventory changes.

## Pull requests

Keep the change focused, include the checks you ran, and describe compatibility
or migration impact. Do not commit directly to `main` and do not merge your own
pull request.
