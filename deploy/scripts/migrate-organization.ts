import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  exportOrganizationArchive,
  runSelectedOrganizationPreflight,
  serializeArchiveBundle,
  type ArchiveOrganization,
  type ArchiveSource,
  type ExtractionSourceSnapshot,
} from '../../packages/portable-archive/src/index.ts';

export type MigrateOrganizationInputFile = {
  readonly organization: ArchiveOrganization;
  readonly source: ArchiveSource;
  readonly archiveId: string;
  readonly createdAt: string;
  readonly snapshot: {
    readonly cutPoint: string;
    readonly outboxWatermark: string;
    readonly records: ExtractionSourceSnapshot['records'];
    readonly blobs: Array<{ digest: string; organizationId: string; contentBase64: string }>;
    readonly crossOrgRelationships?: ExtractionSourceSnapshot['crossOrgRelationships'];
    readonly sharedSecrets?: ExtractionSourceSnapshot['sharedSecrets'];
    readonly ambiguousModels?: ExtractionSourceSnapshot['ambiguousModels'];
    readonly platformDispositions?: ExtractionSourceSnapshot['platformDispositions'];
  };
};

function parseFlag(argv: readonly string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  if (idx < 0 || idx + 1 >= argv.length) return undefined;
  return argv[idx + 1];
}

function toSnapshot(raw: MigrateOrganizationInputFile['snapshot']): ExtractionSourceSnapshot {
  return {
    cutPoint: raw.cutPoint,
    outboxWatermark: raw.outboxWatermark,
    records: raw.records,
    blobs: (raw.blobs ?? []).map((b) => ({
      digest: b.digest,
      organizationId: b.organizationId,
      content: Buffer.from(b.contentBase64, 'base64'),
    })),
    crossOrgRelationships: raw.crossOrgRelationships,
    sharedSecrets: raw.sharedSecrets,
    ambiguousModels: raw.ambiguousModels,
    platformDispositions: raw.platformDispositions,
  };
}

export async function runMigrateOrganizationCli(argv: readonly string[]): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const command = parseFlag(argv, '--command') ?? argv[0];
  const organizationId = parseFlag(argv, '--organization-id');
  const inputPath = parseFlag(argv, '--input');
  const outPath = parseFlag(argv, '--out');

  if (!command || (command !== 'preflight' && command !== 'export')) {
    return {
      exitCode: 1,
      stdout: '',
      stderr:
        'Usage: migrate-organization.ts --command <preflight|export> --organization-id <uuid> --input <snapshot.json> [--out <archive.tgz>]',
    };
  }
  if (!organizationId) {
    return { exitCode: 1, stdout: '', stderr: 'Missing required --organization-id' };
  }
  if (!inputPath) {
    return { exitCode: 1, stdout: '', stderr: 'Missing required --input <snapshot.json>' };
  }

  try {
    const raw = JSON.parse(await readFile(resolve(inputPath), 'utf8')) as MigrateOrganizationInputFile;
    if (raw.organization.id !== organizationId) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `organization-id mismatch: flag "${organizationId}", input "${raw.organization.id}"`,
      };
    }
    const snapshot = toSnapshot(raw.snapshot);

    if (command === 'preflight') {
      const result = runSelectedOrganizationPreflight({ organizationId, snapshot });
      return {
        exitCode: result.ok ? 0 : 1,
        stdout: `${JSON.stringify(result, null, 2)}\n`,
        stderr: result.ok ? '' : `preflight failed: ${result.errors.join('; ')}`,
      };
    }

    const exported = exportOrganizationArchive({
      archiveId: raw.archiveId,
      organization: raw.organization,
      source: raw.source,
      createdAt: raw.createdAt,
      snapshot,
    });
    if (outPath) {
      await writeFile(resolve(outPath), serializeArchiveBundle(exported.bundle));
    }
    return {
      exitCode: 0,
      stdout: `${JSON.stringify(
        {
          archiveId: exported.bundle.manifest.archiveId,
          organizationId: exported.bundle.manifest.organization.id,
          checksumsDigest: exported.bundle.manifest.checksumsDigest,
          excludedCount: exported.excludedCount,
          rebuildModels: exported.rebuildModels,
          ...(outPath ? { out: resolve(outPath) } : {}),
        },
        null,
        2,
      )}\n`,
      stderr: '',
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
  const result = await runMigrateOrganizationCli(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(`${result.stderr}\n`);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main();
}
