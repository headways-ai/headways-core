import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const seedRoot = resolve(scriptsDir, '..');
const licensingScript = join(scriptsDir, 'check-licensing.mjs');
const fixtureRoots = [];

const APACHE_LICENSE = [
  '                                 Apache License',
  '                           Version 2.0, January 2004',
  '',
  '   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION',
  '',
].join('\n');

const MIT_LICENSE = [
  'MIT License',
  '',
  'Copyright (c) 2026 Headways',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
  '',
].join('\n');

function runLicensing(args = [], options = {}) {
  return spawnSync(process.execPath, [licensingScript, ...args], {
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

function manifest(overrides = {}) {
  return `${JSON.stringify(
    { name: '@fixture/example', private: true, license: 'Apache-2.0', ...overrides },
    null,
    2,
  )}\n`;
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'm24-core-licensing-'));
  fixtureRoots.push(root);
  writeFile(root, 'LICENSE', APACHE_LICENSE);
  writeFile(root, 'LICENSE-MIT', MIT_LICENSE);
  writeFile(root, 'NOTICE', 'Headways Core\nCopyright 2026 Headways\n');
  writeFile(root, 'THIRD_PARTY_NOTICES.md', '# Third-Party Notices\n');
  writeFile(root, 'package.json', manifest({ name: 'fixture-root' }));
  writeFile(root, 'packages/example/package.json', manifest());
  writeFile(root, 'config/publication/asset-provenance.yaml', 'version: 1\nassets: []\n');
  return root;
}

function find(report, code) {
  return report.findings.filter((finding) => finding.code === code).map((finding) => finding.path);
}

function assertFailure(root, expectedCodes) {
  const text = runLicensing([root]);
  assert.equal(text.status, 1, `${text.stdout}\n${text.stderr}`);
  const lines = text.stdout.trim().split('\n');
  assert.match(lines[0] ?? '', /^licensing: FAIL findings=\d+ files=\d+ packages=\d+ assets=\d+$/);
  for (const line of lines.slice(1)) {
    assert.match(
      line,
      /^FAIL [A-Z0-9_]+ \S+$/,
      `diagnostic must contain only a code and a relative path: ${line}`,
    );
  }
  for (const code of expectedCodes) {
    assert.match(text.stdout, new RegExp(`^FAIL ${code} `, 'm'), `missing ${code}\n${text.stdout}`);
  }
  const json = runLicensing(['--json', root]);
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

test('accepts a minimal Apache-2.0 checkout with no assets', () => {
  const root = createFixture();
  const text = runLicensing([root]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout.trim(), /^licensing: PASS files=\d+ packages=2 assets=0$/);
  const json = runLicensing(['--json', root]);
  assert.equal(json.status, 0, `${json.stdout}\n${json.stderr}`);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.scanned, { files: 7, workspacePackages: 2, assets: 0 });
});

test('accepts --root as a separate argument before --json', () => {
  const root = createFixture();
  const text = runLicensing(['--root', root, '--json']);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.equal(JSON.parse(text.stdout).ok, true);
});

test('rejects a missing or non-Apache source license', () => {
  const missing = createFixture();
  rmSync(join(missing, 'LICENSE'));
  assert.deepEqual(find(assertFailure(missing, ['LICENSE_MISSING']), 'LICENSE_MISSING'), [
    'LICENSE',
  ]);

  const wrong = createFixture();
  writeFile(wrong, 'LICENSE', 'MIT License\n\nCopyright (c) 2026 Headways\n');
  assert.deepEqual(
    find(assertFailure(wrong, ['LICENSE_NOT_APACHE_2_0']), 'LICENSE_NOT_APACHE_2_0'),
    ['LICENSE'],
  );
});

test('requires the preserved MIT license to remain verbatim', () => {
  const missing = createFixture();
  rmSync(join(missing, 'LICENSE-MIT'));
  assert.deepEqual(find(assertFailure(missing, ['MIT_LICENSE_MISSING']), 'MIT_LICENSE_MISSING'), [
    'LICENSE-MIT',
  ]);

  const wrong = createFixture();
  writeFile(wrong, 'LICENSE-MIT', 'MIT License\n\nCopyright (c) 2026 Someone Else\n');
  assert.deepEqual(
    find(assertFailure(wrong, ['MIT_LICENSE_NOT_PRESERVED']), 'MIT_LICENSE_NOT_PRESERVED'),
    ['LICENSE-MIT'],
  );
});

test('rejects missing attribution and third-party notices files', () => {
  const missingNotice = createFixture();
  rmSync(join(missingNotice, 'NOTICE'));
  assert.deepEqual(find(assertFailure(missingNotice, ['NOTICE_MISSING']), 'NOTICE_MISSING'), [
    'NOTICE',
  ]);

  const missingAttribution = createFixture();
  writeFile(missingAttribution, 'NOTICE', 'Copyright notice without the project name\n');
  assertFailure(missingAttribution, ['NOTICE_WITHOUT_ATTRIBUTION']);

  const missingNotices = createFixture();
  rmSync(join(missingNotices, 'THIRD_PARTY_NOTICES.md'));
  assertFailure(missingNotices, ['THIRD_PARTY_NOTICES_MISSING']);
});

test('requires the Apache-2.0 license field on the root and package manifests', () => {
  const root = createFixture();
  writeFile(root, 'package.json', manifest({ name: 'fixture-root', license: undefined }));
  writeFile(root, 'packages/example/package.json', manifest({ license: 'MIT' }));
  const report = assertFailure(root, ['PACKAGE_LICENSE_MISSING', 'PACKAGE_LICENSE_NOT_APACHE_2_0']);
  assert.deepEqual(find(report, 'PACKAGE_LICENSE_MISSING'), ['package.json']);
  assert.deepEqual(find(report, 'PACKAGE_LICENSE_NOT_APACHE_2_0'), [
    'packages/example/package.json',
  ]);
});

test('rejects a missing or malformed asset provenance manifest', () => {
  const missing = createFixture();
  rmSync(join(missing, 'config/publication/asset-provenance.yaml'));
  assert.deepEqual(
    find(assertFailure(missing, ['ASSET_PROVENANCE_MISSING']), 'ASSET_PROVENANCE_MISSING'),
    ['config/publication/asset-provenance.yaml'],
  );

  const malformed = createFixture();
  writeFile(malformed, 'config/publication/asset-provenance.yaml', 'version: 1\nassets: nope\n');
  assert.deepEqual(
    find(assertFailure(malformed, ['ASSET_PROVENANCE_INVALID']), 'ASSET_PROVENANCE_INVALID'),
    ['config/publication/asset-provenance.yaml'],
  );
});

test('rejects an undeclared binary asset and accepts a declared one', () => {
  const root = createFixture();
  writeFile(root, 'packages/example/logo.png', 'not-a-real-png');
  assert.deepEqual(find(assertFailure(root, ['ASSET_UNDECLARED']), 'ASSET_UNDECLARED'), [
    'packages/example/logo.png',
  ]);

  writeFile(
    root,
    'config/publication/asset-provenance.yaml',
    [
      'version: 1',
      'assets:',
      '  - path: packages/example/logo.png',
      '    source: fixture',
      '    license: CC0-1.0',
      '',
    ].join('\n'),
  );
  const text = runLicensing([root]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout.trim(), /assets=1$/);
});

test('rejects declared assets that are missing or lack source and license', () => {
  const root = createFixture();
  writeFile(
    root,
    'config/publication/asset-provenance.yaml',
    [
      'version: 1',
      'assets:',
      '  - path: packages/example/missing.svg',
      '    source: fixture',
      '    license: CC0-1.0',
      '  - path: packages/example/logo.png',
      '',
    ].join('\n'),
  );
  writeFile(root, 'packages/example/logo.png', 'not-a-real-png');
  const report = assertFailure(root, ['ASSET_DECLARED_MISSING', 'ASSET_PROVENANCE_INCOMPLETE']);
  assert.deepEqual(find(report, 'ASSET_DECLARED_MISSING'), ['packages/example/missing.svg']);
  assert.deepEqual(find(report, 'ASSET_PROVENANCE_INCOMPLETE'), [
    'config/publication/asset-provenance.yaml',
  ]);
});

test('rejects an asset listed in the excluded provenance list', () => {
  const root = createFixture();
  writeFile(
    root,
    'config/publication/asset-provenance.yaml',
    ['version: 1', 'assets: []', 'excluded:', '  - path: packages/example/fonts', ''].join('\n'),
  );
  writeFile(root, 'packages/example/fonts/display.woff2', 'font-bytes');
  assert.deepEqual(
    find(assertFailure(root, ['EXCLUDED_ASSET_PRESENT']), 'EXCLUDED_ASSET_PRESENT'),
    ['packages/example/fonts/display.woff2'],
  );
});

test('rejects a checkout without a package manifest and reports stable usage errors', () => {
  const root = createFixture();
  writeFile(root, 'packages/empty/package.json', 'not json');
  const text = runLicensing([root]);
  assert.equal(text.status, 2);
  assert.match(text.stderr, /^licensing: error INTERNAL_ERROR$/m);

  const usage = runLicensing(['--unknown']);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^licensing: error USAGE$/m);

  const notDirectory = runLicensing([join(root, 'LICENSE')]);
  assert.equal(notDirectory.status, 2);
  assert.match(notDirectory.stderr, /^licensing: error ROOT_NOT_DIRECTORY$/m);
});
