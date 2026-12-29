import { serve } from '@hono/node-server';
import type { PrismaClient } from '@headways/db';
import { Hono } from 'hono';
import { createBootstrapClaimRoutes } from './bootstrap/claim.js';
import type { BootstrapClaimApiConfig } from './bootstrap/config.js';
import {
  CONTROL_PLANE_BASE_PATH,
  createControlPlaneRoutes,
  createPrismaCapabilitiesReader,
} from './capabilities.js';
import type { ControlPlaneApiConfig } from './config.js';
import {
  verifyGoogleControlPlaneIdToken,
  type ControlPlaneIdTokenVerifier,
} from './control-plane-auth.js';
import { createHealthRoutes } from './health.js';

export type CoreApiAppOptions = {
  prisma: PrismaClient;
  controlPlane: ControlPlaneApiConfig;
  verifyWorkloadIdentity?: ControlPlaneIdTokenVerifier;
  bootstrapClaim?: BootstrapClaimApiConfig;
};

export function createCoreApiApp(options: CoreApiAppOptions): Hono {
  const app = new Hono();
  const reader = createPrismaCapabilitiesReader(options.prisma);

  app.route(
    '/health',
    createHealthRoutes({
      checkDatabase: () => options.prisma.$queryRaw`SELECT 1`,
    }),
  );

  if (options.controlPlane.enabled) {
    app.route(
      CONTROL_PLANE_BASE_PATH,
      createControlPlaneRoutes({
        enabled: true,
        reader,
        organizationLimit: options.controlPlane.organizationLimit,
        audience: options.controlPlane.audience,
        expectedSender: options.controlPlane.sender,
        verifyWorkloadIdentity: options.verifyWorkloadIdentity ?? verifyGoogleControlPlaneIdToken,
      }),
    );
  } else {
    app.route(CONTROL_PLANE_BASE_PATH, createControlPlaneRoutes({ enabled: false }));
  }

  if (options.bootstrapClaim?.enabled) {
    app.route(
      '/v1/bootstrap',
      createBootstrapClaimRoutes({ prisma: options.prisma, config: options.bootstrapClaim }),
    );
  }

  return app;
}

export type CoreApiServerOptions = CoreApiAppOptions & {
  port: number;
  hostname?: string;
};

export function startCoreApiServer(options: CoreApiServerOptions) {
  const app = createCoreApiApp(options);
  const server = serve({
    fetch: app.fetch,
    port: options.port,
    ...(options.hostname === undefined ? {} : { hostname: options.hostname }),
  });
  return { app, server };
}
