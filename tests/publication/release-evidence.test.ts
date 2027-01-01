// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkReleaseEvidenceRecords,
  validateEvidenceRecord,
} from '../../scripts/publication/check-release-evidence.ts';

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;

function validEvidence(overrides: Record<string, unknown> = {}) {
  return {
    id: 'release-qualification-v1.0.0',
    status: 'pass',
    summary: 'All artifact digest, SBOM, provenance, and composition checks passed.',
    artifacts: [
      { name: 'api', digest: DIGEST_A },
      { name: 'core-web-build', digest: DIGEST_B },
    ],
    checks: [
      { name: 'boundary', status: 'pass' },
      { name: 'verify-composition', status: 'pass' },
      { name: 'publication-audit', status: 'pass' },
    ],
    ...overrides,
  };
}

test('passes valid release evidence WITHOUT any named owner sign-off or approval signature (T185b)', () => {
  const result = checkReleaseEvidenceRecords([
    { path: 'qualification.json', data: validEvidence() },
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.checkedRecords, 1);
  assert.deepEqual(result.findings, []);
});

test('does not fail when legacy ownerSignOff/approval fields are absent or null', () => {
  const findings = validateEvidenceRecord(
    validEvidence({
      ownerSignOff: undefined,
      approvedBy: null,
      stagedApprovalSignature: '',
    }),
    'legacy.json',
  );
  assert.deepEqual(findings, []);
});

test('fails when evidence status is not pass', () => {
  const result = checkReleaseEvidenceRecords([
    { path: 'bad-status.json', data: validEvidence({ status: 'pending' }) },
  ]);
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((f) => f.code === 'EVIDENCE_STATUS_NOT_PASS'));
});

test('fails when an artifact digest is missing or not sha256-pinned', () => {
  const result = checkReleaseEvidenceRecords([
    {
      path: 'unpinned.json',
      data: validEvidence({
        artifacts: [{ name: 'api', digest: 'v1.0.0' }],
      }),
    },
  ]);
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((f) => f.code === 'ARTIFACT_DIGEST_NOT_PINNED'));
});

test('fails when any automated check has failed status', () => {
  const result = checkReleaseEvidenceRecords([
    {
      path: 'failed-check.json',
      data: validEvidence({
        checks: [
          { name: 'boundary', status: 'pass' },
          { name: 'licensing', status: 'fail' },
        ],
      }),
    },
  ]);
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((f) => f.code === 'EVIDENCE_CHECK_FAILED'));
});

test('fails on unresolved placeholder summary text', () => {
  const result = checkReleaseEvidenceRecords([
    {
      path: 'placeholder.json',
      data: validEvidence({ summary: 'TODO: record staging qualification results' }),
    },
  ]);
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((f) => f.code === 'PLACEHOLDER_EVIDENCE_SUMMARY'));
});

test('fails when no evidence records are provided', () => {
  const result = checkReleaseEvidenceRecords([]);
  assert.equal(result.ok, false);
  assert.ok(result.findings.some((f) => f.code === 'NO_EVIDENCE_RECORDS'));
});
