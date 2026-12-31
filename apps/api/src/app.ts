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
import {
  loadWebhookAdminApiConfig,
  type ControlPlaneApiConfig,
  type WebhookAdminApiConfig,
} from './config.js';
import {
  verifyGoogleControlPlaneIdToken,
  type ControlPlaneIdTokenVerifier,
} from './control-plane-auth.js';
import { createHealthRoutes } from './health.js';
import {
  loadIdentityReceiverApiConfig,
  type IdentityReceiverApiConfig,
} from './identity/config.js';
import { createIdentityReceiverRoutes, IDENTITY_RECEIVER_BASE_PATH } from './identity/routes.js';
import { createOrgAdminGuard } from './middleware/org-admin.js';
import {
  createOtelAdminRoutes,
  OTEL_ADMIN_BASE_PATH,
  type OtelAdminRoutesConfig,
} from './otel/routes.js';
import {
  createRunRuntimeRoutes,
  RUN_RUNTIME_BASE_PATH,
  type CoreRunRuntimeApiConfig,
} from './runs/routes.js';
import { createWebhookAdminRoutes, WEBHOOK_ADMIN_BASE_PATH } from './webhooks/routes.js';

export type CoreApiAppOptions = {
  prisma: PrismaClient;
  controlPlane: ControlPlaneApiConfig;
  verifyWorkloadIdentity?: ControlPlaneIdTokenVerifier;
  verifyIdentityReceiverToken?: ControlPlaneIdTokenVerifier;
  identityReceiver?: IdentityReceiverApiConfig;
  bootstrapClaim?: BootstrapClaimApiConfig;
  webhookAdmin?: WebhookAdminApiConfig;
  otelAdmin?: (OtelAdminRoutesConfig & { enabled: true }) | { enabled: false };
  runRuntime?: CoreRunRuntimeApiConfig;
};

export function createCoreApiApp(options: CoreApiAppOptions): Hono {
  // Treat trailing slashes as equivalent so `/v1/workspace/webhooks/` matches
  // the same admin routes as `/v1/workspace/webhooks`.
  const app = new Hono({ strict: false });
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

  const identityReceiver = options.identityReceiver ?? loadIdentityReceiverApiConfig(process.env);
  const verifyIdentityReceiverToken =
    options.verifyIdentityReceiverToken ?? options.verifyWorkloadIdentity;
  app.route(
    IDENTITY_RECEIVER_BASE_PATH,
    createIdentityReceiverRoutes({
      config: identityReceiver,
      prisma: options.prisma,
      ...(verifyIdentityReceiverToken === undefined
        ? {}
        : { verifyIdToken: verifyIdentityReceiverToken }),
    }),
  );

  const webhookAdmin = options.webhookAdmin ?? loadWebhookAdminApiConfig(process.env);
  if (webhookAdmin.enabled) {
    app.route(
      WEBHOOK_ADMIN_BASE_PATH,
      createWebhookAdminRoutes({
        prisma: options.prisma,
        orgAdmin: createOrgAdminGuard({
          prisma: options.prisma,
          baseURL: webhookAdmin.baseURL,
          secret: webhookAdmin.secret,
        }),
        capabilityGate: webhookAdmin.capabilityGate,
      }),
    );
  }

  if (options.runRuntime?.enabled) {
    app.route(RUN_RUNTIME_BASE_PATH, createRunRuntimeRoutes(options.runRuntime));
  }

  if (options.otelAdmin?.enabled) {
    app.route(
      OTEL_ADMIN_BASE_PATH,
      createOtelAdminRoutes({ prisma: options.prisma, config: options.otelAdmin }),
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
