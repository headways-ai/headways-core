import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // Inline react-shiki so Vite processes its `import './style.css'`. Left
    // externalized, Node's ESM loader throws "Unknown file extension .css".
    server: { deps: { inline: [/react-shiki/] } },
  },
});
