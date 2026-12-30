# Local development

This repository is a pnpm workspace and Turborepo monorepo for the open-source
Core applications, shared packages, contracts, and reference deployment assets of
Headways.

## Status and limits

T202 remains open. The workspace builds and tests bounded local slices, not a
qualified release. Still unqualified for T202:

- **Linux/OCI qualification** — no clean Linux build or container runtime has
  passed. The recorded x86_64 preflight stopped before build because the offline
  pnpm store lacked required packages, target-native Prisma engines were
  unavailable, and no Node base image was present. No image or digest is
  published.
- **Full runner, model broker, and egress** — `apps/agent-runner` holds only the
  bounded broker-protocol and single `list_routines` tool-turn source slice;
  there is no agent loop, tool host, sandbox launcher, MCP host, persistent
  session, model-broker service, or egress gateway, and no proprietary SDK is used.
- **Full product routes and scheduler** — the API exposes only capabilities,
  bootstrap claim, and health; Web exposes only auth and health routes; the worker
  has no scheduler or end-to-end producer/outbox acceptance; ingest has no HTTP,
  DBOS, or GCS service runtime.
- **Release manifest** — `@headways/release-manifest` and the release contract
  provide schema and tooling only; no generated or signed release manifest or
  published image digest exists.
- **Publication and release gates** — publication scan reconciliation, provenance,
  and dependency-license clearance are not complete.

The runtime app and slice READMEs record their own limits; do not treat a passing
local check as full runtime or release qualification.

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

`pnpm test` runs the workspace `test` scripts through Turborepo.
`apps/agent-runner` is outside the workspace, so its two test files run with
`pnpm exec vitest` (see [Focused runs](#focused-runs)).

### Database schema checks and database-backed tests

The shipping database assets live in `packages/db`: the Prisma schema and
migration chain under `packages/db/prisma/`, the generated Prisma client exported
as `@headways/db/schema`, and the SpiceDB authorization schema at
`packages/db/spicedb/schema.zed`. `pnpm --filter @headways/db db:generate` builds
the client; the `db` test, type-check, and API/worker build scripts run it
automatically. Run `db:generate` (or `pnpm build`) once before database-backed or
acceptance tests.

The `packages/deployment-mode` installation test reads the real Prisma schema and
bootstrap migrations, and the `packages/agent-permission` tests read
`spicedb/schema.zed`. Live SpiceDB schema round-trip tests run only when
`SPICEDB_ENDPOINT` and `SPICEDB_TOKEN` are set (with `SPICEDB_INSECURE=1` for a
plaintext loopback instance); otherwise they are skipped. Run them only against an
isolated, disposable SpiceDB instance. They write the schema and test
relationships; never point them at an existing instance.

Database-backed acceptance proofs are opt-in. Each `test:acceptance`,
`test:artifact`, and `test:acceptance:*` script starts and removes its own
disposable local PostgreSQL container, refuses remote Docker selectors, and
rejects inherited DSNs. Examples:

```bash
pnpm --filter @headways/db test:acceptance
pnpm --filter @headways/auth test:acceptance:local-signin
pnpm --filter @headways/api test:acceptance
pnpm --filter @headways/web test:acceptance:web-auth
pnpm --filter @headways/worker test:acceptance
```

### Focused runs

```bash
# Public documentation build and type-check
pnpm --filter docs build
pnpm --filter docs type-check

# Application unit tests and type-checks
pnpm --filter @headways/api test
pnpm --filter @headways/ingest test
pnpm --filter @headways/web type-check
pnpm --filter @headways/worker test
pnpm --filter @headways/db test

# Bounded agent-runner source slice (not in the pnpm workspace)
pnpm exec vitest run \
  apps/agent-runner/src/open-broker-protocol.test.ts \
  apps/agent-runner/src/open-runner-tool-turn.test.ts

# Contract and acceptance tests
pnpm exec vitest run tests/contracts tests/acceptance

# Deployment tests (Helm render, installation example, recovery scripts, smoke runner)
pnpm exec vitest run deploy/tests/helm-render.test.ts deploy/tests/installation-example.test.ts deploy/tests/recovery-scripts.test.ts deploy/tests/smoke-runner.test.ts

# Portable chart tests (require Helm)
pnpm exec vitest run deploy/tests/api-chart.test.ts deploy/tests/web-chart.test.ts deploy/tests/pgcat-chart.test.ts deploy/tests/ingest-chart.test.ts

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

pnpm public-context:check  # reviewed public-context occurrences against the frozen scanner report
pnpm public-context:test   # command-level tests for the public-context check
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

- The workspace glob is `packages/*` plus `apps/api`, `apps/docs`, `apps/ingest`,
  `apps/web`, and `apps/worker`. `apps/agent-runner` is a source-only isolated
  slice outside the pnpm workspace and has no package manifest.
- See [`README.md`](../README.md#packages) for all nineteen `packages/`
  directories and their purposes.
- `packages/portable-archive` currently contains only its README and is not a
  workspace package.
- `apps/docs` is the public documentation site. Its MDX pages live under
  `apps/docs/content/docs` and `apps/docs/content/design`. The docs app has no
  auth, wiki, changelog, or deployment workflow inputs.
- `apps/api`, `apps/web`, `apps/worker`, and `apps/ingest` are bounded runtime
  slices. `apps/web` serves only the stock Better Auth routes and a health route;
  the API, worker, and ingest apps have READMEs with their routes and limits.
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
