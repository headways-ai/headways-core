#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix, resolve } from 'node:path';

const rootFiles = new Set(
  `.dockerignore .github/workflows/ci.yml .github/workflows/publication-audit.yml
  .github/workflows/release-build.yml .gitignore .helmignore .prettierignore .prettierrc
  .terraformignore .vscode/settings.json AGENTS.md CODE_OF_CONDUCT.md CONTRIBUTING.md
  CONVENTIONS.md DESIGN.md GLOSSARY.md GOVERNANCE.md LICENSE LICENSE-MIT NOTICE README.md
  SECURITY.md SUPPORT.md THIRD_PARTY_NOTICES.md TRADEMARKS.md compose.yaml package.json
  pnpm-lock.yaml pnpm-workspace.yaml turbo.json`.split(/\s+/),
);
const rootDirs = new Set(['config', 'contracts', 'deploy', 'docs', 'packages', 'scripts', 'tests']);
const generated = new Set(
  `.git .cache .next .pnpm-store .react-router .turbo build coverage dist
  node_modules out storybook-static target`.split(/\s+/),
);
const required = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];
const dependencySections = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
const workspaceManifest =
  /^(?:packages\/[^/]+|apps\/(?:api|docs|ingest|web|worker))\/package\.json$/;
const workspacePatterns = new Set([
  'packages/*',
  'apps/api',
  'apps/docs',
  'apps/ingest',
  'apps/web',
  'apps/worker',
]);
const appPrefixes = ['apps/docs/'];
const appFiles = new Set([
  'apps/agent-runner/README.md',
  'apps/agent-runner/src/budget.ts',
  'apps/agent-runner/src/budget.test.ts',
  'apps/agent-runner/src/egress-client.ts',
  'apps/agent-runner/src/egress-client.test.ts',
  'apps/agent-runner/src/open-broker-protocol.ts',
  'apps/agent-runner/src/open-broker-protocol.test.ts',
  'apps/agent-runner/src/open-runner-tool-turn.ts',
  'apps/agent-runner/src/open-runner-tool-turn.test.ts',
  'apps/agent-runner/src/permission-client.ts',
  'apps/agent-runner/src/permission-client.test.ts',
  'apps/api/Dockerfile',
  'apps/api/README.md',
  'apps/api/eslint.config.mjs',
  'apps/api/package.json',
  'apps/api/src/app.ts',
  'apps/api/src/bootstrap/claim.ts',
  'apps/api/src/bootstrap/config.ts',
  'apps/api/src/capabilities.ts',
  'apps/api/src/capability-gate.ts',
  'apps/api/src/config.ts',
  'apps/api/src/control-plane-auth.ts',
  'apps/api/src/health.ts',
  'apps/api/src/identity/config.ts',
  'apps/api/src/identity/routes.ts',
  'apps/api/src/index.ts',
  'apps/api/src/middleware/org-admin.ts',
  'apps/api/src/otel/routes.ts',
  'apps/api/src/routes/control-plane/organizations.ts',
  'apps/api/src/routes/installation/execution-stop.ts',
  'apps/api/src/runs/funding.ts',
  'apps/api/src/runs/routes.ts',
  'apps/api/src/webhooks/routes.ts',
  'apps/api/test/capabilities.test.ts',
  'apps/api/test/capability-gate.test.ts',
  'apps/api/test/config.test.ts',
  'apps/api/test/control-plane-auth.test.ts',
  'apps/api/test/health.test.ts',
  'apps/api/test/identity-routes.test.ts',
  'apps/api/test/otel-routes.test.ts',
  'apps/api/test/runs-routes.test.ts',
  'apps/api/test/webhooks-routes.test.ts',
  'apps/api/tsconfig.json',
  'apps/api/tsup.config.ts',
  'apps/api/vitest.config.ts',
  'apps/egress-gateway/Dockerfile',
  'apps/egress-gateway/README.md',
  'apps/egress-gateway/src/agent-run-connector-policy.ts',
  'apps/egress-gateway/src/agent-run-connector-policy.test.ts',
  'apps/egress-gateway/src/agent-run-limits.ts',
  'apps/egress-gateway/src/agent-run-limits.test.ts',
  'apps/egress-gateway/src/allow-list.ts',
  'apps/egress-gateway/src/allow-list.test.ts',
  'apps/egress-gateway/src/audit.ts',
  'apps/egress-gateway/src/audit.test.ts',
  'apps/egress-gateway/src/connect-proxy.ts',
  'apps/egress-gateway/src/connect-proxy.test.ts',
  'apps/egress-gateway/src/forward.ts',
  'apps/egress-gateway/src/forward.test.ts',
  'apps/egress-gateway/src/handle-resolver.ts',
  'apps/egress-gateway/src/handle-resolver.test.ts',
  'apps/egress-gateway/src/server.ts',
  'apps/egress-gateway/src/server.test.ts',
  'apps/ingest/Dockerfile',
  'apps/ingest/README.md',
  'apps/ingest/eslint.config.mjs',
  'apps/ingest/package.json',
  'apps/ingest/src/index.ts',
  'apps/ingest/src/normalizer/chatgpt.ts',
  'apps/ingest/src/normalizer/claude.ts',
  'apps/ingest/src/normalizer/index.ts',
  'apps/ingest/src/server.ts',
  'apps/ingest/tests/unit/connectors/anthropic.test.ts',
  'apps/ingest/tests/unit/connectors/openai.test.ts',
  'apps/ingest/tests/unit/normalizer-dispatch.test.ts',
  'apps/ingest/tests/unit/normalizer.test.ts',
  'apps/ingest/tests/unit/server.test.ts',
  'apps/ingest/tsconfig.json',
  'apps/ingest/vitest.config.ts',
  'apps/web/Dockerfile',
  'apps/web/app/root.tsx',
  'apps/web/app/routes.ts',
  'apps/web/app/routes/_index.tsx',
  'apps/web/app/routes/api.auth.$.tsx',
  'apps/web/app/routes/bootstrap.tsx',
  'apps/web/app/routes/health.tsx',
  'apps/web/app/routes/login.tsx',
  'apps/web/app/routes/logout.tsx',
  'apps/web/app/routes/settings.otel.tsx',
  'apps/web/app/routes/settings.webhooks.tsx',
  'apps/web/app/routes/settings.workspace.tsx',
  'apps/web/eslint.config.mjs',
  'apps/web/package.json',
  'apps/web/react-router.config.ts',
  'apps/web/server/app.js',
  'apps/web/server/auth.server.ts',
  'apps/web/server/env.server.ts',
  'apps/web/server/index.js',
  'apps/web/server/session.server.ts',
  'apps/web/tsconfig.json',
  'apps/web/vite.config.ts',
  'apps/worker/Dockerfile',
  'apps/worker/README.md',
  'apps/worker/eslint.config.mjs',
  'apps/worker/package.json',
  'apps/worker/src/index.ts',
  'apps/worker/src/otel-drain.ts',
  'apps/worker/src/scheduler.ts',
  'apps/worker/src/webhook-credentials.ts',
  'apps/worker/src/webhook-delivery.ts',
  'apps/worker/src/workflows/source-evaluation.ts',
  'apps/worker/test/scheduler.test.ts',
  'apps/worker/tsconfig.json',
  'apps/worker/tsup.config.ts',
  'apps/worker/vitest.config.ts',
]);
const restrictedName =
  /^(?:\.env(?:\.|$)|\.npmrc$|\.yarnrc(?:\.|$)|\.pnpmfile\.|\.netrc$|\.pypirc$|\.git-credentials$|\.gitmodules$|\.htpasswd$|(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:\.|$)|authorized_keys$|values.*prod.*\.ya?ml$|(?:credentials|service[-_]?account|secrets?).*\.(?:json|ya?ml|toml|ini|conf|txt)$)|kubeconfig|\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ppk|ovpn|tfstate(?:\..*)?|tfplan|tfvars(?:\.json)?|sqlite3?|db|sql|dump|bak|mdb|env)$/i;
const registryKey = /registry(?:url|server|host)?$|registries$/i;
const privateScope = /^@headways-[a-z0-9-]+\//i;
const packageSpecifier = /^(@[^/@]+\/[^/@]+|[^/@]+)(?:@(.+))?$/;
const helmValues = 'deploy/helm/headways/values.yaml';
const reviewedTemplateKinds = new Map([
  ['deploy/helm/headways/charts/api/templates/serviceaccount.yaml', 'ServiceAccount'],
  ['deploy/helm/headways/charts/agent-runner/templates/serviceaccount.yaml', 'ServiceAccount'],
  ['deploy/helm/headways/charts/egress-gateway/templates/serviceaccount.yaml', 'ServiceAccount'],
  ['deploy/helm/headways/charts/web/templates/serviceaccount.yaml', 'ServiceAccount'],
  ['deploy/helm/headways/charts/worker/templates/serviceaccount.yaml', 'ServiceAccount'],
  ['deploy/helm/headways/charts/pgcat/templates/secret-config.yaml', 'Secret'],
  ['deploy/helm/headways/charts/pgcat/templates/serviceaccount.yaml', 'ServiceAccount'],
  ['deploy/helm/headways/charts/ingest/templates/serviceaccount.yaml', 'ServiceAccount'],
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function reviewedTemplate(path, root) {
  const kind = reviewedTemplateKinds.get(path);
  if (kind === undefined) return false;
  try {
    const content = readFileSync(resolve(root, path), 'utf8');
    return content.includes('{{') && new RegExp(`^kind:\\s*${kind}\\s*$`, 'm').test(content);
  } catch {
    return false;
  }
}

const reviewedMigrationPaths = new Set([
  'packages/db/prisma/migrations/20261225000000_core_database_baseline/migration.sql',
  'packages/db/prisma/migrations/20261226090000_installation_bootstrap_claims/migration.sql',
  'packages/db/prisma/migrations/20261226140000_organization_cardinality_guard/migration.sql',
  'packages/db/prisma/migrations/20261228120000_hosted_identity_adapter/migration.sql',
  'packages/db/prisma/migrations/20261229090000_webhook_endpoint_deliveries/migration.sql',
  'packages/db/prisma/migrations/20261231000000_core_connector_egress_catalog/migration.sql',
  'packages/db/prisma/migrations/20261231060000_core_otel_export_config/migration.sql',
]);

function restrictedPath(path, root) {
  if (reviewedMigrationPaths.has(path) || reviewedTemplate(path, root)) return false;
  return (
    path.split('/').includes('.terraform') ||
    restrictedName.test(posix.basename(path)) ||
    (path.startsWith('.vscode/') && !rootFiles.has(path))
  );
}

function repositoryPaths(root) {
  const paths = new Set();
  let fromGit = false;
  try {
    if (lstatSync(resolve(root, '.git'))) {
      const files = execFileSync(
        'git',
        ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
        {
          cwd: root,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      );
      for (const path of files.split('\0').filter(Boolean)) paths.add(path);
      fromGit = true;
    }
  } catch {
    // Exported source trees have no Git metadata.
  }
  function walk(dir = '') {
    for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (restrictedPath(path, root)) paths.add(path);
      else if (generated.has(entry.name) || entry.name === '.DS_Store') continue;
      else if (entry.isDirectory()) walk(path);
      else if (!fromGit) paths.add(path);
    }
  }
  walk();
  return paths;
}

function publicRegistry(url) {
  if (typeof url !== 'string' || !url.startsWith('https://')) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === 'https://registry.npmjs.org' &&
      !parsed.username &&
      !parsed.password &&
      !parsed.href.includes('?') &&
      !parsed.href.includes('#')
    );
  } catch {
    return false;
  }
}

function inspect(root, parseYaml) {
  const findings = new Map();
  const files = new Set();
  function add(code, path) {
    findings.set(`${path}\0${code}`, { code, path });
  }
  for (const path of repositoryPaths(root)) {
    let stat;
    try {
      stat = lstatSync(resolve(root, path));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (restrictedPath(path, root)) add('RESTRICTED_PATH', path);
    else if (
      !(
        rootFiles.has(path) ||
        (path.includes('/') &&
          (rootDirs.has(path.split('/')[0]) ||
            appFiles.has(path) ||
            appPrefixes.some((prefix) => path.startsWith(prefix))))
      )
    ) {
      add('PATH_OUT_OF_SEED_SCOPE', path);
    }
    if (stat.isSymbolicLink()) add('SYMLINK_NOT_ALLOWED', path);
    else if (stat.isFile()) files.add(path);
  }
  for (const path of required) if (!files.has(path)) add('REQUIRED_FILE_MISSING', path);

  function config(path, objectRequired = true) {
    if (!files.has(path)) return null;
    try {
      const content = readFileSync(resolve(root, path), 'utf8');
      const parsed = path.endsWith('.json') ? JSON.parse(content) : parseYaml(content);
      if (!objectRequired || isObject(parsed)) return parsed;
    } catch {
      // Parser errors can contain configuration values.
    }
    add('INVALID_CONFIG', path);
    return null;
  }
  function settings(path, value, allowed) {
    if (Object.keys(value).some((key) => !allowed.includes(key))) add('RESTRICTED_SETTING', path);
  }
  function registries(path, value) {
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (registryKey.test(key) && !publicRegistry(child)) add('PRIVATE_REGISTRY_REFERENCE', path);
      registries(path, child);
    }
  }

  const workspace = config('pnpm-workspace.yaml');
  if (workspace) {
    const path = 'pnpm-workspace.yaml';
    settings(path, workspace, ['packages', 'auditConfig']);
    registries(path, workspace);
    if (
      !Array.isArray(workspace.packages) ||
      workspace.packages.length === 0 ||
      new Set(workspace.packages).size !== workspace.packages.length ||
      !workspace.packages.includes('packages/*') ||
      !workspace.packages.every((entry) => workspacePatterns.has(entry))
    ) {
      add('WORKSPACE_PATTERN_OUT_OF_SCOPE', path);
    }
    if (
      workspace.auditConfig !== undefined &&
      (!isObject(workspace.auditConfig) ||
        Object.keys(workspace.auditConfig).some((key) => key !== 'ignoreGhsas'))
    )
      add('RESTRICTED_SETTING', path);
  }

  const manifests = new Map();
  const names = new Set();
  const importers = new Set(['.']);
  for (const path of files) {
    if (posix.basename(path) !== 'package.json') continue;
    if (path !== 'package.json' && !workspaceManifest.test(path)) {
      add('WORKSPACE_MANIFEST_OUT_OF_SCOPE', path);
      continue;
    }
    const manifest = config(path);
    if (!manifest) continue;
    manifests.set(path, manifest);
    if (path === 'package.json') continue;
    importers.add(posix.dirname(path));
    if (typeof manifest.name !== 'string' || !manifest.name) add('PACKAGE_NAME_MISSING', path);
    else if (names.has(manifest.name)) add('PACKAGE_NAME_DUPLICATE', path);
    else names.add(manifest.name);
  }
  function dependency(path, name, source, importer) {
    if (privateScope.test(name)) add('PRIVATE_DEPENDENCY_SCOPE', path);
    if (
      (name.startsWith('@headways/') ||
        (typeof source === 'string' && source.startsWith('workspace:'))) &&
      !names.has(name)
    ) {
      add('WORKSPACE_REFERENCE_UNRESOLVED', path);
    }
    if (typeof source !== 'string') return;
    const spec = source.trim();
    if (spec.startsWith('link:') && importer !== undefined) {
      const target = spec.slice(5);
      const resolved = posix.normalize(posix.join(importer, target)).replace(/\/$/, '');
      if (
        posix.isAbsolute(target) ||
        target.includes('\\') ||
        resolved === '.' ||
        !importers.has(resolved)
      ) {
        add('LOCKFILE_LINK_OUT_OF_SCOPE', path);
      }
    } else if (spec.startsWith('npm:')) {
      const target = packageSpecifier.exec(spec.slice(4));
      if (!target || target[2]?.startsWith('npm:')) add('UNREVIEWED_DEPENDENCY_SOURCE', path);
      else dependency(path, target[1], target[2]);
    } else if (/^https?:/i.test(spec)) {
      if (!publicRegistry(spec)) add('PRIVATE_REGISTRY_REFERENCE', path);
    } else if (!spec.startsWith('workspace:') && /[:/\\#]/.test(spec)) {
      add('UNREVIEWED_DEPENDENCY_SOURCE', path);
    }
  }
  function overrides(path, entries = {}) {
    for (const [selector, source] of Object.entries(entries)) {
      for (const name of selector.split('>'))
        dependency(path, packageSpecifier.exec(name)?.[1] ?? name);
      dependency(path, '', source);
    }
  }
  for (const [path, manifest] of manifests) {
    dependency(path, manifest.name ?? '');
    if (manifest.workspaces !== undefined) add('WORKSPACE_PATTERN_OUT_OF_SCOPE', path);
    if (isObject(manifest.publishConfig)) {
      settings(path, manifest.publishConfig, ['access', 'registry', 'tag']);
      registries(path, manifest.publishConfig);
    }
    for (const section of dependencySections) {
      if (manifest[section] === undefined) continue;
      if (!isObject(manifest[section])) add('INVALID_CONFIG', path);
      else
        for (const [name, source] of Object.entries(manifest[section]))
          dependency(path, name, source);
    }
    overrides(path, manifest.overrides);
    overrides(path, manifest.pnpm?.overrides);
  }

  const lockPath = 'pnpm-lock.yaml';
  const lock = config(lockPath);
  if (lock) {
    if (isObject(lock.settings))
      settings(lockPath, lock.settings, ['autoInstallPeers', 'excludeLinksFromLockfile']);
    registries(lockPath, lock.settings);
    if (!isObject(lock.importers)) add('INVALID_CONFIG', lockPath);
    else {
      for (const importer of importers)
        if (!Object.hasOwn(lock.importers, importer)) add('LOCKFILE_IMPORTER_MISSING', lockPath);
      for (const [importer, entry] of Object.entries(lock.importers)) {
        if (!importers.has(importer)) add('LOCKFILE_IMPORTER_OUT_OF_SCOPE', lockPath);
        for (const section of dependencySections) {
          for (const [name, ref] of Object.entries(entry?.[section] ?? {})) {
            dependency(lockPath, name, ref?.specifier ?? ref, importer);
            const version = ref?.version ?? ref;
            const source =
              typeof version === 'string' && /^\d/.test(version) ? version.split('(')[0] : version;
            dependency(lockPath, name, source, importer);
          }
        }
      }
    }
    for (const section of ['packages', 'snapshots']) {
      for (const [key, entry] of Object.entries(lock[section] ?? {})) {
        const parsed = packageSpecifier.exec(key.split('(')[0]);
        dependency(lockPath, parsed?.[1] ?? key, parsed?.[2]);
        for (const source of [entry?.resolution?.tarball, entry?.resolution?.url])
          dependency(lockPath, '', source);
        if (entry?.resolution?.repo || entry?.resolution?.directory)
          add('UNREVIEWED_DEPENDENCY_SOURCE', lockPath);
      }
    }
    overrides(lockPath, lock.overrides);
  }

  const editorPath = '.vscode/settings.json';
  const editor = config(editorPath);
  if (editor) {
    settings(editorPath, editor, ['typescript.tsdk']);
    if (
      editor['typescript.tsdk'] !== undefined &&
      editor['typescript.tsdk'] !== 'node_modules/typescript/lib'
    ) {
      add('RESTRICTED_SETTING', editorPath);
    }
  }
  for (const path of files) {
    if (
      !path.startsWith('deploy/') ||
      !/\.(?:json|ya?ml)$/.test(path) ||
      path.includes('/templates/')
    )
      continue;
    const document = config(path, false);
    if (path === helmValues && isObject(document)) {
      const optionalCharts = ['pgcat', 'ingest', 'api', 'web'];
      settings(path, document, ['deploymentMode', ...optionalCharts]);
      for (const name of optionalCharts) {
        if (document[name] !== undefined) {
          const value = document[name];
          if (!isObject(value) || Object.keys(value).length !== 1 || value.enabled !== false)
            add('RESTRICTED_SETTING', path);
        }
      }
    }
    registries(path, document);
  }
  return {
    findings: [...findings.values()].sort(
      (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
    ),
    scanned: {
      files: files.size,
      workspacePackages: importers.size - 1,
      lockfileImporters: Object.keys(lock?.importers ?? {}).length,
    },
  };
}

function main(args) {
  let json = false;
  if (args.includes('--json')) {
    json = true;
    args = args.filter((arg) => arg !== '--json');
  }
  if (args[0] === '--root' && args.length === 2) args = args.slice(1);
  if (args.length > 1 || args[0]?.startsWith('-')) return 'USAGE';
  const root = resolve(args[0] ?? '.');
  try {
    if (!lstatSync(root).isDirectory()) return 'ROOT_NOT_DIRECTORY';
  } catch {
    return 'ROOT_NOT_DIRECTORY';
  }
  let parse;
  try {
    ({ parse } = createRequire(import.meta.url)('yaml'));
  } catch {
    return 'RUNTIME_DEPENDENCY_MISSING';
  }
  const { findings, scanned } = inspect(root, parse);
  const ok = findings.length === 0;
  if (json) console.log(JSON.stringify({ ok, scanned, findings }));
  else {
    const counts = `files=${scanned.files} packages=${scanned.workspacePackages} importers=${scanned.lockfileImporters}`;
    console.log(
      ok ? `boundary: PASS ${counts}` : `boundary: FAIL findings=${findings.length} ${counts}`,
    );
    for (const { code, path } of findings)
      console.log(`FAIL ${code} ${path.replace(/[\r\n]/g, ' ')}`);
  }
  process.exitCode = ok ? 0 : 1;
}

let error;
try {
  error = main(process.argv.slice(2));
} catch {
  error = 'INTERNAL_ERROR';
}
if (error) {
  console.error(`boundary: error ${error}`);
  process.exitCode = 2;
}
