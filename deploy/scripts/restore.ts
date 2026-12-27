import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { execCommand, type CommandRunner } from './process-runner.js';

export type RestoreOptions = {
  databaseUrl?: string;
  input: string;
  confirm: boolean;
  runner?: CommandRunner;
};

async function verifyChecksum(input: string): Promise<void> {
  const checksumFile = `${input}.sha256`;
  try {
    await access(checksumFile);
  } catch {
    throw new Error(`backup checksum is required: ${checksumFile}`);
  }
  const recorded = (await readFile(checksumFile, 'utf8')).trim().split(/\s+/)[0];
  const digest = createHash('sha256');
  await new Promise<void>((resolveStream, reject) => {
    createReadStream(input)
      .on('data', (chunk) => digest.update(chunk))
      .on('error', reject)
      .on('end', () => resolveStream());
  });
  if (digest.digest('hex') !== recorded) {
    throw new Error(`backup checksum mismatch for ${input}`);
  }
}

export async function restorePostgres(options: RestoreOptions): Promise<{ input: string }> {
  if (!options.confirm) {
    throw new Error('restore requires --confirm; this replaces the target database contents');
  }
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required to restore the database');
  const input = resolve(options.input);
  await verifyChecksum(input);
  await (options.runner ?? execCommand)('pg_restore', [
    '--clean',
    '--if-exists',
    '--no-owner',
    '--no-privileges',
    '--single-transaction',
    `--dbname=${databaseUrl}`,
    input,
  ]);
  return { input };
}

async function main() {
  const inputIndex = process.argv.indexOf('--input');
  const input = inputIndex >= 0 ? process.argv[inputIndex + 1] : undefined;
  const confirm = process.argv.includes('--confirm');
  if (!input) {
    console.error('Usage: restore.ts --input <customer-backup.dump> --confirm');
    process.exitCode = 1;
  } else {
    try {
      const result = await restorePostgres({ input, confirm });
      console.log(`restore complete: ${result.input}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
