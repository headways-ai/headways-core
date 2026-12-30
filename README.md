# Headways Core

[Headways](https://headways.ai) is a governed workspace where people and agents
work on the same team work: workstreams, skills, routines, knowledge, and
connectors. This repository is the open-source core of Headways. It is licensed
under [Apache-2.0](LICENSE).

## What is in this repository

This repository contains the open-source Core runtime slices, shared TypeScript
packages, public contracts, and reference deployment assets of Headways:

- **Applications** under [`apps/`](apps):
  - [`apps/api`](apps/api) — bounded Core API runtime: read-only control-plane
    capabilities route, first-owner bootstrap claim redemption, and health probes
  - [`apps/web`](apps/web) — stock Web auth runtime (Better Auth local sign-in,
    session handling, and health) and its request boundary; not the full product UI
  - [`apps/worker`](apps/worker) — explicitly invoked webhook outbox drain and
    compiled artifact; no wired producer or scheduler
  - [`apps/ingest`](apps/ingest) — pure Claude Code/Cowork OTEL and ChatGPT
    Enterprise compliance normalizer modules; no HTTP, database, workflow, or
    storage runtime
  - [`apps/docs`](apps/docs) — public product, operator, design-system, and
    contributor docs (Next.js + fumadocs)
  - [`apps/agent-runner`](apps/agent-runner) — bounded source-only
    broker-protocol and single `list_routines` tool-turn slice; it has no package
    manifest, is not in the pnpm workspace, and is not the full agent runner
- **Shared packages** under [`packages/`](#packages)
- **Public contracts** under [`contracts/`](contracts): archive, control-plane,
  deployment, extension, and release contracts
- **Reference deployment** under [`deploy/`](deploy): the public Helm umbrella
  chart, with optional `api`, `web`, `pgcat`, and `ingest` charts disabled by
  default, and reference GCP OpenTofu modules
- **Contract, acceptance, and deployment tests** under [`tests/`](tests),
  `deploy/tests/`, and the app and package suites
- **Repository checks** under [`scripts/`](scripts): boundary, licensing,
  destination classification, docs assets, and public-context reconciliation

The repository does not yet run the full self-hosted product. See
[Qualification status](#qualification-status).

## Qualification status

T202 remains open. This repository contains independently reviewed local slices,
not a qualified release.

Qualified locally, within bounded scopes:

- the fresh PostgreSQL schema/migration baseline and first-owner bootstrap claim
  transaction;
- stock Web sign-in and MFA with the hosted adapter absent, the compiled API
  capabilities route, and bootstrap claim redemption through a real Web session;
- the compiled worker outbox drain, configurable decisions client, webhook emitter
  signing/delivery, authorization and SpiceDB schema, ingest normalizers, hosted
  identity receiver, messaging contracts, and offline Helm renders of the
  portable charts.

Still unqualified for T202:

- **Linux/OCI qualification** — no clean Linux build or container runtime has
  passed. The recorded x86_64 preflight stopped before build: the offline pnpm
  store lacked required packages, target-native Prisma engines were unavailable,
  and no Node base image was present. No image or digest has been published.
- **Full runner, model broker, and egress** — only the bounded source slice in
  `apps/agent-runner` exists; there is no agent loop, tool host, sandbox launcher,
  MCP host, persistent session, model-broker service, or egress gateway, and no
  proprietary SDK is used.
- **Full product routes and scheduler** — the API exposes only capabilities,
  bootstrap claim, and health; Web exposes only auth and health routes; the worker
  has no scheduler and no end-to-end producer/outbox acceptance; ingest has no
  HTTP, DBOS, or GCS service runtime.
- **Release manifest** — `@headways/release-manifest` and the release contract
  provide schema and tooling only; there is no generated or signed release
  manifest and no published image digests.
- **Publication and release gates** — the publication scan reconciliation,
  provenance, and dependency-license clearance are not complete.

See [`docs/development.md`](docs/development.md) for the local workflow and
slice-level limits.

## Requirements

- Node.js 22
- pnpm 10.30.2 (`corepack enable` installs the version pinned by `packageManager`)
- OpenTofu 1.11 or newer for the Terraform validation

## Getting started

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm type-check
pnpm lint
pnpm test
pnpm boundary:check
pnpm license:check
pnpm classification:check
pnpm docs-assets:check
pnpm public-context:check
```

Build the public docs on their own with `pnpm --filter docs build`.

The boundary, license, classification, docs-asset, and public-context checks
validate this checkout's scope, dependency sources, license metadata, declared
assets, destination classification, docs asset references, and reviewed public
contexts. They need no monorepo, private registry, credentials, or network access
after the install.

The shipping database assets live in `packages/db`: the Prisma schema and
migration chain under `packages/db/prisma/` and the authorization schema at
`packages/db/spicedb/schema.zed`. The deployment-mode and agent-permission schema
tests read those files directly; live SpiceDB round-trip tests are skipped unless
`SPICEDB_ENDPOINT` and `SPICEDB_TOKEN` point at an isolated, disposable instance.
Use the recursive runner for the full package result:

```bash
pnpm -r --no-bail --workspace-concurrency=1 test
```

See [`docs/development.md`](docs/development.md) for the full local workflow.

## Packages

Every directory under `packages/` is listed below. All are workspace packages
except `packages/portable-archive/`, which currently contains only its README.

| Package or directory            | Purpose                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `@headways/agent-permission`    | SpiceDB-backed permission manifests, verdicts, and connection grants                                                                 |
| `@headways/auth`                | Better Auth local sign-in composition and hosted identity adapter trust, receiver, transport, and Prisma helpers                     |
| `@headways/config`              | Shared ESLint and TypeScript configuration                                                                                           |
| `@headways/connector-adapters`  | Connector adapter SDK, standard provider adapters, and egress policies                                                               |
| `@headways/connector-anthropic` | Customer-owned Anthropic compliance connector adapter                                                                                |
| `@headways/connector-openai`    | Customer-owned OpenAI compliance connector adapter                                                                                   |
| `@headways/db`                  | Prisma schema, migrations, generated client, bootstrap-claim transaction, and SpiceDB authorization schema                           |
| `@headways/decisions-client`    | Operator-configured semantic relevance adapter for source evaluation, with explicit provider settings and no environment fallback    |
| `@headways/deployment-mode`     | Deployment mode, installation manifests, and bootstrap                                                                               |
| `@headways/messaging`           | Provider-neutral messaging contracts and pure logic for inbound messages, bindings, routing, delivery, notices, setup, and telemetry |
| `@headways/otel-emitter`        | OTLP emission, event registry, delivery, and mapping                                                                                 |
| `@headways/otel-schema`         | Versioned OpenTelemetry signal contracts                                                                                             |
| `packages/portable-archive`     | Portable organization archive operator runbook and compatibility rules; README only, with no package manifest                        |
| `@headways/release-manifest`    | Typed and deterministic release manifest schema, generation, and verification                                                        |
| `@headways/sandbox-policy`      | Sandbox profiles, per-run policy, and lifecycle                                                                                      |
| `@repo/ui`                      | Shared design system (Radix UI, Tailwind CSS v4)                                                                                     |
| `@headways/url-guard`           | SSRF guard for outbound HTTP destinations                                                                                            |
| `@headways/webhook-emitter`     | Run-status webhook event catalog, Standard-Webhooks v1 signing/verification, and guarded delivery                                    |
| `@headways/workspace-types`     | Workspace, event, extension, and feedback contracts                                                                                  |

## Contracts and deployment

[`contracts/`](contracts) holds the public JSON Schema and narrative contracts
for portable archives, the control plane, deployment installation, extensions,
and release manifests.

[`deploy/helm/headways`](deploy/helm/headways) is the public Helm umbrella chart.
Its `api`, `web`, `pgcat`, and `ingest` charts are optional and disabled by
default. [`deploy/terraform/gcp`](deploy/terraform/gcp) contains reference modules
and a reference environment. All inputs are variables; no environment, project,
or credential value is embedded.

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md), [`CONVENTIONS.md`](CONVENTIONS.md),
and [`AGENTS.md`](AGENTS.md) before opening a change. Participate under the
[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). Report vulnerabilities through
[`SECURITY.md`](SECURITY.md); community support is described in
[`SUPPORT.md`](SUPPORT.md).

## License

The source in this repository is licensed under the
[Apache License, Version 2.0](LICENSE). The MIT copyright and permission notice
from the pinned source snapshot is preserved verbatim in
[`LICENSE-MIT`](LICENSE-MIT). See [`NOTICE`](NOTICE) for attribution and
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for the dependency license
inventory. The Headways name and marks are governed by
[`TRADEMARKS.md`](TRADEMARKS.md).
