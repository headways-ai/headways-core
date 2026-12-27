import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execCommand, type CommandRunner } from './process-runner.js';

export type BackupOptions = {
  databaseUrl?: string;
  out: string;
  runner?: CommandRunner;
};

export async function verifyBackupChecksum(file: string): Promise<void> {
  const checksumPath = `${file}.sha256`;
  const expected = await readFile(checksumPath, 'utf8');
  const digest = createHash('sha256');
  await new Promise<void>((resolveStream, reject) => {
    createReadStream(file)
      .on('data', (chunk) => digest.update(chunk))
      .on('error', reject)
      .on('end', () => resolveStream());
  });
  const actual = digest.digest('hex');
  const recorded = expected.trim().split(/\s+/)[0];
  if (actual !== recorded) throw new Error(`backup checksum mismatch for ${file}`);
}

export async function backupPostgres(
  options: BackupOptions,
): Promise<{ out: string; bytes: number }> {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required to back up the database');
  const out = resolve(options.out);
  await mkdir(dirname(out), { recursive: true });
  await (options.runner ?? execCommand)('pg_dump', [
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    `--file=${out}`,
    `--dbname=${databaseUrl}`,
  ]);

  const digest = createHash('sha256');
  await new Promise<void>((resolveStream, reject) => {
    createReadStream(out)
      .on('data', (chunk) => digest.update(chunk))
      .on('error', reject)
      .on('end', () => resolveStream());
  });
  await writeFile(`${out}.sha256`, `${digest.digest('hex')}  ${basename(out)}\n`, 'utf8');
  const file = await stat(out);
  return { out, bytes: file.size };
}

async function main() {
  const outIndex = process.argv.indexOf('--out');
  const out = outIndex >= 0 ? process.argv[outIndex + 1] : undefined;
  if (!out) {
    console.error('Usage: backup.ts --out <customer-backup.dump>');
    process.exitCode = 1;
  } else {
    try {
      const result = await backupPostgres({ out });
      console.log(`backup complete: ${result.out} (${result.bytes} bytes)`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
