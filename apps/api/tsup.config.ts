import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

const dbClaimSource = fileURLToPath(
  new URL('../../packages/db/src/bootstrap-claim.ts', import.meta.url),
);
const deploymentBootstrapSource = fileURLToPath(
  new URL('../../packages/deployment-mode/src/bootstrap.ts', import.meta.url),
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
  noExternal: ['@headways/auth', '@headways/db', '@headways/deployment-mode'],
  esbuildPlugins: [
    {
      name: 'generated-prisma-client',
      setup(build) {
        build.onResolve({ filter: /^@headways\/db$/ }, (args) => {
          if (args.importer.includes('/apps/api/src/bootstrap/')) {
            return { path: dbClaimSource };
          }
          return { path: '@headways/db/schema', external: true };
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
