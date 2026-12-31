# SPDX-License-Identifier: Apache-2.0
# Public-only Alpine Linux multi-stage Dockerfile for the apps/egress-gateway slice.
#
# NOTE: Per apps/egress-gateway/README.md, this directory is a source-only isolated
# TypeScript slice with no package.json, no pnpm workspace entry, no compiled build
# output, and no built-in process entrypoint. It imports only Node built-ins and
# relative leaves under packages/auth/src and packages/db/src.
#
# This image executes TypeScript directly using the workspace tsx loader installed
# under @headways/api (apps/api/node_modules/.bin/tsx) without modifying any manifest
# or lockfile. Deployments must override CMD with a launcher script that calls
# createCoreEgressGatewayServer (or createConnectProxy / createEgressForwarder).
#
# Build from the repository root:
#   docker build -f apps/egress-gateway/Dockerfile -t headways-core-egress-gateway:local .

FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.30.2 --activate

COPY . .

# Install frozen workspace dependencies to provide the tsx TypeScript loader from @headways/api.
RUN pnpm install --frozen-lockfile --ignore-scripts

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

COPY --from=builder --chown=node:node /app /app

USER node

EXPOSE 8080

CMD ["./apps/api/node_modules/.bin/tsx", "-e", "import('./apps/egress-gateway/src/server.ts').then(() => console.log('apps/egress-gateway source slice loaded via tsx (no built-in entrypoint; supply a deployment launcher command to listen).'))"]
