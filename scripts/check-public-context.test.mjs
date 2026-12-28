import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const seedRoot = resolve(scriptsDir, '..');
const validator = join(scriptsDir, 'check-public-context.mjs');
const { parse } = createRequire(import.meta.url)('yaml');
const fixtureRoots = [];

const FIXTURE_POLICY = [
  'version: 1',
  'rules:',
  '  public-test:',
  '    description: Public test link.',
  'approvals:',
  '  - rule: public-test',
  '    path: doc.md',
  '    literal: public.example',
  '    contexts:',
  "      - 'see https://public.example/docs'",
  '',
].join('\n');

function run(args = []) {
  return spawnSync(process.execPath, [validator, ...args], {
    cwd: seedRoot,
    encoding: 'utf8',
    env: process.env,
    timeout: 30_000,
  });
}

function writeFile(root, relativePath, content) {
  const absolute = join(root, relativePath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content, 'utf8');
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'm24-core-public-context-'));
  fixtureRoots.push(root);
  writeFile(root, 'config/publication/public-context-approvals.yaml', FIXTURE_POLICY);
  writeFile(root, 'doc.md', 'see https://public.example/docs\n');
  return root;
}

const policy = parse(
  readFileSync(join(seedRoot, 'config/publication/public-context-approvals.yaml'), 'utf8'),
);
const brandApproval = policy.approvals.find((approval) => approval.path === 'CODE_OF_CONDUCT.md');
const baselineReport = {
  ok: false,
  findings: policy.approvals.map((approval) => ({
    category: 'sensitive-pattern',
    code: 'SENSITIVE_PATTERN',
    path: approval.path,
    detail: approval.literal,
  })),
};

function writeReport(root, findings) {
  const path = join(root, 'report.json');
  writeFileSync(path, JSON.stringify({ ok: false, findings }), 'utf8');
  return path;
}

after(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

test('accepts the reviewed exact public-context policy and its report', () => {
  const text = run([]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(
    text.stdout.trim(),
    /^public-context: PASS approvals=25 contexts=38 occurrences=39$/,
  );

  const reportDir = mkdtempSync(join(tmpdir(), 'm24-core-public-context-report-'));
  fixtureRoots.push(reportDir);
  const report = writeReport(reportDir, baselineReport.findings);
  const withReport = run(['--report', report]);
  assert.equal(withReport.status, 0, `${withReport.stdout}\n${withReport.stderr}`);
  assert.match(withReport.stdout, /report-findings=25 approved=25 remaining=0/);

  const json = JSON.parse(run(['--report', report, '--json']).stdout);
  assert.equal(json.ok, true);
  assert.deepEqual(json.scanned, {
    approvals: 25,
    contexts: 38,
    occurrences: 39,
    reportFindings: 25,
    approved: 25,
    remaining: 0,
  });
});

test('rejects an unrelated credential finding on an approved path', () => {
  const root = mkdtempSync(join(tmpdir(), 'm24-core-public-context-report-'));
  fixtureRoots.push(root);
  const findings = [
    ...baselineReport.findings,
    {
      category: 'sensitive-pattern',
      code: 'SENSITIVE_PATTERN',
      path: 'CODE_OF_CONDUCT.md',
      detail: `${brandApproval.literal}, synthetic-credential-sentinel`,
    },
  ];
  const report = writeReport(root, findings);
  const text = run(['--report', report]);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /approved=25 remaining=1/);
  assert.match(text.stdout, /^FAIL UNAPPROVED_FINDING CODE_OF_CONDUCT\.md$/m);
  assert.ok(!text.stdout.includes('synthetic-credential-sentinel'));
  assert.ok(!text.stderr.includes('synthetic-credential-sentinel'));

  const onlySentinel = writeReport(root, [
    ...baselineReport.findings,
    {
      category: 'sensitive-pattern',
      code: 'SENSITIVE_PATTERN',
      path: 'CODE_OF_CONDUCT.md',
      detail: 'synthetic-credential-sentinel',
    },
  ]);
  assert.equal(run(['--report', onlySentinel]).status, 1);
});

test('rejects the same approved literal in any other file or another finding category', () => {
  const root = mkdtempSync(join(tmpdir(), 'm24-core-public-context-report-'));
  fixtureRoots.push(root);

  const otherFile = writeReport(root, [
    ...baselineReport.findings,
    {
      category: 'sensitive-pattern',
      code: 'SENSITIVE_PATTERN',
      path: 'docs/development.md',
      detail: brandApproval.literal,
    },
  ]);
  const text = run(['--report', otherFile]);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /^FAIL UNAPPROVED_FINDING docs\/development\.md$/m);
  assert.match(text.stdout, /approved=25 remaining=1/);

  const otherCategory = writeReport(root, [
    ...baselineReport.findings,
    {
      category: 'asset-provenance',
      code: 'ASSET_PROVENANCE_MANIFEST_MISSING',
      path: 'config/publication/asset-provenance.yaml',
      detail: 'reviewed inventory missing',
    },
  ]);
  assert.equal(run(['--report', otherCategory]).status, 1);
});

test('rejects an extra literal occurrence in an approved path even when the report detail is unchanged', () => {
  const root = createFixture();
  writeFile(root, 'doc.md', 'see https://public.example/docs\nextra public.example text\n');
  const report = writeReport(root, [
    {
      category: 'sensitive-pattern',
      code: 'SENSITIVE_PATTERN',
      path: 'doc.md',
      detail: 'public.example',
    },
  ]);
  const text = run(['--root', root, '--report', report]);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /^FAIL UNAPPROVED_LITERAL doc\.md$/m);
  assert.equal(run([root]).status, 1);
});

test('rejects missing contexts, missing paths, glob paths, and unknown rules', () => {
  const missingContext = createFixture();
  writeFile(missingContext, 'doc.md', 'see https://public.example/docs\n');
  writeFile(
    missingContext,
    'config/publication/public-context-approvals.yaml',
    FIXTURE_POLICY.replace(
      "'see https://public.example/docs'",
      "'see https://public.example/other'",
    ),
  );
  assert.match(run([missingContext]).stdout, /^FAIL APPROVAL_CONTEXT_MISSING doc\.md$/m);

  const globPath = createFixture();
  writeFile(
    globPath,
    'config/publication/public-context-approvals.yaml',
    FIXTURE_POLICY.replace('    path: doc.md', '    path: "*.md"'),
  );
  assert.match(run([globPath]).stdout, /^FAIL APPROVAL_PATH_INVALID /m);

  const missingPath = createFixture();
  rmSync(join(missingPath, 'doc.md'));
  assert.match(run([missingPath]).stdout, /^FAIL APPROVAL_PATH_MISSING doc\.md$/m);

  const unknownRule = createFixture();
  writeFile(
    unknownRule,
    'config/publication/public-context-approvals.yaml',
    FIXTURE_POLICY.replace('  - rule: public-test', '  - rule: unknown-rule'),
  );
  assert.match(run([unknownRule]).stdout, /^FAIL APPROVAL_RULE_UNKNOWN /m);
});

test('rejects a JSON null report', () => {
  const root = mkdtempSync(join(tmpdir(), 'm24-core-public-context-report-'));
  fixtureRoots.push(root);
  const report = join(root, 'null-report.json');
  writeFileSync(report, 'null', 'utf8');
  const text = run(['--report', report]);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /^FAIL REPORT_INVALID \(report\)$/m);
});

test('rejects a duplicated approved context line and accepts multi-token contexts', () => {
  const duplicate = createFixture();
  writeFile(
    duplicate,
    'doc.md',
    'see https://public.example/docs\nsee https://public.example/docs\n',
  );
  const duplicateText = run([duplicate]);
  assert.equal(duplicateText.status, 1);
  assert.match(duplicateText.stdout, /^FAIL LITERAL_MULTIPLICITY_MISMATCH doc\.md$/m);

  const multi = createFixture();
  const line = 'see https://public.example/docs and https://public.example/docs';
  writeFile(multi, 'doc.md', `${line}\n`);
  writeFile(
    multi,
    'config/publication/public-context-approvals.yaml',
    FIXTURE_POLICY.replace("'see https://public.example/docs'", `'${line}'`),
  );
  const multiText = run([multi]);
  assert.equal(multiText.status, 0, `${multiText.stdout}\n${multiText.stderr}`);
  assert.match(
    multiText.stdout.trim(),
    /^public-context: PASS approvals=1 contexts=1 occurrences=2$/,
  );
});

test('accepts a minimal fixture and rejects missing or invalid reports', () => {
  const root = createFixture();
  const text = run([root]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout.trim(), /^public-context: PASS approvals=1 contexts=1 occurrences=1$/);

  const invalidReport = join(root, 'report.json');
  writeFileSync(invalidReport, '{"findings": "nope"}', 'utf8');
  const invalid = run(['--root', root, '--report', invalidReport]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /^FAIL REPORT_INVALID /m);

  const missingReport = run(['--root', root, '--report', join(root, 'absent.json')]);
  assert.equal(missingReport.status, 1);
  assert.match(missingReport.stdout, /^FAIL REPORT_INVALID /m);
});

test('reports stable usage errors', () => {
  const usage = run(['--unknown']);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^public-context: error USAGE$/m);

  const notDirectory = run([join(tmpdir(), 'm24-no-such-directory')]);
  assert.equal(notDirectory.status, 2);
  assert.match(notDirectory.stderr, /^public-context: error ROOT_NOT_DIRECTORY$/m);
});
