import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { backupPostgres } from '../../deploy/scripts/backup.js';
import { restorePostgres } from '../../deploy/scripts/restore.js';

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe('customer-operated backup and restore acceptance', () => {
  test('restores a customer-owned snapshot after a clean target is verified', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'headways-acceptance-backup-'));
    temporary.push(directory);
    const dump = join(directory, 'customer.dump');
    const source = { organization: 'customer-org', rows: [{ id: 'one', value: 'kept' }] };
    let target: typeof source | null = null;

    await backupPostgres({
      databaseUrl: 'postgresql://customer@example.test/headways',
      out: dump,
      runner: async (_file, args) => {
        expect(args).toContain('--format=custom');
        await writeFile(dump, JSON.stringify(source));
      },
    });

    source.rows[0]!.value = 'changed-after-backup';
    await restorePostgres({
      databaseUrl: 'postgresql://customer@example.test/headways',
      input: dump,
      confirm: true,
      runner: async (_file, args) => {
        expect(args).toContain('--single-transaction');
        target = JSON.parse(await readFile(dump, 'utf8')) as typeof source;
      },
    });

    expect(target).toEqual({ organization: 'customer-org', rows: [{ id: 'one', value: 'kept' }] });
  });

  test('does not restore without confirmation or after archive tampering', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'headways-acceptance-backup-'));
    temporary.push(directory);
    const dump = join(directory, 'customer.dump');
    await backupPostgres({
      databaseUrl: 'postgresql://customer@example.test/headways',
      out: dump,
      runner: async (_file, _args) => {
        await writeFile(dump, 'snapshot');
      },
    });
    let restored = false;
    const options = {
      databaseUrl: 'postgresql://customer@example.test/headways',
      input: dump,
      confirm: false,
      runner: async () => {
        restored = true;
      },
    };
    await expect(restorePostgres(options)).rejects.toThrow('--confirm');
    expect(restored).toBe(false);
    await writeFile(dump, 'tampered');
    await expect(restorePostgres({ ...options, confirm: true })).rejects.toThrow(
      'checksum mismatch',
    );
    expect(restored).toBe(false);
  });
});
