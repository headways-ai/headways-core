# SPDX-License-Identifier: Apache-2.0
# Public-only Alpine Linux multi-stage Dockerfile for @headways/ingest.
#
# NOTE: Per apps/ingest/package.json and apps/ingest/README.md, the @headways/ingest
# build script is a noop and the normalizer/HTTP server slice is consumed from
# TypeScript source. There is no built-in process listener entrypoint.
#
# This image runs TypeScript directly using the workspace tsx loader installed under
# @headways/api (apps/api/node_modules/.bin/tsx) without modifying any manifest or
# lockfile. Deployments must override CMD with a launcher script that invokes
# createCoreIngestServer or normalize with explicit auth/readiness wiring.
#
# Build from the repository root:
#   docker build -f apps/ingest/Dockerfile -t headways-core-ingest:local .

FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.30.2 --activate

COPY . .

RUN pnpm install --frozen-lockfile --ignore-scripts

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

COPY --from=builder --chown=node:node /app /app

USER node

EXPOSE 8080

CMD ["./apps/api/node_modules/.bin/tsx", "-e", "import('./apps/ingest/src/index.ts').then(() => console.log('@headways/ingest source slice loaded via tsx (build is a noop; supply a deployment launcher command to listen).'))"]
