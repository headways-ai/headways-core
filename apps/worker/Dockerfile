# SPDX-License-Identifier: Apache-2.0
# Public-only Alpine Linux multi-stage Dockerfile for @headways/worker.
#
# NOTE: @headways/worker compiles to an inert, import-only ESM library artifact
# (apps/worker/dist/index.js). There is no built-in daemon, timer, or start script.
# Deployments must override CMD with a scheduler or operator entrypoint that
# imports apps/worker/dist/index.js (for example drainWebhookOutbox, drainOtelBatch,
# or createWorkerLoop) and supplies runtime configuration via environment / Secret.
#
# Build from the repository root:
#   docker build -f apps/worker/Dockerfile -t headways-core-worker:local .

FROM node:22-alpine AS builder
WORKDIR /app

# Target-only Prisma binary generation for Alpine Linux (musl, OpenSSL 3).
ENV PRISMA_CLI_BINARY_TARGETS=linux-musl-openssl-3.0.x

RUN corepack enable && corepack prepare pnpm@10.30.2 --activate

COPY . .

RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm --filter @headways/db build && pnpm --filter @headways/worker build

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PRISMA_CLI_BINARY_TARGETS=linux-musl-openssl-3.0.x

# Copy built workspace (dist/index.js, dist/index.d.ts, generated Prisma client, and runtime node_modules).
COPY --from=builder --chown=node:node /app /app

USER node

CMD ["node", "-e", "import('./apps/worker/dist/index.js').then(() => console.log('@headways/worker artifact loaded (import-only library module; supply a scheduler entrypoint command to execute).'))"]
