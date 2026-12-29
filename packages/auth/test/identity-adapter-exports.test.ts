import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as auth from '@headways/auth';

it('exports the reviewed receiver, trusted transport, and Prisma transaction port by package name', () => {
  expect(typeof auth.receiveIdentityAdapterRequestV1).toBe('function');
  expect(typeof auth.createIdentityAdapterWorkloadTransport).toBe('function');
  expect(typeof auth.createIdentityAdapterPrismaTransactionPort).toBe('function');
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { name?: string; exports?: Record<string, unknown> };
  expect(manifest.name).toBe('@headways/auth');
  expect(manifest.exports?.['.']).toBeDefined();
});
