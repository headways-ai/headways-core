# SPDX-License-Identifier: Apache-2.0
# Public-only Alpine Linux multi-stage Dockerfile for @headways/web.
# Build from the repository root:
#   docker build -f apps/web/Dockerfile -t headways-core-web:local .

FROM node:22-alpine AS builder
WORKDIR /app

# Target-only Prisma binary generation for Alpine Linux (musl, OpenSSL 3).
ENV PRISMA_CLI_BINARY_TARGETS=linux-musl-openssl-3.0.x

RUN corepack enable && corepack prepare pnpm@10.30.2 --activate

COPY . .

RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm --filter @headways/db build && pnpm --filter @headways/web build

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    PRISMA_CLI_BINARY_TARGETS=linux-musl-openssl-3.0.x

# Copy built workspace (build/server/index.js, build/client/, generated Prisma client, and runtime node_modules).
COPY --from=builder --chown=node:node /app /app

USER node

EXPOSE 3000

CMD ["node", "apps/web/server/index.js"]
