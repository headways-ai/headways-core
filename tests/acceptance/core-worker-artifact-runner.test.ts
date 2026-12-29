import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const runner = resolve(repoRoot, 'tests/acceptance/core-worker-artifact-runner.mjs');
const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeTempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'headways-core-worker-artifact-runner-'));
  tempDirs.push(directory);
  return directory;
}

function installFakeDocker(directory: string): string {
  const bin = join(directory, 'bin');
  const log = join(directory, 'docker.log');
  mkdirSync(bin, { recursive: true });
  const executable = join(bin, 'docker');
  writeFileSync(executable, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$FAKE_DOCKER_LOG"\nexit 97\n', {
    mode: 0o755,
  });
  chmodSync(executable, 0o755);
  return log;
}

function cleanEnv(directory: string, extra: Record<string, string> = {}) {
  const env = { ...process.env };
  for (const key of [
    'DOCKER_HOST',
    'DOCKER_CONTEXT',
    'DOCKER_TLS_VERIFY',
    'DOCKER_CERT_PATH',
    'DOCKER_CONFIG',
    'DATABASE_URL',
    'CORE_WORKER_ARTIFACT_URL',
    'CORE_WORKER_ARTIFACT_ACCEPTANCE',
    'CREDENTIAL_ENCRYPTION_KEY',
    'DIRECT_URL',
    'PGHOST',
    'PGPORT',
    'PGUSER',
    'PGDATABASE',
    'PGPASSWORD',
    'PGSERVICE',
  ]) {
    delete env[key];
  }
  return {
    ...env,
    PATH: `${join(directory, 'bin')}:${env.PATH ?? ''}`,
    FAKE_DOCKER_LOG: join(directory, 'docker.log'),
    ...extra,
  };
}

function runWithFakeDocker(
  directory: string,
  extra: Record<string, string> = {},
  args: string[] = ['--opt-in'],
) {
  return spawnSync(process.execPath, [runner, ...args], {
    cwd: repoRoot,
    env: cleanEnv(directory, extra),
    encoding: 'utf8',
    timeout: 20_000,
  });
}

function writeRemoteContext(directory: string): string {
  const config = join(directory, 'docker-config');
  const metadataDirectory = join(config, 'contexts', 'meta', 'unapproved-remote');
  mkdirSync(metadataDirectory, { recursive: true });
  writeFileSync(
    join(config, 'config.json'),
    JSON.stringify({ currentContext: 'unapproved-remote' }),
  );
  writeFileSync(
    join(metadataDirectory, 'meta.json'),
    JSON.stringify({
      Name: 'unapproved-remote',
      Endpoints: { docker: { Host: 'tcp://192.0.2.1:2375', SkipTLSVerify: false } },
    }),
  );
  return config;
}

describe('Core worker artifact acceptance local Docker guard', () => {
  it('refuses to run without explicit opt-in before invoking Docker', () => {
    const directory = makeTempDirectory();
    const log = installFakeDocker(directory);

    const result = runWithFakeDocker(directory, {}, []);

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(2);
    expect(existsSync(log)).toBe(false);
    expect(result.stderr).toMatch(/--opt-in/);
  });

  it('rejects a remote DOCKER_HOST before invoking Docker', () => {
    const directory = makeTempDirectory();
    const log = installFakeDocker(directory);

    const result = runWithFakeDocker(directory, { DOCKER_HOST: 'tcp://192.0.2.1:2375' });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(existsSync(log)).toBe(false);
    expect(result.stderr).toMatch(/local Unix socket/i);
  });

  it('rejects a named remote Docker context before invoking Docker', () => {
    const directory = makeTempDirectory();
    const log = installFakeDocker(directory);
    const config = writeRemoteContext(directory);

    const result = runWithFakeDocker(directory, {
      DOCKER_CONTEXT: 'unapproved-remote',
      DOCKER_CONFIG: config,
    });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(existsSync(log)).toBe(false);
    expect(result.stderr).toMatch(/local Unix socket/i);
  });

  it('rejects an inherited Docker TLS selector before invoking Docker', () => {
    const directory = makeTempDirectory();
    const log = installFakeDocker(directory);

    const result = runWithFakeDocker(directory, { DOCKER_TLS_VERIFY: '1' });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(existsSync(log)).toBe(false);
    expect(result.stderr).toMatch(/Docker TLS selectors/i);
  });
});
