import { PrismaClient } from '@headways/db';
import { serve } from '@hono/node-server';
import { createCoreApiApp } from './app.js';
import { loadBootstrapClaimApiConfig, resolveCoreApiBindHost } from './bootstrap/config.js';
import { loadControlPlaneApiConfig } from './config.js';

const rawPort = process.env.PORT?.trim();
// The portable chart forwards containerPort 8080 and both probes; PORT still overrides.
const port = rawPort ? Number(rawPort) : 8080;
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error('[headways/api] invalid PORT');
  process.exit(1);
}

let controlPlane;
try {
  controlPlane = loadControlPlaneApiConfig(process.env);
} catch (error) {
  console.error(
    '[headways/api] invalid control-plane API configuration:',
    error instanceof Error ? error.message : 'unknown error',
  );
  process.exit(1);
}

let bootstrapClaim;
try {
  bootstrapClaim = loadBootstrapClaimApiConfig(process.env);
} catch (error) {
  console.error(
    '[headways/api] invalid bootstrap claim configuration:',
    error instanceof Error ? error.message : 'unknown error',
  );
  process.exit(1);
}

const prisma = new PrismaClient();
const app = createCoreApiApp({ prisma, controlPlane, bootstrapClaim });
const hostname = resolveCoreApiBindHost(process.env);

const server = serve({ fetch: app.fetch, port, ...(hostname ? { hostname } : {}) }, (info) => {
  console.info(`[headways/api] listening on http://localhost:${info.port}`);
});

let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[headways/api] received ${signal}, shutting down`);
  server.close();
  await prisma.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
