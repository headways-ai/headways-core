import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const seedRoot = resolve(scriptsDir, '..');
const boundaryScript = join(scriptsDir, 'check-boundary.mjs');
const fixtureRoots = [];

const PRIVATE_HOST = 'registry.private.invalid';
const GIT_HOST = 'git.private.invalid';
const PROXY_HOST = 'proxy.private.invalid';
const SENTINEL = 'boundary-sentinel-token';
const PRIVATE_SCOPE = ['@headways', 'enterprise'].join('-');
const PRIVATE_SCOPE_PACKAGE = `${PRIVATE_SCOPE}/synthetic-private`;

function runBoundary(args = [], options = {}) {
  return spawnSync(process.execPath, [boundaryScript, ...args], {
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

function lockfileText() {
  return [
    "lockfileVersion: '9.0'",
    'settings:',
    '  autoInstallPeers: true',
    '  excludeLinksFromLockfile: false',
    'importers:',
    '  .: {}',
    '  packages/example:',
    '    dependencies:',
    "      '@fixture/public-dep':",
    '        specifier: ^1.0.0',
    '        version: 1.0.0',
    'packages:',
    "  '@fixture/public-dep@1.0.0':",
    '    resolution: {integrity: sha512-fixture}',
    '',
  ].join('\n');
}

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'm24-core-boundary-'));
  fixtureRoots.push(root);
  writeFile(
    root,
    'package.json',
    `${JSON.stringify({ name: 'fixture-root', private: true }, null, 2)}\n`,
  );
  writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n");
  writeFile(root, 'pnpm-lock.yaml', lockfileText());
  writeFile(
    root,
    'packages/example/package.json',
    `${JSON.stringify(
      {
        name: '@fixture/example',
        private: true,
        dependencies: { '@fixture/public-dep': '^1.0.0' },
      },
      null,
      2,
    )}\n`,
  );
  writeFile(
    root,
    '.vscode/settings.json',
    `${JSON.stringify({ 'typescript.tsdk': 'node_modules/typescript/lib' }, null, 2)}\n`,
  );
  return root;
}

function assertRejected(root, expectedCodes, forbiddenValues = []) {
  const text = runBoundary([root]);
  assert.equal(
    text.status,
    1,
    `expected exit 1, got ${text.status}\nstdout:\n${text.stdout}\nstderr:\n${text.stderr}`,
  );
  const lines = text.stdout.trim().split('\n');
  assert.match(
    lines[0] ?? '',
    /^boundary: FAIL findings=\d+ files=\d+ packages=\d+ importers=\d+$/,
  );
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

  const json = runBoundary(['--json', root]);
  assert.equal(json.status, 1);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, false);
  assert.ok(Array.isArray(report.findings));
  for (const finding of report.findings) {
    assert.deepEqual(Object.keys(finding).sort(), ['code', 'path']);
    assert.ok(!finding.path.startsWith('/'));
  }
  for (const value of forbiddenValues) {
    assert.ok(!text.stdout.includes(value), `text stdout echoed a sensitive value: ${value}`);
    assert.ok(!text.stderr.includes(value), `stderr echoed a sensitive value: ${value}`);
    assert.ok(!json.stdout.includes(value), `json echoed a sensitive value: ${value}`);
  }
  return report;
}

function pathsFor(report, code) {
  return report.findings
    .filter((finding) => finding.code === code)
    .map((finding) => finding.path)
    .sort();
}

after(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

test('accepts a minimal public-safe checkout', () => {
  const root = createFixture();
  const json = runBoundary(['--json', root]);
  assert.equal(json.status, 0, `${json.stdout}\n${json.stderr}`);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.findings, []);
  assert.equal(report.scanned.files, 5);
  assert.equal(report.scanned.workspacePackages, 1);
  assert.equal(report.scanned.lockfileImporters, 2);

  const text = runBoundary([root]);
  assert.equal(text.status, 0, `${text.stdout}\n${text.stderr}`);
  assert.equal(text.stdout.trim(), 'boundary: PASS files=5 packages=1 importers=2');

  const viaRootFlag = runBoundary(['--root', root]);
  assert.equal(viaRootFlag.status, 0, `${viaRootFlag.stdout}\n${viaRootFlag.stderr}`);
  assert.equal(viaRootFlag.stdout.trim(), 'boundary: PASS files=5 packages=1 importers=2');
});

test('defaults the seed root to the current working directory', () => {
  const root = createFixture();
  const result = runBoundary([], { cwd: root });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^boundary: PASS /m);
});

test('accepts the reviewed headways-core seed checkout', () => {
  const result = runBoundary([seedRoot]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /^boundary: PASS /m);
});

test('rejects private registry references and unreviewed dependency sources without echoing values', () => {
  const root = createFixture();
  writeFile(
    root,
    'packages/example/package.json',
    `${JSON.stringify(
      {
        name: '@fixture/example',
        private: true,
        dependencies: {
          '@fixture/from-private-registry': `https://${PRIVATE_HOST}/private-package/-/private-package-1.0.0.tgz?token=${SENTINEL}`,
          '@fixture/git-source': `git+https://${GIT_HOST}/team/repo.git#${SENTINEL}`,
        },
        publishConfig: { registry: `https://${PRIVATE_HOST}/` },
      },
      null,
      2,
    )}\n`,
  );

  const report = assertRejected(
    root,
    ['PRIVATE_REGISTRY_REFERENCE', 'UNREVIEWED_DEPENDENCY_SOURCE'],
    [PRIVATE_HOST, GIT_HOST, SENTINEL, '@fixture/from-private-registry', '@fixture/git-source'],
  );
  assert.deepEqual(pathsFor(report, 'PRIVATE_REGISTRY_REFERENCE'), [
    'packages/example/package.json',
  ]);
  assert.deepEqual(pathsFor(report, 'UNREVIEWED_DEPENDENCY_SOURCE'), [
    'packages/example/package.json',
  ]);
});

test('rejects private registry references in the lockfile without echoing values', () => {
  const root = createFixture();
  const lockfile = [
    "lockfileVersion: '9.0'",
    'settings:',
    '  autoInstallPeers: true',
    '  excludeLinksFromLockfile: false',
    'importers:',
    '  .: {}',
    '  packages/example:',
    '    dependencies:',
    "      '@fixture/public-dep':",
    `        specifier: https://${PRIVATE_HOST}/private-package.tgz?token=${SENTINEL}`,
    `        version: https://${PRIVATE_HOST}/private-package.tgz?token=${SENTINEL}`,
    'packages:',
    `  '@fixture/public-dep@https://${PRIVATE_HOST}/private-package.tgz?token=${SENTINEL}':`,
    `    resolution: {tarball: https://${PRIVATE_HOST}/private-package.tgz?token=${SENTINEL}}`,
    '',
  ].join('\n');
  writeFile(root, 'pnpm-lock.yaml', lockfile);

  const report = assertRejected(root, ['PRIVATE_REGISTRY_REFERENCE'], [PRIVATE_HOST, SENTINEL]);
  assert.deepEqual(pathsFor(report, 'PRIVATE_REGISTRY_REFERENCE'), ['pnpm-lock.yaml']);
});

test('rejects private dependency scopes and unresolved workspace references without echoing names', () => {
  const root = createFixture();
  writeFile(
    root,
    'packages/example/package.json',
    `${JSON.stringify(
      {
        name: '@fixture/example',
        private: true,
        dependencies: {
          [PRIVATE_SCOPE_PACKAGE]: 'workspace:*',
          '@headways/omitted-package': 'workspace:*',
          '@headways/unresolved-package': '^1.0.0',
        },
      },
      null,
      2,
    )}\n`,
  );

  const report = assertRejected(
    root,
    ['PRIVATE_DEPENDENCY_SCOPE', 'WORKSPACE_REFERENCE_UNRESOLVED'],
    [PRIVATE_SCOPE, '@headways/omitted-package', '@headways/unresolved-package'],
  );
  assert.deepEqual(pathsFor(report, 'PRIVATE_DEPENDENCY_SCOPE'), ['packages/example/package.json']);
  assert.deepEqual(pathsFor(report, 'WORKSPACE_REFERENCE_UNRESOLVED'), [
    'packages/example/package.json',
  ]);
});

test('rejects workspace patterns and package manifests outside the seed scope', () => {
  const root = createFixture();
  writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n  - 'apps/*'\n");
  writeFile(
    root,
    'apps/private-app/package.json',
    `${JSON.stringify({ name: '@fixture/private-app', private: true }, null, 2)}\n`,
  );

  const report = assertRejected(
    root,
    ['WORKSPACE_PATTERN_OUT_OF_SCOPE', 'PATH_OUT_OF_SEED_SCOPE', 'WORKSPACE_MANIFEST_OUT_OF_SCOPE'],
    ['@fixture/private-app'],
  );
  assert.deepEqual(pathsFor(report, 'WORKSPACE_PATTERN_OUT_OF_SCOPE'), ['pnpm-workspace.yaml']);
  assert.deepEqual(pathsFor(report, 'PATH_OUT_OF_SEED_SCOPE'), ['apps/private-app/package.json']);
  assert.deepEqual(pathsFor(report, 'WORKSPACE_MANIFEST_OUT_OF_SCOPE'), [
    'apps/private-app/package.json',
  ]);
});

test('accepts the Core web auth workspace without allowing unrelated web files', () => {
  const root = createFixture();
  writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n  - 'apps/web'\n");
  writeFile(
    root,
    'pnpm-lock.yaml',
    lockfileText().replace('importers:\n', 'importers:\n  apps/web: {}\n'),
  );
  writeFile(root, 'apps/web/package.json', '{"name":"@fixture/web","private":true}\n');
  writeFile(root, 'apps/web/app/routes/api.auth.$.tsx', 'export {};\n');
  writeFile(root, 'apps/web/app/routes/health.tsx', 'export {};\n');
  assert.equal(runBoundary([root]).status, 0);

  writeFile(root, 'apps/web/app/routes/extra.tsx', 'export {};\n');
  const report = assertRejected(root, ['PATH_OUT_OF_SEED_SCOPE']);
  assert.deepEqual(pathsFor(report, 'PATH_OUT_OF_SEED_SCOPE'), ['apps/web/app/routes/extra.tsx']);
});

test('accepts the Core capabilities workspace without allowing unrelated API files', () => {
  const root = createFixture();
  writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n  - 'apps/api'\n");
  writeFile(
    root,
    'pnpm-lock.yaml',
    lockfileText().replace('importers:\n', 'importers:\n  apps/api: {}\n'),
  );
  writeFile(root, 'apps/api/package.json', '{"name":"@fixture/api","private":true}\n');
  writeFile(root, 'apps/api/src/capabilities.ts', 'export {};\n');
  writeFile(root, 'apps/api/src/bootstrap/claim.ts', 'export {};\n');
  writeFile(root, 'apps/api/src/bootstrap/config.ts', 'export {};\n');
  writeFile(root, 'apps/api/tsup.config.ts', 'export {};\n');
  assert.equal(runBoundary([root]).status, 0);

  writeFile(root, 'apps/api/src/extra.ts', 'export {};\n');
  const report = assertRejected(root, ['PATH_OUT_OF_SEED_SCOPE']);
  assert.deepEqual(pathsFor(report, 'PATH_OUT_OF_SEED_SCOPE'), ['apps/api/src/extra.ts']);
});

test('accepts the exact worker build configuration without allowing unrelated worker files', () => {
  const root = createFixture();
  writeFile(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n  - 'apps/worker'\n");
  writeFile(
    root,
    'pnpm-lock.yaml',
    lockfileText().replace('importers:\n', 'importers:\n  apps/worker: {}\n'),
  );
  writeFile(root, 'apps/worker/package.json', '{"name":"@fixture/worker","private":true}\n');
  writeFile(root, 'apps/worker/tsup.config.ts', 'export {};\n');
  assert.equal(runBoundary([root]).status, 0);

  writeFile(root, 'apps/worker/src/extra.ts', 'export {};\n');
  const report = assertRejected(root, ['PATH_OUT_OF_SEED_SCOPE']);
  assert.deepEqual(pathsFor(report, 'PATH_OUT_OF_SEED_SCOPE'), ['apps/worker/src/extra.ts']);
});

test('rejects stale lockfile importers and links outside staged workspaces without echoing names', () => {
  const root = createFixture();
  const lockfile = lockfileText().replace(
    "  packages/example:\n    dependencies:\n      '@fixture/public-dep':\n        specifier: ^1.0.0\n        version: 1.0.0\n",
    "  apps/private-app: {}\n  packages/example:\n    dependencies:\n      '@fixture/linked-dep':\n        specifier: workspace:*\n        version: link:../../apps/private-app\n",
  );
  assert.notEqual(lockfile, lockfileText());
  writeFile(root, 'pnpm-lock.yaml', lockfile);

  const report = assertRejected(
    root,
    ['LOCKFILE_IMPORTER_OUT_OF_SCOPE', 'LOCKFILE_LINK_OUT_OF_SCOPE'],
    ['apps/private-app', '@fixture/linked-dep'],
  );
  assert.deepEqual(pathsFor(report, 'LOCKFILE_IMPORTER_OUT_OF_SCOPE'), ['pnpm-lock.yaml']);
  assert.deepEqual(pathsFor(report, 'LOCKFILE_LINK_OUT_OF_SCOPE'), ['pnpm-lock.yaml']);
});

test('rejects a lockfile that omits a staged workspace importer', () => {
  const root = createFixture();
  const lockfile = lockfileText().replace(
    "  packages/example:\n    dependencies:\n      '@fixture/public-dep':\n        specifier: ^1.0.0\n        version: 1.0.0\n",
    '',
  );
  assert.notEqual(lockfile, lockfileText());
  writeFile(root, 'pnpm-lock.yaml', lockfile);

  const report = assertRejected(root, ['LOCKFILE_IMPORTER_MISSING']);
  assert.deepEqual(pathsFor(report, 'LOCKFILE_IMPORTER_MISSING'), ['pnpm-lock.yaml']);
});

test('rejects restricted paths without echoing contents', () => {
  const root = createFixture();
  writeFile(root, '.env', `SERVICE_TOKEN=${SENTINEL}-env\n`);
  writeFile(
    root,
    '.npmrc',
    `@fixture:registry=https://${PRIVATE_HOST}/\n//${PRIVATE_HOST}/:_authToken=${SENTINEL}-npm\n`,
  );
  writeFile(root, 'packages/example/fixture.pem', `${SENTINEL}-pem\n`);
  writeFile(root, 'deploy/terraform/gcp/reference/terraform.tfstate', `${SENTINEL}-state\n`);
  writeFile(root, 'deploy/helm/headways/values-prod.yaml', 'deploymentMode: self_hosted\n');
  writeFile(root, '.vscode/launch.json', '{"configurations":[]}\n');

  const report = assertRejected(
    root,
    ['RESTRICTED_PATH'],
    [
      `${SENTINEL}-env`,
      `${SENTINEL}-npm`,
      `${SENTINEL}-pem`,
      `${SENTINEL}-state`,
      SENTINEL,
      PRIVATE_HOST,
    ],
  );
  assert.deepEqual(pathsFor(report, 'RESTRICTED_PATH'), [
    '.env',
    '.npmrc',
    '.vscode/launch.json',
    'deploy/helm/headways/values-prod.yaml',
    'deploy/terraform/gcp/reference/terraform.tfstate',
    'packages/example/fixture.pem',
  ]);
});

test('rejects restricted settings without echoing values', () => {
  const root = createFixture();
  writeFile(
    root,
    '.vscode/settings.json',
    `${JSON.stringify(
      {
        'typescript.tsdk': 'node_modules/typescript/lib',
        'terminal.integrated.env.osx': { NPM_TOKEN: `${SENTINEL}-vscode` },
        'http.proxy': `https://${PROXY_HOST}`,
      },
      null,
      2,
    )}\n`,
  );
  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    `deploymentMode: self_hosted\nimageRegistry: https://${PRIVATE_HOST}/headways\n`,
  );
  writeFile(
    root,
    'pnpm-workspace.yaml',
    `packages:\n  - 'packages/*'\nnpmRegistryServer: https://${PRIVATE_HOST}/\n`,
  );
  writeFile(
    root,
    'packages/example/package.json',
    `${JSON.stringify(
      {
        name: '@fixture/example',
        private: true,
        publishConfig: { registry: `https://${PRIVATE_HOST}/` },
      },
      null,
      2,
    )}\n`,
  );

  const report = assertRejected(
    root,
    ['RESTRICTED_SETTING', 'PRIVATE_REGISTRY_REFERENCE'],
    [
      `${SENTINEL}-vscode`,
      PROXY_HOST,
      PRIVATE_HOST,
      'terminal.integrated.env.osx',
      'imageRegistry',
      'npmRegistryServer',
    ],
  );
  assert.ok(pathsFor(report, 'RESTRICTED_SETTING').includes('.vscode/settings.json'));
  assert.ok(pathsFor(report, 'RESTRICTED_SETTING').includes('deploy/helm/headways/values.yaml'));
  assert.ok(pathsFor(report, 'RESTRICTED_SETTING').includes('pnpm-workspace.yaml'));
  assert.ok(
    pathsFor(report, 'PRIVATE_REGISTRY_REFERENCE').includes('deploy/helm/headways/values.yaml'),
  );
  assert.ok(pathsFor(report, 'PRIVATE_REGISTRY_REFERENCE').includes('pnpm-workspace.yaml'));
  assert.ok(
    pathsFor(report, 'PRIVATE_REGISTRY_REFERENCE').includes('packages/example/package.json'),
  );
});

test('reports a stable error code and exits 2 for an invalid seed root or usage', () => {
  const missing = join(tmpdir(), 'm24-core-boundary-missing-root');
  const missingResult = runBoundary([missing]);
  assert.equal(missingResult.status, 2);
  assert.match(missingResult.stderr, /^boundary: error ROOT_NOT_DIRECTORY$/m);
  assert.ok(!missingResult.stderr.includes(missing));
  assert.equal(missingResult.stdout, '');

  const usageResult = runBoundary(['--unsupported-option']);
  assert.equal(usageResult.status, 2);
  assert.match(usageResult.stderr, /^boundary: error USAGE$/m);
  assert.ok(!usageResult.stderr.includes('--unsupported-option'));
});

test('rejects authenticated or insecure public-registry URLs in dependency and registry settings', () => {
  const root = createFixture();
  for (const source of [
    `https://fixture:${SENTINEL}@registry.npmjs.org/example.tgz`,
    `https://registry.npmjs.org/example.tgz?token=${SENTINEL}`,
    'http://registry.npmjs.org/example.tgz',
    'https://registry.npmjs.org:8443/example.tgz',
    'https://registry.npmjs.org/example.tgz#fragment',
  ]) {
    writeFile(root, 'package.json', JSON.stringify({ dependencies: { fixture: source } }));
    assertRejected(root, ['PRIVATE_REGISTRY_REFERENCE'], [SENTINEL]);
    writeFile(root, 'package.json', JSON.stringify({ publishConfig: { registry: source } }));
    assertRejected(root, ['PRIVATE_REGISTRY_REFERENCE'], [SENTINEL]);
  }
});

test('rejects npm aliases to private packages and git shorthand', () => {
  const root = createFixture();
  writeFile(
    root,
    'package.json',
    JSON.stringify({
      dependencies: {
        fixture: `npm:${PRIVATE_SCOPE_PACKAGE}@1.0.0`,
        repo: 'fixture-team/fixture-repo',
      },
    }),
  );
  assertRejected(
    root,
    ['PRIVATE_DEPENDENCY_SCOPE', 'UNREVIEWED_DEPENDENCY_SOURCE'],
    [PRIVATE_SCOPE_PACKAGE],
  );
});

test('rejects Terraform working directories and tracked dangling symlinks', () => {
  const terraformRoot = createFixture();
  mkdirSync(join(terraformRoot, 'deploy/.terraform'), { recursive: true });
  assertRejected(terraformRoot, ['RESTRICTED_PATH']);
  const root = createFixture();
  symlinkSync('missing-fixture', join(root, 'packages/example/link'));
  for (const args of [
    ['init', '--quiet'],
    ['add', '.'],
  ]) {
    assert.equal(spawnSync('git', args, { cwd: root }).status, 0);
  }
  assertRejected(root, ['SYMLINK_NOT_ALLOWED']);
});

test('accepts a valid workspace link with a trailing slash', () => {
  const root = createFixture();
  writeFile(root, 'packages/linked/package.json', JSON.stringify({ name: '@fixture/linked' }));
  writeFile(
    root,
    'pnpm-lock.yaml',
    lockfileText()
      .replace('  .: {}\n', '  .: {}\n  packages/linked: {}\n')
      .replace(
        "      '@fixture/public-dep':",
        "      '@fixture/linked':\n        specifier: workspace:*\n        version: link:../linked/\n      '@fixture/public-dep':",
      ),
  );
  assert.equal(runBoundary([root]).status, 0);
});

test('rejects private nested deployment registry settings and malformed deployment config', () => {
  const root = createFixture();
  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    `deploymentMode:\n  imageRegistry: https://${PRIVATE_HOST}/\n`,
  );
  writeFile(root, 'deploy/examples/broken.yaml', 'options: [unterminated');
  const report = assertRejected(
    root,
    ['PRIVATE_REGISTRY_REFERENCE', 'INVALID_CONFIG'],
    [PRIVATE_HOST],
  );
  assert.deepEqual(pathsFor(report, 'PRIVATE_REGISTRY_REFERENCE'), [
    'deploy/helm/headways/values.yaml',
  ]);
  assert.deepEqual(pathsFor(report, 'INVALID_CONFIG'), ['deploy/examples/broken.yaml']);
});

test('accepts only the reviewed pgcat.enabled:false umbrella default and rejects nested values', () => {
  const root = createFixture();
  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    'deploymentMode: self_hosted\npgcat:\n  enabled: false\n',
  );
  assert.equal(runBoundary([root]).status, 0);

  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    'deploymentMode: self_hosted\npgcat:\n  enabled: true\n',
  );
  assertRejected(root, ['RESTRICTED_SETTING']);

  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    [
      'deploymentMode: self_hosted',
      'pgcat:',
      '  enabled: false',
      '  networkPolicy:',
      '    ingressPeers:',
      '      - ipBlock:',
      '          cidr: 203.0.113.0/24',
      '',
    ].join('\n'),
  );
  assertRejected(root, ['RESTRICTED_SETTING']);
});

test('exempts only exact reviewed template paths and still requires template content', () => {
  const root = createFixture();
  writeFile(
    root,
    'deploy/helm/headways/charts/pgcat/templates/secret-config.yaml',
    'apiVersion: v1\nkind: Secret\ndata:\n  pgcat.toml: "{{ .Values.pgcat.port }}"\n',
  );
  writeFile(
    root,
    'deploy/helm/headways/charts/pgcat/templates/serviceaccount.yaml',
    '{{- if .Values.serviceAccount.create }}\napiVersion: v1\nkind: ServiceAccount\nmetadata:\n  name: x\n{{- end }}\n',
  );
  writeFile(
    root,
    'deploy/helm/headways/charts/api/templates/serviceaccount.yaml',
    '{{- if .Values.serviceAccount.create }}\napiVersion: v1\nkind: ServiceAccount\nmetadata:\n  name: api\n{{- end }}\n',
  );
  assert.equal(runBoundary([root]).status, 0);

  writeFile(
    root,
    'deploy/helm/headways/charts/pgcat/templates/secret-config.yaml',
    'apiVersion: v1\nkind: Secret\ndata:\n  password: literal-not-a-template\n',
  );
  assertRejected(root, ['RESTRICTED_PATH']);
});

test('accepts only the exact isolated runner slice paths', () => {
  const root = createFixture();
  writeFile(root, 'apps/agent-runner/README.md', '# slice\n');
  writeFile(root, 'apps/agent-runner/src/budget.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/budget.test.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/egress-client.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/egress-client.test.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/open-broker-protocol.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/open-broker-protocol.test.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/open-runner-tool-turn.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/open-runner-tool-turn.test.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/permission-client.ts', 'export {};\n');
  writeFile(root, 'apps/agent-runner/src/permission-client.test.ts', 'export {};\n');
  assert.equal(runBoundary([root]).status, 0);
  writeFile(root, 'apps/agent-runner/src/extra.ts', 'export {};\n');
  assertRejected(root, ['PATH_OUT_OF_SEED_SCOPE']);
});

test('accepts only the exact isolated egress-gateway policy slice paths', () => {
  const root = createFixture();
  writeFile(root, 'apps/egress-gateway/README.md', '# slice\n');
  writeFile(root, 'apps/egress-gateway/src/agent-run-connector-policy.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/agent-run-connector-policy.test.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/agent-run-limits.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/agent-run-limits.test.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/allow-list.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/allow-list.test.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/audit.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/audit.test.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/connect-proxy.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/connect-proxy.test.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/forward.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/forward.test.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/handle-resolver.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/handle-resolver.test.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/server.ts', 'export {};\n');
  writeFile(root, 'apps/egress-gateway/src/server.test.ts', 'export {};\n');
  assert.equal(runBoundary([root]).status, 0);
  writeFile(root, 'apps/egress-gateway/src/extra.ts', 'export {};\n');
  assertRejected(root, ['PATH_OUT_OF_SEED_SCOPE']);
});

test('allows only the reviewed Prisma migration paths, not other SQL files', () => {
  const root = createFixture();
  const migrations = 'packages/db/prisma/migrations';
  for (const name of [
    '20261225000000_core_database_baseline',
    '20261226090000_installation_bootstrap_claims',
    '20261226140000_organization_cardinality_guard',
    '20261228120000_hosted_identity_adapter',
    '20261229090000_webhook_endpoint_deliveries',
    '20261231000000_core_connector_egress_catalog',
    '20261231060000_core_otel_export_config',
  ]) {
    writeFile(root, `${migrations}/${name}/migration.sql`, 'CREATE TABLE sample (id integer);\n');
  }
  assert.equal(runBoundary([root]).status, 0);

  writeFile(root, `${migrations}/20261227000000_unreviewed/migration.sql`, 'SELECT 1;\n');
  writeFile(root, 'packages/db/snapshot.sql', 'SELECT 1;\n');
  const report = assertRejected(root, ['RESTRICTED_PATH']);
  assert.deepEqual(pathsFor(report, 'RESTRICTED_PATH').sort(), [
    `${migrations}/20261227000000_unreviewed/migration.sql`,
    'packages/db/snapshot.sql',
  ]);
});

test('accepts only the reviewed ingest.enabled:false umbrella default and rejects nested values', () => {
  const root = createFixture();
  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    'deploymentMode: self_hosted\ningest:\n  enabled: false\n',
  );
  assert.equal(runBoundary([root]).status, 0);

  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    'deploymentMode: self_hosted\ningest:\n  enabled: true\n',
  );
  assertRejected(root, ['RESTRICTED_SETTING']);

  writeFile(
    root,
    'deploy/helm/headways/values.yaml',
    [
      'deploymentMode: self_hosted',
      'ingest:',
      '  enabled: false',
      '  ingress:',
      '    enabled: true',
      '',
    ].join('\n'),
  );
  assertRejected(root, ['RESTRICTED_SETTING']);
});

for (const chart of ['api', 'web']) {
  test(`allows only a disabled ${chart} chart in the shipped umbrella values`, () => {
    const root = createFixture();
    const path = 'deploy/helm/headways/values.yaml';
    writeFile(root, path, `deploymentMode: self_hosted\n${chart}:\n  enabled: false\n`);
    assert.equal(runBoundary([root]).status, 0);

    writeFile(root, path, `deploymentMode: self_hosted\n${chart}:\n  enabled: true\n`);
    assertRejected(root, ['RESTRICTED_SETTING']);

    writeFile(
      root,
      path,
      `deploymentMode: self_hosted\n${chart}:\n  enabled: false\n  image:\n    repository: registry.example.test/${chart}\n`,
    );
    assertRejected(root, ['RESTRICTED_SETTING']);
  });
}
