// SPDX-License-Identifier: Apache-2.0
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const PLACEHOLDER_RE = /\b(?:TODO|TBD|PENDING|PLACEHOLDER|NOT_IMPLEMENTED)\b/i;

export type EvidenceCheckResult = {
  name: string;
  status: 'pass' | 'fail';
  details?: string;
};

export type EvidenceFinding = {
  code: string;
  path: string;
  message: string;
};

export type ReleaseEvidenceCheckOutput = {
  ok: boolean;
  checkedRecords: number;
  findings: EvidenceFinding[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates a single release evidence record (JSON object).
 *
 * Per T185b, named owner sign-offs and staged-publication approval signatures
 * are intentionally NOT required or enforced. Approvals are already granted;
 * this checker validates objective evidence completeness and passing status.
 */
export function validateEvidenceRecord(raw: unknown, sourcePath: string): EvidenceFinding[] {
  const findings: EvidenceFinding[] = [];
  if (!isRecord(raw)) {
    findings.push({
      code: 'INVALID_EVIDENCE_RECORD',
      path: sourcePath,
      message: 'evidence record must be a JSON object',
    });
    return findings;
  }

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) {
    findings.push({
      code: 'MISSING_EVIDENCE_ID',
      path: `${sourcePath}:id`,
      message: 'non-empty evidence id is required',
    });
  }

  const status = typeof raw.status === 'string' ? raw.status.toLowerCase() : '';
  if (status !== 'pass') {
    findings.push({
      code: 'EVIDENCE_STATUS_NOT_PASS',
      path: `${sourcePath}:status`,
      message: `expected status "pass", received "${String(raw.status ?? '')}"`,
    });
  }

  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
  if (!summary) {
    findings.push({
      code: 'MISSING_EVIDENCE_SUMMARY',
      path: `${sourcePath}:summary`,
      message: 'non-empty evidence summary is required',
    });
  } else if (PLACEHOLDER_RE.test(summary)) {
    findings.push({
      code: 'PLACEHOLDER_EVIDENCE_SUMMARY',
      path: `${sourcePath}:summary`,
      message: 'evidence summary contains unresolved placeholder text',
    });
  }

  if (!Array.isArray(raw.artifacts) || raw.artifacts.length === 0) {
    findings.push({
      code: 'MISSING_ARTIFACT_DIGESTS',
      path: `${sourcePath}:artifacts`,
      message: 'at least one digest-pinned artifact entry is required',
    });
  } else {
    for (const [idx, artifact] of raw.artifacts.entries()) {
      if (!isRecord(artifact)) {
        findings.push({
          code: 'INVALID_ARTIFACT_ENTRY',
          path: `${sourcePath}:artifacts[${idx}]`,
          message: 'artifact entry must be an object with name and digest',
        });
        continue;
      }
      if (typeof artifact.name !== 'string' || !artifact.name.trim()) {
        findings.push({
          code: 'MISSING_ARTIFACT_NAME',
          path: `${sourcePath}:artifacts[${idx}].name`,
          message: 'artifact name is required',
        });
      }
      if (typeof artifact.digest !== 'string' || !DIGEST_RE.test(artifact.digest)) {
        findings.push({
          code: 'ARTIFACT_DIGEST_NOT_PINNED',
          path: `${sourcePath}:artifacts[${idx}].digest`,
          message: 'artifact digest must match sha256:<64-hex>',
        });
      }
    }
  }

  if (!Array.isArray(raw.checks) || raw.checks.length === 0) {
    findings.push({
      code: 'MISSING_EVIDENCE_CHECKS',
      path: `${sourcePath}:checks`,
      message: 'at least one automated check result is required',
    });
  } else {
    for (const [idx, check] of raw.checks.entries()) {
      if (!isRecord(check)) {
        findings.push({
          code: 'INVALID_CHECK_ENTRY',
          path: `${sourcePath}:checks[${idx}]`,
          message: 'check entry must be an object with name and status',
        });
        continue;
      }
      if (typeof check.name !== 'string' || !check.name.trim()) {
        findings.push({
          code: 'MISSING_CHECK_NAME',
          path: `${sourcePath}:checks[${idx}].name`,
          message: 'check name is required',
        });
      }
      const checkStatus = typeof check.status === 'string' ? check.status.toLowerCase() : '';
      if (checkStatus !== 'pass') {
        findings.push({
          code: 'EVIDENCE_CHECK_FAILED',
          path: `${sourcePath}:checks[${idx}].status`,
          message: `check "${String(check.name ?? idx)}" has status "${String(check.status ?? '')}", expected "pass"`,
        });
      }
    }
  }

  // Intentionally ignore any owner sign-off or staged-publication approval
  // fields (e.g. ownerSignOff, approvedBy, stagedApprovalSignature).
  return findings;
}

export function checkReleaseEvidenceRecords(
  records: Array<{ path: string; data: unknown }>,
): ReleaseEvidenceCheckOutput {
  const findings: EvidenceFinding[] = [];
  if (records.length === 0) {
    findings.push({
      code: 'NO_EVIDENCE_RECORDS',
      path: '.',
      message: 'at least one release evidence record is required',
    });
    return { ok: false, checkedRecords: 0, findings };
  }

  for (const record of records) {
    findings.push(...validateEvidenceRecord(record.data, record.path));
  }

  return {
    ok: findings.length === 0,
    checkedRecords: records.length,
    findings,
  };
}

function collectJsonFiles(targetPath: string): string[] {
  const stats = statSync(targetPath);
  if (stats.isFile()) return [targetPath];
  const results: string[] = [];
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const full = join(targetPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsonFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      results.push(full);
    }
  }
  return results.sort();
}

function parseArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function main(argv: string[]): number {
  const dir = parseArg(argv, '--dir');
  const file = parseArg(argv, '--file');
  const json = argv.includes('--json');

  const target = file ?? dir;
  if (!target) {
    console.error('Usage: node scripts/publication/check-release-evidence.ts (--file <path> | --dir <path>) [--json]');
    return 2;
  }
  if (!existsSync(target)) {
    const out: ReleaseEvidenceCheckOutput = {
      ok: false,
      checkedRecords: 0,
      findings: [{ code: 'EVIDENCE_PATH_MISSING', path: target, message: 'path does not exist' }],
    };
    if (json) console.log(JSON.stringify(out, null, 2));
    else console.error(`release-evidence: FAIL missing path ${target}`);
    return 1;
  }

  const files = collectJsonFiles(target);
  const records: Array<{ path: string; data: unknown }> = [];
  for (const filePath of files) {
    const rel = dir ? relative(dir, filePath) : filePath;
    records.push({ path: rel, data: JSON.parse(readFileSync(filePath, 'utf8')) });
  }

  const result = checkReleaseEvidenceRecords(records);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log(`release-evidence: PASS records=${result.checkedRecords}`);
  } else {
    console.error(`release-evidence: FAIL records=${result.checkedRecords} findings=${result.findings.length}`);
    for (const finding of result.findings) {
      console.error(`  FAIL ${finding.code} ${finding.path}: ${finding.message}`);
    }
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
