# Headways Core

[Headways](https://headways.ai) is a governed workspace where people and agents
work on the same team work: workstreams, skills, routines, knowledge, and
connectors. This repository is the open-source core of Headways. It is licensed
under [Apache-2.0](LICENSE).

## What is in this repository

The core seed currently contains the shared TypeScript packages, public
contracts, and reference deployment assets:

- **Shared packages** under [`packages/`](#packages)
- **Public documentation** under [`apps/docs/`](apps/docs): the product,
  operator, design-system, and contributor docs (Next.js + fumadocs)
- **Public contracts** under [`contracts/`](contracts): archive, control-plane,
  deployment, extension, and release contracts
- **Reference deployment** under [`deploy/`](deploy): the public Helm umbrella
  chart and reference GCP OpenTofu modules
- **Contract, acceptance, and deployment tests** under `tests/` and
  `deploy/tests/`

The web application, API, worker, agent runner, egress gateway, and ingest
service are not part of this seed yet. The repository therefore does not start
the full self-hosted product.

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
```

Build the public docs on their own with `pnpm --filter docs build`.

The boundary, license, and classification checks validate this checkout's
scope, dependency sources, license metadata, declared assets, and destination
classification. They need no monorepo, private registry, credentials, or
network access after the install.

Two package tests in this seed read schema files from `packages/db`, which is
not part of the seed yet. They fail until that package is added:
`packages/agent-permission` (`kb-schema.test.ts`,
`connection-consumers.test.ts`) and `packages/deployment-mode`
(`installation.test.ts`). The rest of the recursive suite passes:

```bash
pnpm -r --no-bail --workspace-concurrency=1 test
```

See [`docs/development.md`](docs/development.md) for the full local workflow.

## Packages

| Package                         | Purpose                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `@headways/agent-permission`    | SpiceDB-backed permission manifests, verdicts, and connection grants          |
| `@headways/config`              | Shared ESLint and TypeScript configuration                                    |
| `@headways/connector-adapters`  | Connector adapter SDK, standard provider adapters, and egress policies        |
| `@headways/connector-anthropic` | Customer-owned Anthropic compliance connector adapter                         |
| `@headways/connector-openai`    | Customer-owned OpenAI compliance connector adapter                            |
| `@headways/deployment-mode`     | Deployment mode, installation manifests, and bootstrap                        |
| `@headways/otel-emitter`        | OTLP emission, event registry, delivery, and mapping                          |
| `@headways/otel-schema`         | Versioned OpenTelemetry signal contracts                                      |
| `@headways/release-manifest`    | Typed and deterministic release manifest schema, generation, and verification |
| `@headways/sandbox-policy`      | Sandbox profiles, per-run policy, and lifecycle                               |
| `@repo/ui`                      | Shared design system (Radix UI, Tailwind CSS v4)                              |
| `@headways/url-guard`           | SSRF guard for outbound HTTP destinations                                     |
| `@headways/workspace-types`     | Workspace, event, extension, and feedback contracts                           |

## Contracts and deployment

[`contracts/`](contracts) holds the public JSON Schema and narrative contracts
for portable archives, the control plane, deployment installation, extensions,
and release manifests.

[`deploy/helm/headways`](deploy/helm/headways) is the public Helm umbrella chart.
[`deploy/terraform/gcp`](deploy/terraform/gcp) contains reference modules and a
reference environment. All inputs are variables; no environment, project, or
credential value is embedded.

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
