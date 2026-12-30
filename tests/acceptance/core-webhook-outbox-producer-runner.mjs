import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const testFile = 'tests/acceptance/core-webhook-outbox-producer.test.ts';
const image = 'postgres:16-alpine';
const database = 'headways_core_webhook_outbox_producer';
const user = 'headways_core_webhook_outbox_producer_test';
const labelValue = 'core-webhook-outbox-producer';
const runtimeSuite = 'Core webhook outbox producer over disposable PostgreSQL';
const prismaBin = resolve(repoRoot, 'packages/db/node_modules/.bin/prisma');
const vitestBin = resolve(repoRoot, 'node_modules/.bin/vitest');
const schemaPath = 'packages/db/prisma/schema.prisma';
const xdgCacheHome = '/tmp/m24-xdg-cache';
const optIn =
  process.argv.includes('--opt-in') || process.env.CORE_WEBHOOK_OUTBOX_PRODUCER_ACCEPTANCE === '1';

if (!optIn) {
  console.error(
    'Refusing to start a database without --opt-in. Use `node tests/acceptance/core-webhook-outbox-producer-runner.mjs --opt-in` for the local disposable proof.',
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
    'CORE_WEBHOOK_OUTBOX_PRODUCER_URL',
    'CORE_WEBHOOK_OUTBOX_PRODUCER_ACCEPTANCE',
    'CREDENTIAL_ENCRYPTION_KEY',
    'DIRECT_URL',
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
  ]) {
    delete env[key];
  }
  return {
    ...env,
    CHECKPOINT_DISABLE: '1',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
    XDG_CACHE_HOME: xdgCacheHome,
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

function run(command, args, { env = isolatedEnv(), stdio = 'inherit' } = {}) {
  const result = spawnSync(command, args, { cwd: repoRoot, env, stdio });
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
    const stderr = (result.stderr ?? '').trim();
    throw new Error(
      `${command} ${args[0] ?? ''} exited ${result.status ?? 'without a status'}${
        stderr ? `: ${stderr}` : ''
      }`,
    );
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
let containerName;
let dockerSocket;
let dockerConfigDir;
let scratchDir;

try {
  dockerSocket = selectLocalDockerSocket(process.env);
  run(prismaBin, ['generate', '--schema', schemaPath], {
    env: isolatedEnv({
      DATABASE_URL: 'postgresql://prisma_generate:unused@127.0.0.1:1/prisma_generate',
    }),
  });

  scratchDir = await mkdtemp(join(tmpdir(), 'm24-outbox-producer-'));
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

  const suffix = randomBytes(4).toString('hex');
  containerName = `m24-outbox-producer-pg-${suffix}`;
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
  run(prismaBin, ['migrate', 'deploy', '--schema', schemaPath], { env: databaseEnv });
  run(
    prismaBin,
    [
      'migrate',
      'diff',
      '--from-schema-datasource',
      schemaPath,
      '--to-schema-datamodel',
      schemaPath,
      '--exit-code',
    ],
    { env: databaseEnv },
  );

  const reportPath = join(scratchDir, 'vitest.json');
  const testEnv = isolatedEnv({
    CORE_WEBHOOK_OUTBOX_PRODUCER_URL: databaseUrl,
    CORE_WEBHOOK_OUTBOX_PRODUCER_ACCEPTANCE: '1',
  });
  const testResult = spawnSync(
    vitestBin,
    ['run', testFile, '--reporter=json', '--outputFile', reportPath],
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
        .map((assertion) => {
          const details = (assertion.failureMessages ?? []).join('\n').trim();
          return `${assertion.fullName ?? 'unknown'} (${assertion.status})${
            details ? `\n${details}` : ''
          }`;
        }),
    );
    if (failedAssertions.length > 0) {
      console.error(`failed assertions: ${failedAssertions.join('; ')}`);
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
    throw new Error('runtime database assertions did not run');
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
  if (!containerId && containerName && dockerSocket && dockerConfigDir) {
    const existing = spawnSync(
      'docker',
      dockerArgs(dockerSocket, ['inspect', '--format', '{{.Id}}', containerName]),
      {
        env: dockerEnv(dockerSocket, dockerConfigDir),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    if (existing.status === 0) containerId = existing.stdout.trim();
  }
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
        const stopped = spawnSync('docker', dockerArgs(dockerSocket, ['stop', containerId]), {
          env: dockerEnv(dockerSocket, dockerConfigDir),
          stdio: 'inherit',
        });
        let removed =
          stopped.status === 0 &&
          (await waitForRemoval(containerId, dockerSocket, dockerConfigDir));
        if (!removed) {
          spawnSync('docker', dockerArgs(dockerSocket, ['rm', '-f', containerId]), {
            env: dockerEnv(dockerSocket, dockerConfigDir),
            stdio: 'inherit',
          });
          removed = await waitForRemoval(containerId, dockerSocket, dockerConfigDir);
        }
        if (!removed) {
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
  if (scratchDir) await rm(scratchDir, { recursive: true, force: true });
}
