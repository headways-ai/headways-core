# Local development

This repository is a pnpm workspace and Turborepo monorepo for the shared
open-source packages, contracts, and reference deployment assets of Headways.

## Requirements

- Node.js 22
- pnpm 10.30.2 — `corepack enable` uses the version pinned in `package.json`
- OpenTofu 1.11 or newer for Terraform validation
- Helm only if you want to render the chart outside the test suite

No Headways account, private registry, or source checkout is needed.

## Install

```bash
corepack enable
pnpm install --frozen-lockfile
```

The committed lockfile is the dependency graph. Installing it downloads only
public npm packages.

## Build and checks

```bash
pnpm build          # all workspace build tasks
pnpm type-check     # all workspace type-check tasks
pnpm lint           # all workspace lint tasks
pnpm test           # turbo test, stops at the first failing task
```

To see every package result, use the recursive runner:

```bash
pnpm -r --no-bail --workspace-concurrency=1 test
```

### Database schema checks

The agent-permission tests read the runtime authorization schema at
`packages/db/spicedb/schema.zed`. Run live schema round-trip tests only against
an isolated, disposable SpiceDB instance. They write the schema and test
relationships; never point them at an existing instance.

The Prisma schema and migration chain are not yet in this seed. The deployment
mode installation test still checks the real `packages/db/prisma/schema.prisma`
and bootstrap migration; that test will fail until the Core database is seeded.

### Focused runs

```bash
# Public documentation build and type-check
pnpm --filter docs build
pnpm --filter docs type-check

# Contract and acceptance tests
pnpm exec vitest run tests/contracts tests/acceptance

# Deployment tests (Helm render, installation example, recovery scripts, smoke runner)
pnpm exec vitest run deploy/tests/helm-render.test.ts deploy/tests/installation-example.test.ts deploy/tests/recovery-scripts.test.ts deploy/tests/smoke-runner.test.ts

# Terraform validation test; needs a warm public OpenTofu provider cache
pnpm exec vitest run deploy/tests/terraform-plan.test.ts --testTimeout=180000

# One package
pnpm --filter @headways/url-guard test
```

Terraform can also be checked directly:

```bash
tofu fmt -check -recursive deploy/terraform/gcp
tofu -chdir=deploy/terraform/gcp/reference init -backend=false
tofu -chdir=deploy/terraform/gcp/reference validate
```

## Repository boundary and licensing checks

```bash
pnpm boundary:check  # workspace scope, dependency sources, restricted paths/settings
pnpm boundary:test   # command-level tests for the boundary check

pnpm license:check   # license metadata, notices, declared assets
pnpm license:test    # command-level tests for the licensing check

pnpm classification:check  # exact-path destination classification supplement
pnpm classification:test   # command-level tests for the classification check

pnpm docs-assets:check  # root-relative docs asset references resolve under apps/docs/public
pnpm docs-assets:test   # command-level tests for the docs asset check
```

`boundary:check` needs the installed `yaml` dependency. A checkout without
`node_modules` fails closed instead of silently passing.

The checks are local gates, not publication approval. A dependency change is
reviewed in the same pull request as its lockfile update.

## Formatting

```bash
pnpm exec prettier --check .
pnpm format            # writes formatting for the repository
```

Some inherited files in this seed are not yet Prettier-clean; the check reports
them. Do not reformat unrelated files in a focused change.

## Working with packages

- The workspace glob is `packages/*` plus `apps/docs`. Each package has a
  `package.json`, a `tsconfig.json`, and a source entrypoint under `src/`.
- `apps/docs` is the public documentation site. Its MDX pages live under
  `apps/docs/content/docs` and `apps/docs/content/design`. The docs app has no
  auth, wiki, changelog, or deployment workflow inputs.
- Packages are consumed from source. The `build` scripts for source-only
  packages print a noop message; packages that emit output use tsup.
- Workspace dependencies use `workspace:*` and resolve only to packages in this
  repository.
- Every package manifest keeps `"license": "Apache-2.0"` and `"private": true`.
- New source files follow [`CONVENTIONS.md`](../CONVENTIONS.md). Tests live
  beside the source (`src/*.test.ts`) or under `test/`.

Dependency changes should use the pinned pnpm version:

```bash
pnpm install
pnpm license:check
```

After a dependency change, refresh the inventory with
`pnpm licenses list --json` and update [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).
Binary and media assets must be added to
`config/publication/asset-provenance.yaml` with source and license before
`license:check` passes.

## Documentation and community

- [`README.md`](../README.md) — repository overview
- [`CONTRIBUTING.md`](../CONTRIBUTING.md) — contribution flow
- [`CONVENTIONS.md`](../CONVENTIONS.md) — code, comment, and UI rules
- [`DESIGN.md`](../DESIGN.md) — visual system
- [`docs/licensing.md`](licensing.md) — licensing and provenance review
- [`SECURITY.md`](../SECURITY.md) — private vulnerability reporting
