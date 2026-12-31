import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@headways/otel-schema': resolve(__dirname, '../../packages/otel-schema/src/index.ts'),
      '@headways/connector-anthropic': resolve(
        __dirname,
        '../../packages/connector-anthropic/src/index.ts',
      ),
      '@headways/connector-openai': resolve(
        __dirname,
        '../../packages/connector-openai/src/index.ts',
      ),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
  },
});
