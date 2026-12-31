import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const testFile = 'tests/acceptance/core-identity-route.test.ts';
const image = 'postgres:16-alpine';
const database = 'headways_core_identity_route';
const user = 'headways_core_identity_route';
const labelValue = 'core-identity-route';
const containerName = 'm24-core-identity-route-pg';
const runtimeSuite =
  'compiled Core identity receiver route over loopback HTTP and disposable PostgreSQL';
const optIn =
  process.argv.includes('--opt-in') || process.env.CORE_IDENTITY_ROUTE_ACCEPTANCE === '1';

if (!optIn) {
  console.error(
    'Refusing to start a database without --opt-in. Run `node tests/acceptance/core-identity-route-runner.mjs --opt-in` for the local disposable proof.',
  );
  process.exit(2);
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function contextEndpoint(name, configDir) {
  const metaRoot = join(configDir, 'contexts', 'meta');
  let entries;
  try {
    entries = readdirSync(metaRoot, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const metadata = readJsonFile(join(metaRoot, entry.name, 'meta.json'));
    if (metadata?.Name !== name) continue;
    const endpoint = metadata?.Endpoints?.docker?.Host;
    return typeof endpoint === 'string' ? endpoint : undefined;
  }
  return undefined;
}

function selectLocalDockerSocket(env) {
  if (env.DOCKER_TLS_VERIFY || env.DOCKER_CERT_PATH) {
    throw new Error('Refusing inherited Docker TLS selectors; only a local Unix socket is allowed');
  }
  const configDir = env.DOCKER_CONFIG?.trim() || join(homedir(), '.docker');
  const context = env.DOCKER_CONTEXT?.trim();
  const host = env.DOCKER_HOST?.trim();
  let endpoint;
  if (context) {
    if (context === 'default') {
      endpoint = host || 'unix:///var/run/docker.sock';
    } else {
      endpoint = contextEndpoint(context, configDir);
      if (!endpoint) {
        throw new Error(`Docker context "${context}" is not present in the local Docker config`);
      }
    }
  } else if (host) {
    endpoint = host;
  } else {
    const config = readJsonFile(join(configDir, 'config.json'));
    const currentContext = typeof config?.currentContext === 'string' ? config.currentContext : '';
    if (currentContext && currentContext !== 'default') {
      endpoint = contextEndpoint(currentContext, configDir);
      if (!endpoint) {
        throw new Error(
          `Docker current context "${currentContext}" is not present in the local Docker config`,
        );
      }
    } else {
      endpoint = 'unix:///var/run/docker.sock';
    }
  }
  if (!endpoint.startsWith('unix://')) {
    throw new Error('Refusing non-local Docker endpoint; only a local Unix socket is allowed');
  }
  const socketPath = endpoint.slice('unix://'.length);
  if (!socketPath.startsWith('/') || socketPath.includes('\0')) {
    throw new Error('Refusing invalid Docker Unix socket endpoint');
  }
  let metadata;
  try {
    metadata = statSync(socketPath);
  } catch {
    throw new Error('Docker Unix socket is not available locally');
  }
  if (!metadata.isSocket()) {
    throw new Error('Docker Unix endpoint is not a local socket');
  }
  return socketPath;
}

function isolatedEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of [
    'DATABASE_URL',
    'DIRECT_URL',
    'CORE_IDENTITY_ROUTE_URL',
    'CORE_IDENTITY_ROUTE_ACCEPTANCE',
    'CORE_IDENTITY_ROUTE_CLOUD_ENTRY',
    'CORE_API_ARTIFACT_URL',
    'CORE_API_ARTIFACT_ACCEPTANCE',
    'CORE_HOSTED_IDENTITY_URL',
    'CORE_HOSTED_IDENTITY_ACCEPTANCE',
    'CORE_HOSTED_IDENTITY_CLOUD_ENTRY',
    'CORE_WEBHOOK_ADMIN_API_URL',
    'CORE_WEBHOOK_ADMIN_API_ACCEPTANCE',
    'IDENTITY_RECEIVER_API_ENABLED',
    'IDENTITY_RECEIVER_AUDIENCE',
    'IDENTITY_RECEIVER_EXPECTED_SENDER',
    'IDENTITY_RECEIVER_EXPECTED_SUBJECT',
    'IDENTITY_RECEIVER_ADAPTER_ID',
    'IDENTITY_RECEIVER_ORGANIZATION_ID',
    'IDENTITY_RECEIVER_ISSUER',
    'IDENTITY_RECEIVER_COMPATIBLE_CORE',
    'IDENTITY_RECEIVER_DIRECTORY_DOMAINS',
    'CREDENTIAL_ENCRYPTION_KEY',
    'PGHOST',
    'PGPORT',
    'PGUSER',
    'PGDATABASE',
    'PGPASSWORD',
    'PGSERVICE',
    'PGSERVICEFILE',
    'PGSSLMODE',
    'DOCKER_HOST',
    'DOCKER_CONTEXT',
    'DOCKER_TLS_VERIFY',
    'DOCKER_CERT_PATH',
    'DOCKER_CONFIG',
    'COREPACK_ROOT',
    'COREPACK_HOME',
    'COREPACK_ENABLE_DOWNLOAD_PROMPT',
    'COREPACK_ENABLE_NETWORK',
    'npm_config_user_agent',
    'npm_execpath',
    'npm_node_execpath',
    'APP_URL',
    'BETTER_AUTH_SECRET',
    'BETTER_AUTH_URL',
    'BETTER_AUTH_TRUSTED_ORIGINS',
    'EMAIL_LOGIN_ENABLED',
    'HOST',
    'NODE_ENV',
    'PORT',
    'WEBHOOK_ADMIN_API_ENABLED',
    'CAPABILITY_GATE_ENABLED',
    'CAPABILITY_GATE_URL',
    'CAPABILITY_GATE_BEARER_TOKEN',
    'CAPABILITY_GATE_TIMEOUT_MS',
    'CONTROL_PLANE_API_ENABLED',
    'CONTROL_PLANE_MANAGEMENT_AUDIENCE',
    'CONTROL_PLANE_WORKLOAD_IDENTITY',
    'CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL',
    'CONTROL_PLANE_ORGANIZATION_LIMIT',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'GOOGLE_CLOUD_PROJECT',
    'GCP_PROJECT',
    'CLOUDSDK_CORE_PROJECT',
    'NODE_OPTIONS',
  ]) {
    delete env[key];
  }
  return {
    ...env,
    XDG_CACHE_HOME: env.XDG_CACHE_HOME?.trim() || '/tmp/m24-xdg-cache',
    CHECKPOINT_DISABLE: '1',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    ...extra,
  };
}

function dockerEnv(socketPath, configDir, extra = {}) {
  return isolatedEnv({
    ...extra,
    DOCKER_HOST: `unix://${socketPath}`,
    DOCKER_CONFIG: configDir,
  });
}

function dockerArgs(socketPath, args) {
  return ['--host', `unix://${socketPath}`, ...args];
}

function run(command, args, { env = isolatedEnv(), stdio = 'inherit', cwd = repoRoot } = {}) {
  const result = spawnSync(command, args, { cwd, env, stdio });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0] ?? ''} exited ${result.status ?? 'without a status'}`);
  }
  return result;
}

function capture(command, args, env = isolatedEnv()) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0] ?? ''} exited ${result.status ?? 'without a status'}`);
  }
  return result.stdout.trim();
}

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

async function waitForReady(containerId, socketPath, configDir) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const result = spawnSync(
      'docker',
      dockerArgs(socketPath, [
        'exec',
        containerId,
        'psql',
        '-U',
        user,
        '-d',
        database,
        '-Atc',
        'select 1;',
      ]),
      { env: dockerEnv(socketPath, configDir), stdio: 'ignore' },
    );
    if (result.status === 0) return;
    await sleep(500);
  }
  throw new Error('disposable PostgreSQL did not become ready');
}

async function waitForRemoval(containerId, socketPath, configDir) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = spawnSync('docker', dockerArgs(socketPath, ['inspect', containerId]), {
      env: dockerEnv(socketPath, configDir),
      stdio: 'ignore',
    });
    if (result.status !== 0) return true;
    await sleep(250);
  }
  return false;
}

let containerId;
let dockerSocket;
let dockerConfigDir;
let scratchDir;

try {
  dockerSocket = selectLocalDockerSocket(process.env);
  scratchDir = await mkdtemp(join(tmpdir(), 'headways-core-identity-route-'));
  dockerConfigDir = join(scratchDir, 'docker-config');
  await mkdir(dockerConfigDir, { recursive: true });
  await writeFile(join(dockerConfigDir, 'config.json'), '{}\n');

  const imageCheck = spawnSync('docker', dockerArgs(dockerSocket, ['image', 'inspect', image]), {
    env: dockerEnv(dockerSocket, dockerConfigDir),
    stdio: 'ignore',
  });
  if (imageCheck.status !== 0) {
    throw new Error(`${image} is not available locally; this command never pulls images`);
  }

  const existing = spawnSync(
    'docker',
    dockerArgs(dockerSocket, [
      'inspect',
      '--format',
      '{{index .Config.Labels "headways.m24"}}',
      containerName,
    ]),
    {
      env: dockerEnv(dockerSocket, dockerConfigDir),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
  if (existing.status === 0) {
    if (existing.stdout.trim() !== labelValue) {
      throw new Error(`refusing to replace unowned container ${containerName}`);
    }
    capture(
      'docker',
      dockerArgs(dockerSocket, ['rm', '-f', containerName]),
      dockerEnv(dockerSocket, dockerConfigDir),
    );
  }

  run('pnpm', ['--filter', '@headways/api', 'build'], { env: isolatedEnv() });

  // Build the sibling Cloud enterprise-services entry so the acceptance proof
  // exercises the real `createIdentityAdapterHttpsDelivery` client. Only its
  // git-ignored build output is written; Cloud source is untouched.
  const cloudRepo = resolve(repoRoot, '..', 'headways-cloud');
  const cloudManifest = resolve(cloudRepo, 'enterprise/apps/enterprise-services/package.json');
  if (!existsSync(cloudManifest)) {
    throw new Error(
      'headways-cloud enterprise-services is required for the Cloud wire compatibility proof',
    );
  }
  run('pnpm', ['--filter', '@headways-cloud/enterprise-services', 'build'], {
    env: isolatedEnv(),
    cwd: cloudRepo,
  });
  const cloudEntry = resolve(
    cloudRepo,
    'enterprise/apps/enterprise-services/dist/enterprise/apps/enterprise-services/src/index.js',
  );
  if (!existsSync(cloudEntry)) {
    throw new Error('Cloud enterprise-services build entry is missing');
  }

  const password = randomBytes(24).toString('hex');
  containerId = capture(
    'docker',
    dockerArgs(dockerSocket, [
      'run',
      '--rm',
      '-d',
      '--pull',
      'never',
      '--name',
      containerName,
      '--label',
      `headways.m24=${labelValue}`,
      '--label',
      'headways.scope=disposable-local-test',
      '-p',
      '127.0.0.1::5432',
      '-e',
      `POSTGRES_USER=${user}`,
      '-e',
      `POSTGRES_PASSWORD=${password}`,
      '-e',
      `POSTGRES_DB=${database}`,
      image,
    ]),
    dockerEnv(dockerSocket, dockerConfigDir),
  );
  if (!/^[0-9a-f]{64}$/.test(containerId)) {
    throw new Error('docker returned an unexpected container identifier');
  }
  const inspectedId = capture(
    'docker',
    dockerArgs(dockerSocket, ['inspect', '--format', '{{.Id}}', containerId]),
    dockerEnv(dockerSocket, dockerConfigDir),
  );
  const inspectedLabels = capture(
    'docker',
    dockerArgs(dockerSocket, [
      'inspect',
      '--format',
      '{{index .Config.Labels "headways.m24"}}={{index .Config.Labels "headways.scope"}}',
      containerId,
    ]),
    dockerEnv(dockerSocket, dockerConfigDir),
  );
  if (inspectedId !== containerId || inspectedLabels !== `${labelValue}=disposable-local-test`) {
    throw new Error('disposable container identity did not match the requested labels');
  }

  const mapping = capture(
    'docker',
    dockerArgs(dockerSocket, ['port', containerId, '5432/tcp']),
    dockerEnv(dockerSocket, dockerConfigDir),
  );
  const portMatch = /^127\.0\.0\.1:(\d+)$/.exec(mapping);
  if (!portMatch) throw new Error('disposable PostgreSQL is not bound to one loopback port');
  const port = portMatch[1];

  await waitForReady(containerId, dockerSocket, dockerConfigDir);
  const identity = capture(
    'docker',
    dockerArgs(dockerSocket, [
      'exec',
      containerId,
      'psql',
      '-U',
      user,
      '-d',
      database,
      '-Atc',
      "select current_database() || '|' || current_user;",
    ]),
    dockerEnv(dockerSocket, dockerConfigDir),
  );
  if (identity !== `${database}|${user}`) {
    throw new Error('connected PostgreSQL target did not match the disposable database identity');
  }
  const publicTables = capture(
    'docker',
    dockerArgs(dockerSocket, [
      'exec',
      containerId,
      'psql',
      '-U',
      user,
      '-d',
      database,
      '-Atc',
      "select count(*) from pg_tables where schemaname = 'public';",
    ]),
    dockerEnv(dockerSocket, dockerConfigDir),
  );
  if (publicTables !== '0') throw new Error('disposable PostgreSQL target is not empty');

  const databaseUrl = `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`;
  const databaseEnv = isolatedEnv({ DATABASE_URL: databaseUrl });
  console.log(
    `target container=${containerName} id=${containerId} loopbackPort=${port} database=${database}`,
  );
  run('pnpm', ['--filter', '@headways/db', 'exec', 'prisma', 'migrate', 'deploy'], {
    env: databaseEnv,
  });
  run(
    'pnpm',
    [
      '--filter',
      '@headways/db',
      'exec',
      'prisma',
      'migrate',
      'diff',
      '--from-schema-datasource',
      'prisma/schema.prisma',
      '--to-schema-datamodel',
      'prisma/schema.prisma',
      '--exit-code',
    ],
    { env: databaseEnv },
  );
  console.log('migrations: deploy + migrate diff --exit-code clean');
  console.log(`cloud wire client: ${cloudEntry}`);

  const reportPath = join(scratchDir, 'vitest.json');
  const testEnv = isolatedEnv({
    CORE_IDENTITY_ROUTE_URL: databaseUrl,
    CORE_IDENTITY_ROUTE_ACCEPTANCE: '1',
    CORE_IDENTITY_ROUTE_CLOUD_ENTRY: cloudEntry,
  });
  const testResult = spawnSync(
    'pnpm',
    ['exec', 'vitest', 'run', testFile, '--reporter=json', '--outputFile', reportPath],
    { cwd: repoRoot, env: testEnv, stdio: 'inherit' },
  );
  if (testResult.error) throw testResult.error;
  let report;
  try {
    report = JSON.parse(await readFile(reportPath, 'utf8'));
  } catch {
    report = undefined;
  }
  if (report) {
    const failedAssertions = (report.testResults ?? []).flatMap((result) =>
      (result.assertionResults ?? [])
        .filter((assertion) => assertion.status !== 'passed')
        .map((assertion) => `${assertion.fullName ?? 'unknown'} (${assertion.status})`),
    );
    if (failedAssertions.length > 0) {
      console.error(`failed assertions: ${failedAssertions.join('; ')}`);
      for (const result of report.testResults ?? []) {
        for (const assertion of result.assertionResults ?? []) {
          if (assertion.status === 'passed') continue;
          for (const message of assertion.failureMessages ?? []) {
            console.error(String(message).slice(0, 2000));
          }
        }
      }
    }
  }
  if (testResult.status !== 0) {
    throw new Error(`acceptance tests exited ${testResult.status ?? 'without a status'}`);
  }
  if (!report) throw new Error('acceptance JSON report is missing');
  const fileResult = (report.testResults ?? []).find(
    (result) => typeof result.name === 'string' && result.name.endsWith(testFile),
  );
  if (!fileResult) throw new Error('acceptance test file was absent from the JSON report');
  const assertions = fileResult.assertionResults ?? [];
  const runtimeAssertions = assertions.filter(
    (assertion) =>
      Array.isArray(assertion.ancestorTitles) && assertion.ancestorTitles.includes(runtimeSuite),
  );
  const notPassed = assertions.filter((assertion) => assertion.status !== 'passed');
  if (runtimeAssertions.length === 0) {
    throw new Error('runtime identity route assertions did not run');
  }
  if (notPassed.length > 0) {
    throw new Error(
      `acceptance assertions not passed: ${notPassed
        .map((assertion) => `${assertion.fullName ?? 'unknown'} (${assertion.status})`)
        .join(', ')}`,
    );
  }
  if (report.numFailedTests !== 0 || report.numPendingTests !== 0) {
    throw new Error('acceptance report includes failed or skipped tests');
  }
  console.log(
    `acceptance: ${report.numPassedTests}/${report.numTotalTests} passed; runtime=${runtimeAssertions.length}; skipped=0`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  if (containerId) {
    if (!dockerSocket || !dockerConfigDir) {
      console.error('refusing cleanup: no verified local Docker socket was selected');
      process.exitCode = 1;
    } else {
      const label = spawnSync(
        'docker',
        dockerArgs(dockerSocket, [
          'inspect',
          '--format',
          '{{index .Config.Labels "headways.m24"}}',
          containerId,
        ]),
        {
          env: dockerEnv(dockerSocket, dockerConfigDir),
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      );
      if (label.status === 0 && label.stdout.trim() === labelValue) {
        const removed = spawnSync('docker', dockerArgs(dockerSocket, ['rm', '-f', containerId]), {
          env: dockerEnv(dockerSocket, dockerConfigDir),
          stdio: 'inherit',
        });
        if (
          removed.status !== 0 ||
          !(await waitForRemoval(containerId, dockerSocket, dockerConfigDir))
        ) {
          console.error('disposable PostgreSQL container could not be removed');
          process.exitCode = 1;
        } else {
          console.log(`removed disposable container ${containerId}`);
        }
      } else {
        console.error('refusing cleanup: disposable container identity was not verified');
        process.exitCode = 1;
      }
    }
  }
  if (scratchDir) {
    await rm(scratchDir, { recursive: true, force: true });
  }
}
