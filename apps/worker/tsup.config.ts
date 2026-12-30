import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: false,
  shims: false,
  banner: {
    js: "import { createRequire as __workerCreateRequire } from 'node:module'; const require = __workerCreateRequire(import.meta.url);",
  },
  dts: {
    compilerOptions: {
      ignoreDeprecations: '6.0',
    },
  },
  noExternal: [
    '@headways/db/webhook-credentials',
    '@headways/webhook-emitter',
    '@headways/url-guard',
    'undici',
  ],
});
