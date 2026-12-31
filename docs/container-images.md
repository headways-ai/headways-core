# Container Images (Core)

Public-only, multi-stage Alpine Linux (`node:22-alpine`) Dockerfiles are provided
for all five Core runtime applications. Each Dockerfile runs its final stage as
the non-root `node` user (`uid=1000`), uses pinned `pnpm@10.30.2`, and contains
no private registries, cloud-provider URLs, enterprise packages, or inline
secrets.

## Image matrix

| App              | Dockerfile                                            | Packaging / Build                                                                     | Default `CMD` / Entrypoint Status                                                      | Prisma Target (`linux-musl-openssl-3.0.x`) |
| ---------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------ |
| `api`            | [`apps/api/Dockerfile`](../apps/api/Dockerfile)       | `pnpm --filter @headways/db build && pnpm --filter @headways/api build` (`dist/index.js`) | `node --enable-source-maps apps/api/dist/index.js` (serves HTTP on `PORT=8080`)        | Yes (target-only)                          |
| `web`            | [`apps/web/Dockerfile`](../apps/web/Dockerfile)       | `pnpm --filter @headways/db build && pnpm --filter @headways/web build` (`build/server/index.js`, `build/client/`) | `node apps/web/server/index.js` (serves HTTP on `PORT=3000`)                           | Yes (target-only)                          |
| `worker`         | [`apps/worker/Dockerfile`](../apps/worker/Dockerfile) | `pnpm --filter @headways/db build && pnpm --filter @headways/worker build` (`dist/index.js`, `dist/index.d.ts`) | **Import-only library module.** Default `CMD` loads the artifact and exits; override with a scheduler/operator command invoking `drainWebhookOutbox`, `drainOtelBatch`, or `createWorkerLoop`. | Yes (target-only)                          |
| `egress-gateway` | [`apps/egress-gateway/Dockerfile`](../apps/egress-gateway/Dockerfile) | Source-only isolated slice (no `package.json`, no compiled output). Uses workspace `tsx` from `@headways/api`. | **Source-only slice.** Default `CMD` loads `src/server.ts` via `tsx` and exits; override with a launcher calling `createCoreEgressGatewayServer`. | No                                         |
| `ingest`         | [`apps/ingest/Dockerfile`](../apps/ingest/Dockerfile) | `@headways/ingest` (`build` is a noop; consumed from TypeScript source). Uses workspace `tsx` from `@headways/api`. | **Source-only slice.** Default `CMD` loads `src/index.ts` via `tsx` and exits; override with a launcher calling `createCoreIngestServer` or `normalize`. | No                                         |

## Target-only Prisma binary target

The `api`, `web`, and `worker` Dockerfiles set:

```dockerfile
ENV PRISMA_CLI_BINARY_TARGETS=linux-musl-openssl-3.0.x
```

This matches the Alpine Linux (`musl`, OpenSSL 3) runtime verified in the
x86_64 qualification worklog and prevents generating or bundling host-native
(`darwin-*`, `debian-*`, or `windows-*`) Prisma engines into the container
image.

## Non-root runtime user

Every runtime stage copies files with `--chown=node:node` and sets `USER node`
before `CMD`. This aligns with the portable Helm charts' hardened
`podSecurityContext.runAsNonRoot: true` and `securityContext` defaults
(`allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`,
`capabilities.drop: ["ALL"]`).

## Local build example

Run builds from the `headways-core` repository root:

```sh
docker build -f apps/api/Dockerfile -t headways-core-api:local .
docker build -f apps/web/Dockerfile -t headways-core-web:local .
docker build -f apps/worker/Dockerfile -t headways-core-worker:local .
docker build -f apps/egress-gateway/Dockerfile -t headways-core-egress-gateway:local .
docker build -f apps/ingest/Dockerfile -t headways-core-ingest:local .
```

## Immutable digest deployment with Helm charts

The portable Helm charts under `deploy/helm/headways/charts/` require an
immutable `sha256` image digest and reject tag-only references:

```sh
helm template headways deploy/helm/headways \
  --set api.enabled=true \
  --set api.image.repository=<your-registry>/headways-core-api \
  --set api.image.digest=sha256:<64-hex-chars>
```

Supply runtime configuration and credentials through an existing Kubernetes
`Secret` referenced by `existingSecretName`; never bake secrets into image
layers or `ENV` instructions.

## Non-claims

- No container image has been built, signed, or pushed to a remote registry as
  part of adding these Dockerfiles.
- `apps/worker`, `apps/egress-gateway`, and `apps/ingest` do not ship built-in
  daemon/listener entrypoints in this slice; operators must supply a command
  that wires their exported modules and runtime configuration.
- This document does not claim chart installation, ingress/TLS termination,
  cloud workload-identity verification, backup/restore, or cluster deployment
  qualification.
