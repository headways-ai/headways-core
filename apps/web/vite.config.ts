import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: '#app', replacement: resolve(here, 'app') },
      { find: '#server', replacement: resolve(here, 'server') },
    ],
    dedupe: ['react', 'react-dom'],
  },
  ssr: {
    external: ['@headways/db/schema'],
  },
  plugins: [reactRouter()],
});
