import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  deserializeArchiveBundle,
  exportOrganizationArchive,
  serializeArchiveBundle,
  stageAndImportOrganizationArchive,
  TargetImportStore,
  verifyOrganizationArchive,
} from '../../packages/portable-archive/src/index.ts';
import type { MigrateOrganizationInputFile } from './migrate-organization.ts';

function parseFlag(argv: readonly string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  if (idx < 0 || idx + 1 >= argv.length) return undefined;
  return argv[idx + 1];
}

export async function runArchiveCli(argv: readonly string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const subcommand = argv[0];
  const archivePath = parseFlag(argv, '--archive');
  const organizationId = parseFlag(argv, '--organization-id');
  const inputPath = parseFlag(argv, '--input');
  const outPath = parseFlag(argv, '--out');
  const apply = argv.includes('--apply');

  if (!subcommand || !['export', 'verify', 'import', 'inspect'].includes(subcommand)) {
    return {
      exitCode: 1,
      stdout: '',
      stderr:
        'Usage: archive.ts <export|verify|import|inspect> [--organization-id <uuid>] [--input <snapshot.json>] [--archive <file.tgz>] [--out <file.tgz>] [--apply]',
    };
  }

  try {
    if (subcommand === 'export') {
      if (!organizationId || !inputPath || !outPath) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'export requires --organization-id, --input, and --out',
        };
      }
      const raw = JSON.parse(
        await readFile(resolve(inputPath), 'utf8'),
      ) as MigrateOrganizationInputFile;
      if (raw.organization.id !== organizationId) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `organization-id mismatch: flag "${organizationId}", input "${raw.organization.id}"`,
        };
      }
      const exported = exportOrganizationArchive({
        archiveId: raw.archiveId,
        organization: raw.organization,
        source: raw.source,
        createdAt: raw.createdAt,
        snapshot: {
          cutPoint: raw.snapshot.cutPoint,
          outboxWatermark: raw.snapshot.outboxWatermark,
          records: raw.snapshot.records,
          blobs: (raw.snapshot.blobs ?? []).map((b) => ({
            digest: b.digest,
            organizationId: b.organizationId,
            content: Buffer.from(b.contentBase64, 'base64'),
          })),
          crossOrgRelationships: raw.snapshot.crossOrgRelationships,
          sharedSecrets: raw.snapshot.sharedSecrets,
          ambiguousModels: raw.snapshot.ambiguousModels,
          platformDispositions: raw.snapshot.platformDispositions,
        },
      });
      await writeFile(resolve(outPath), serializeArchiveBundle(exported.bundle));
      return {
        exitCode: 0,
        stdout: `${JSON.stringify(
          {
            archiveId: exported.bundle.manifest.archiveId,
            organizationId,
            out: resolve(outPath),
            checksumsDigest: exported.bundle.manifest.checksumsDigest,
          },
          null,
          2,
        )}\n`,
        stderr: '',
      };
    }

    if (!archivePath) {
      return { exitCode: 1, stdout: '', stderr: `${subcommand} requires --archive <file.tgz>` };
    }
    const bytes = await readFile(resolve(archivePath));
    const bundle = deserializeArchiveBundle(bytes);

    if (subcommand === 'inspect') {
      return {
        exitCode: 0,
        stdout: `${JSON.stringify(
          {
            manifest: bundle.manifest,
            secretReferences: bundle.secretReferences,
            commercialState: bundle.commercialState,
          },
          null,
          2,
        )}\n`,
        stderr: '',
      };
    }

    if (subcommand === 'verify') {
      const result = verifyOrganizationArchive(bundle, {
        expectedOrganizationId: organizationId,
      });
      return {
        exitCode: result.ok ? 0 : 1,
        stdout: `${JSON.stringify(result, null, 2)}\n`,
        stderr: result.ok ? '' : result.errors.join('; '),
      };
    }

    // import (dry-run by default; --apply is explicit)
    const target = new TargetImportStore();
    const result = stageAndImportOrganizationArchive(bundle, target, {
      expectedOrganizationId: organizationId,
      apply,
    });
    return {
      exitCode: result.ok ? 0 : 1,
      stdout: `${JSON.stringify(result, null, 2)}\n`,
      stderr: result.ok ? '' : result.errors.join('; '),
    };
  } catch (error) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

async function main(): Promise<void> {
  const result = await runArchiveCli(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(`${result.stderr}\n`);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
