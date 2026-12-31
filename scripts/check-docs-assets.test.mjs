import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const seedRoot = resolve(scriptsDir, '..');
const docsAssetsScript = join(scriptsDir, 'check-docs-assets.mjs');
const fixtureRoots = [];

function run(args = []) {
  return spawnSync(process.execPath, [docsAssetsScript, ...args], {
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
  const root = mkdtempSync(join(tmpdir(), 'm24-core-docs-assets-'));
  fixtureRoots.push(root);
  writeFile(
    root,
    'apps/docs/app/page.tsx',
    'export default function Page() { return <header />; }\n',
  );
  return root;
}

function assertFailure(root, expectedCode) {
  const text = run([root]);
  assert.equal(text.status, 1, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout, new RegExp(`^FAIL ${expectedCode} `, 'm'), text.stdout);
  const json = run(['--json', root]);
  assert.equal(json.status, 1);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, false);
  for (const finding of report.findings) {
    assert.deepEqual(Object.keys(finding).sort(), ['code', 'path']);
  }
  return report;
}

after(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

test('accepts the reviewed docs app', () => {
  const text = run();
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout.trim(), /^docs-assets: PASS files=\d+ references=0$/);
});

test('rejects a source asset reference that is not in apps/docs/public', () => {
  const root = createFixture();
  writeFile(
    root,
    'apps/docs/app/page.tsx',
    'export default () => <img src="/logo.png" alt="" />;\n',
  );
  assert.deepEqual(assertFailure(root, 'DOCS_ASSET_MISSING').findings[0].path, '/logo.png');

  writeFile(root, 'apps/docs/public/logo.png', 'not-a-real-png');
  const text = run([root]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout.trim(), /^docs-assets: PASS files=\d+ references=1$/);
});

test('rejects a CSS url() reference and accepts an existing public file', () => {
  const root = createFixture();
  writeFile(
    root,
    'apps/docs/app/global.css',
    '@font-face { src: url("/fonts/Example.woff2") format("woff2"); }\n',
  );
  assert.deepEqual(
    assertFailure(root, 'DOCS_ASSET_MISSING').findings[0].path,
    '/fonts/Example.woff2',
  );

  writeFile(root, 'apps/docs/public/fonts/Example.woff2', 'font-bytes');
  assert.equal(run([root]).status, 0);
});

test('ignores external URLs and Next build output paths', () => {
  const root = createFixture();
  writeFile(
    root,
    'apps/docs/app/page.tsx',
    [
      'export default () => <img src="https://example.test/logo.png" alt="" />;',
      '// https://example.test/photos/x.jpg',
      'const generated = "/_next/static/media/example.png";',
      'const docsPath = "/docs/images/diagram";',
      '',
    ].join('\n'),
  );
  const text = run([root]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.match(text.stdout.trim(), /references=0$/);
});

test('rejects a checkout without the docs app and reports usage errors', () => {
  const root = mkdtempSync(join(tmpdir(), 'm24-core-docs-assets-empty-'));
  fixtureRoots.push(root);
  assertFailure(root, 'DOCS_APP_MISSING');

  const usage = run(['--unknown']);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /^docs-assets: error USAGE$/m);

  const notDirectory = run([join(root, 'missing')]);
  assert.equal(notDirectory.status, 2);
  assert.match(notDirectory.stderr, /^docs-assets: error ROOT_NOT_DIRECTORY$/m);
});
