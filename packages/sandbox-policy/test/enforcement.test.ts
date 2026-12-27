/**
 * Runtime sandbox-enforcement test (T087-runtime / kind path).
 *
 * Unlike `syscall-matrix.test.ts` (which statically checks the profile↔matrix
 * agreement, including the full `nsenter → setpriv → prlimit → helper` launcher
 * chain), this spawns the REAL helper directly —
 * `headways-sandbox-helper --profile … -- headways-syscall-probe` — and asserts
 * the kernel actually denied the forbidden operations. The helper self-applies
 * `no_new_privs` + seccomp + Landlock, so it needs no privileged launcher
 * wrapper; this matches the canonical in-pod invocation in
 * `sandbox-probe-job.yaml`. We deliberately do NOT run the full launcher chain
 * here: its pod-only steps (`nsenter --net=/proc/1/ns/net`, `setpriv
 * --bounding-set=-all`) require joining PID 1's netns and CAP_SETPCAP, which a
 * plain CI runner cannot do — they'd abort the chain before enforcement is ever
 * exercised. Those steps are covered statically by the matrix test.
 *
 * It is gated: it runs only when BOTH the helper and the probe binaries are
 * present (set by the CI `sandbox-enforcement` job and inside the agent-runner
 * image). On a dev box without them — or any non-Linux host — it skips, so
 * `pnpm test` stays green everywhere.
 *
 * Capability nuance (empirically true on Docker Desktop's LinuxKit kernel):
 *   - seccomp is essentially always available → SECCOMP_SOCKET must be blocked.
 *   - Landlock requires the LSM to be active (`/sys/kernel/security/lsm` lists
 *     `landlock`). When absent (e.g. Docker Desktop), the helper best-efforts
 *     past it, so we assert the escape-write is blocked ONLY when the LSM is
 *     present; otherwise we record it as informational (not a failure).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, accessSync, constants as fsConstants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DEFAULT_PROFILE_PATH } from '../src/index.js';

const HELPER_BIN = process.env.HEADWAYS_SANDBOX_HELPER_BIN ?? '/usr/local/bin/headways-sandbox-helper';
const PROBE_BIN = process.env.HEADWAYS_SANDBOX_PROBE_BIN ?? '/usr/local/bin/headways-syscall-probe';

function executable(path: string): boolean {
  try {
    accessSync(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function landlockActive(): boolean {
  try {
    return readFileSync('/sys/kernel/security/lsm', 'utf8').split(',').includes('landlock');
  } catch {
    return false;
  }
}

const isLinux = process.platform === 'linux';
const ready = isLinux && executable(HELPER_BIN) && executable(PROBE_BIN);

describe.skipIf(!ready)('runtime sandbox enforcement (helper + probe)', () => {
  it('seccomp denies socket(); Landlock denies escape-write when the LSM is active', async () => {
    // Run the helper directly (it self-applies no_new_privs + seccomp +
    // Landlock, then execs the probe) — same invocation as the in-pod
    // sandbox-probe Job, no privileged launcher wrapper needed.
    const res = spawnSync(
      HELPER_BIN,
      ['--profile', DEFAULT_PROFILE_PATH, '--', PROBE_BIN],
      {
        encoding: 'utf8',
        // Point the probe's escape target outside any Landlock-allowed tree.
        env: { ...process.env, PROBE_ESCAPE_PATH: '/headways-probe-escape' },
        timeout: 15_000,
      },
    );

    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    // The probe always prints all three lines (denials are errno, not SIGSYS).
    expect(out, `probe produced no parseable output:\n${out}`).toMatch(/ALLOWED_GETPID=ok/);

    // seccomp: socket(AF_INET) must be blocked.
    expect(out, `expected socket() blocked, got:\n${out}`).toMatch(/SECCOMP_SOCKET=blocked/);

    // Landlock: only assert denial when the LSM is actually active.
    if (landlockActive()) {
      expect(out, `Landlock LSM active but escape-write allowed:\n${out}`).toMatch(
        /LANDLOCK_ESCAPE_WRITE=blocked/,
      );
    } else {
      // Informational: helper best-efforts past a missing LSM. Don't fail.
       
      console.warn('[enforcement] Landlock LSM not active on this kernel — fs-escape assertion skipped');
    }
  });

  it('HEADWAYS_SANDBOX_ALLOW_INET=1 permits socket(AF_INET); FS confinement unchanged', () => {
    // The NetworkPolicy-bounded scope (T345): the helper bare-allows socket() so
    // the agent can reach the model API; egress is then bounded by the k8s
    // NetworkPolicy, not seccomp. Landlock FS confinement is unaffected.
    const res = spawnSync(HELPER_BIN, ['--profile', DEFAULT_PROFILE_PATH, '--', PROBE_BIN], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PROBE_ESCAPE_PATH: '/headways-probe-escape',
        HEADWAYS_SANDBOX_ALLOW_INET: '1',
      },
      timeout: 15_000,
    });

    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    expect(out, `expected socket() allowed under the inet flag, got:\n${out}`).toMatch(
      /SECCOMP_SOCKET=allowed/,
    );
    if (landlockActive()) {
      expect(out, `inet flag must not relax Landlock fs-escape:\n${out}`).toMatch(
        /LANDLOCK_ESCAPE_WRITE=blocked/,
      );
    }
  });
});
