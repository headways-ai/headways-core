import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

const dbClaimSource = fileURLToPath(
  new URL('../../packages/db/src/bootstrap-claim.ts', import.meta.url),
);
const dbWebhookEndpointsSource = fileURLToPath(
  new URL('../../packages/db/src/webhook-endpoints.ts', import.meta.url),
);
const dbOtelConfigSource = fileURLToPath(
  new URL('../../packages/db/src/otel-config.ts', import.meta.url),
);
const deploymentBootstrapSource = fileURLToPath(
  new URL('../../packages/deployment-mode/src/bootstrap.ts', import.meta.url),
);
const webhookCatalogSource = fileURLToPath(
  new URL('../../packages/webhook-emitter/src/catalog.ts', import.meta.url),
);

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: false,
  shims: false,
  noExternal: [
    '@headways/auth',
    '@headways/db',
    '@headways/deployment-mode',
    '@headways/url-guard',
    '@headways/webhook-emitter',
  ],
  esbuildPlugins: [
    {
      name: 'generated-prisma-client',
      setup(build) {
        build.onResolve({ filter: /^@headways\/db$/ }, (args) => {
          if (args.importer.includes('/apps/api/src/bootstrap/')) {
            return { path: dbClaimSource };
          }
          if (args.importer.includes('/apps/api/src/webhooks/')) {
            return { path: dbWebhookEndpointsSource };
          }
          if (args.importer.includes('/apps/api/src/otel/')) {
            return { path: dbOtelConfigSource };
          }
          // The identity receiver route uses the generated Prisma client
          // through its schema entry. Keep that generated client external in
          // the compiled artifact instead of embedding it in the bundle.
          if (args.importer.includes('/apps/api/src/identity/')) {
            return { path: '@headways/db/schema', external: true };
          }
          return { path: '@headways/db/schema', external: true };
        });
        build.onResolve({ filter: /^@headways\/db\/schema$/ }, () => ({
          path: '@headways/db/schema',
          external: true,
        }));
        build.onResolve({ filter: /^@headways\/webhook-emitter$/ }, (args) => {
          if (args.importer.includes('/apps/api/src/webhooks/')) {
            return { path: webhookCatalogSource };
          }
          return undefined;
        });
        build.onResolve({ filter: /^@headways\/deployment-mode$/ }, (args) => {
          if (args.importer.includes('/packages/db/src/bootstrap-claim.ts')) {
            return { path: deploymentBootstrapSource };
          }
          return { path: '@headways/deployment-mode', external: true };
        });
      },
    },
  ],
});
