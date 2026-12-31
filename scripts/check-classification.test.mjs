import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const seedRoot = resolve(scriptsDir, '..');
const classificationScript = join(scriptsDir, 'check-classification.mjs');
const fixtureRoots = [];

const SUPPLEMENT = [
  'version: 1',
  'rules:',
  '  - id: core-public-notices',
  '    exact:',
  '      - NOTICE',
  '      - THIRD_PARTY_NOTICES.md',
  '    class: CORE',
  '    reason: Public attribution records.',
  '  - id: core-public-docs',
  '    exact:',
  '      - docs/development.md',
  '    class: CORE',
  '    reason: Public developer documentation.',
  '',
].join('\n');

function runClassification(args = [], options = {}) {
  return spawnSync(process.execPath, [classificationScript, ...args], {
    cwd: options.cwd ?? seedRoot,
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
  const root = mkdtempSync(join(tmpdir(), 'm24-core-classification-'));
  fixtureRoots.push(root);
  writeFile(root, 'config/publication/core-classification-supplement.yaml', SUPPLEMENT);
  writeFile(root, 'NOTICE', 'notice\n');
  writeFile(root, 'THIRD_PARTY_NOTICES.md', 'notices\n');
  writeFile(root, 'docs/development.md', 'docs\n');
  return root;
}

function assertFailure(root, expectedCode) {
  const text = runClassification([root]);
  assert.equal(text.status, 1, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout, new RegExp(`^FAIL ${expectedCode} `, 'm'), text.stdout);
  const json = runClassification(['--json', '--root', root]);
  assert.equal(json.status, 1);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, false);
  for (const finding of report.findings) {
    assert.deepEqual(Object.keys(finding).sort(), ['code', 'path']);
    assert.ok(!finding.path.startsWith('/'));
  }
  return report;
}

after(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

test('accepts a supplement that classifies each exact path once', () => {
  const root = createFixture();
  const text = runClassification([root]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout.trim(), /^classification: PASS files=4 rules=2 paths=3$/);
  const json = runClassification(['--json', root]);
  assert.equal(json.status, 0, json.stdout);
  assert.deepEqual(JSON.parse(json.stdout).findings, []);
});

test('accepts the reviewed headways-core seed checkout', () => {
  const text = runClassification([]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout, /^classification: PASS /);
});

test('rejects a missing or malformed supplement', () => {
  const missing = createFixture();
  rmSync(join(missing, 'config/publication/core-classification-supplement.yaml'));
  assert.match(
    assertFailure(missing, 'CLASSIFICATION_SUPPLEMENT_MISSING').findings[0].path,
    /core-classification-supplement\.yaml$/,
  );

  const malformed = createFixture();
  writeFile(
    malformed,
    'config/publication/core-classification-supplement.yaml',
    'version: 1\nrules: nope\n',
  );
  assertFailure(malformed, 'CLASSIFICATION_SUPPLEMENT_INVALID');
});

test('rejects prefix and glob rules so an exception cannot become a directory exemption', () => {
  const prefix = createFixture();
  writeFile(
    prefix,
    'config/publication/core-classification-supplement.yaml',
    'version: 1\nrules:\n  - id: broad\n    prefix: docs/\n    class: CORE\n    reason: Broad.\n',
  );
  assertFailure(prefix, 'CLASSIFICATION_RULE_INVALID');

  const glob = createFixture();
  writeFile(
    glob,
    'config/publication/core-classification-supplement.yaml',
    'version: 1\nrules:\n  - id: broad\n    exact:\n      - docs/*.md\n    class: CORE\n    reason: Broad.\n',
  );
  assertFailure(glob, 'CLASSIFICATION_RULE_NOT_EXACT');
});

test('rejects a missing classified path, a duplicate path, and a non-CORE class', () => {
  const missing = createFixture();
  writeFile(
    missing,
    'config/publication/core-classification-supplement.yaml',
    'version: 1\nrules:\n  - id: a\n    exact:\n      - docs/absent.md\n    class: CORE\n    reason: A.\n',
  );
  assert.deepEqual(
    assertFailure(missing, 'CLASSIFIED_PATH_MISSING').findings[0].path,
    'docs/absent.md',
  );

  const duplicate = createFixture();
  writeFile(
    duplicate,
    'config/publication/core-classification-supplement.yaml',
    [
      'version: 1',
      'rules:',
      '  - id: a',
      '    exact:',
      '      - NOTICE',
      '    class: CORE',
      '    reason: A.',
      '  - id: b',
      '    exact:',
      '      - NOTICE',
      '    class: CORE',
      '    reason: B.',
      '',
    ].join('\n'),
  );
  assertFailure(duplicate, 'CLASSIFIED_PATH_DUPLICATE');

  const wrongClass = createFixture();
  writeFile(
    wrongClass,
    'config/publication/core-classification-supplement.yaml',
    'version: 1\nrules:\n  - id: a\n    exact:\n      - NOTICE\n    class: INTERNAL\n    reason: A.\n',
  );
  assertFailure(wrongClass, 'CLASSIFICATION_RULE_INVALID');
});

test('reports stable usage errors and never echoes rule reasons', () => {
  const usage = runClassification(['--unknown']);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^classification: error USAGE$/m);
  const notDirectory = runClassification(['/definitely/not/a/directory']);
  assert.equal(notDirectory.status, 2);
  assert.match(notDirectory.stderr, /^classification: error ROOT_NOT_DIRECTORY$/m);
});
