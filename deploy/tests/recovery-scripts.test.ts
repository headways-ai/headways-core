import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { backupPostgres, verifyBackupChecksum } from '../scripts/backup.js';
import { restorePostgres } from '../scripts/restore.js';
import { helmRollbackArgs, helmUpgradeArgs, runUpgrade } from '../scripts/upgrade.js';

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function tempFile() {
  const directory = await mkdtemp(join(tmpdir(), 'headways-backup-'));
  temporary.push(directory);
  return join(directory, 'backup.dump');
}

describe('customer-operated backup and restore', () => {
  test('writes a pg_dump archive and a verifiable sha256 checksum', async () => {
    const out = await tempFile();
    let captured: string[] = [];
    const result = await backupPostgres({
      databaseUrl: 'postgresql://customer@example.test/headways',
      out,
      runner: async (_file, args) => {
        captured = args;
        await writeFile(out, 'customer-backup');
      },
    });
    expect(result.bytes).toBe('customer-backup'.length);
    expect(captured).toEqual(
      expect.arrayContaining([
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        `--dbname=postgresql://customer@example.test/headways`,
      ]),
    );
    expect(await readFile(`${out}.sha256`, 'utf8')).toContain(
      createHash('sha256').update('customer-backup').digest('hex'),
    );
    await expect(verifyBackupChecksum(out)).resolves.toBeUndefined();
  });

  test('rejects a tampered archive and requires explicit restore confirmation', async () => {
    const out = await tempFile();
    await backupPostgres({
      databaseUrl: 'postgresql://customer@example.test/headways',
      out,
      runner: async (_file, args) => {
        expect(args).toContain('--format=custom');
        await writeFile(out, 'customer-backup');
      },
    });
    const calls: string[][] = [];
    const restore = {
      databaseUrl: 'postgresql://customer@example.test/headways',
      input: out,
      confirm: true,
      runner: async (_file: string, args: string[]) => {
        calls.push(args);
      },
    };
    await expect(restorePostgres({ ...restore, confirm: false })).rejects.toThrow('--confirm');
    await restorePostgres(restore);
    expect(calls[0]).toEqual(
      expect.arrayContaining([
        '--clean',
        '--if-exists',
        '--no-owner',
        '--no-privileges',
        '--single-transaction',
        `--dbname=postgresql://customer@example.test/headways`,
      ]),
    );
    await writeFile(out, 'tampered');
    await expect(restorePostgres(restore)).rejects.toThrow('checksum mismatch');
  });
});

describe('upgrade recovery', () => {
  test('accepts a healthy upgrade without rollback', async () => {
    const calls: string[] = [];
    const result = await runUpgrade({
      upgrade: async () => calls.push('upgrade'),
      health: async () => {
        calls.push('health');
        return { ok: true };
      },
      rollback: async () => calls.push('rollback'),
    });
    expect(result).toEqual({ status: 'upgraded' });
    expect(calls).toEqual(['upgrade', 'health']);
  });

  test('rolls back after a failed post-upgrade health check and verifies health', async () => {
    const calls: string[] = [];
    let checks = 0;
    const result = await runUpgrade({
      upgrade: async () => calls.push('upgrade'),
      health: async () => {
        checks += 1;
        calls.push(`health:${checks}`);
        return { ok: checks > 1 };
      },
      rollback: async () => calls.push('rollback'),
    });
    expect(result).toEqual({ status: 'rolled-back', after: 'health' });
    expect(calls).toEqual(['upgrade', 'health:1', 'rollback', 'health:2']);
  });

  test('rolls back after the upgrade command fails', async () => {
    const calls: string[] = [];
    const result = await runUpgrade({
      upgrade: async () => {
        calls.push('upgrade');
        throw new Error('helm failed');
      },
      health: async () => {
        calls.push('health');
        return { ok: true };
      },
      rollback: async () => calls.push('rollback'),
    });
    expect(result).toEqual({ status: 'rolled-back', after: 'upgrade' });
    expect(calls).toEqual(['upgrade', 'rollback']);
  });

  test('reports a failed rollback when the rolled-back release is still unhealthy', async () => {
    const result = await runUpgrade({
      upgrade: async () => {},
      health: async () => ({ ok: false }),
      rollback: async () => {},
    });
    expect(result).toEqual({ status: 'failed', after: 'rollback-health' });
    expect(
      helmUpgradeArgs({ release: 'headways', namespace: 'headways', chart: './chart' }),
    ).toEqual(['upgrade', '--install', 'headways', './chart', '--namespace', 'headways', '--wait']);
    expect(helmRollbackArgs({ release: 'headways', namespace: 'headways' })).toEqual([
      'rollback',
      'headways',
      '--namespace',
      'headways',
      '--wait',
    ]);
  });
});
