import { spawnSync } from 'node:child_process';

const result = spawnSync('prisma', ['generate'], {
  env: {
    ...process.env,
    DATABASE_URL: 'postgresql://prisma_generate:unused@127.0.0.1:1/prisma_generate',
  },
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
