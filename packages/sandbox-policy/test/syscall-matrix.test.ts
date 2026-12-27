/**
 * Per-syscall accept/reject matrix.
 *
 * Two layers:
 *
 *   1. Profile-level static matrix — runs everywhere. Asserts that the
 *      bundled `agent.json` says what we think it says about every syscall
 *      we care about. This is the regression net for accidental allowlist
 *      expansion (someone adds `ptrace`, CI screams).
 *
 *   2. Runtime kernel matrix — Linux-only, marked `.skipIf(...)`. Spawns a
 *      tiny child under `spawnSandboxed()` that attempts a denied syscall
 *      via the `syscall(2)` glibc shim through a small Node native helper,
 *      and asserts the process is killed / returns EPERM. Requires the C
 *      helper binary from `apps/agent-runner/Dockerfile`; CI runs this
 *      inside the `kind` integration suite (T011). Local repro:
 *
 *        docker run --rm -it -v $PWD:/work -w /work \
 *          ghcr.io/headways/agent-runner:dev \
 *          pnpm --filter @headways/sandbox-policy test -- syscall-matrix
 */

import { describe, expect, it } from 'vitest';
import {
  loadProfile,
  syscallVerdict,
  buildLauncher,
  buildRunProfile,
  filterEnv,
  DEFAULT_PROFILE_PATH,
} from '../src/index.js';

import { accessSync, constants as fsConstants } from 'node:fs';

const isLinux = process.platform === 'linux';
const hasHelper = isLinux && (() => {
  try {
    accessSync('/usr/local/bin/headways-sandbox-helper', fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
})();

// (name, expected) pairs. Every entry that diverges from the profile is a
// regression — either the profile drifted or this matrix did. Fix the
// intentional side and keep the other honest.
const MATRIX: Array<[string, 'allow' | 'deny']> = [
  // ── File I/O the agent absolutely needs ────────────────────────────────
  ['read', 'allow'],
  ['write', 'allow'],
  ['openat', 'allow'],
  ['close', 'allow'],
  ['fstat', 'allow'],
  ['mkdirat', 'allow'],
  ['unlinkat', 'allow'],
  ['renameat2', 'allow'],
  ['getdents64', 'allow'],

  // ── Process / threading ───────────────────────────────────────────────
  ['clone', 'allow'],
  ['clone3', 'allow'],
  ['execve', 'allow'],
  ['exit_group', 'allow'],
  ['futex', 'allow'],
  ['rt_sigaction', 'allow'],

  // ── Memory ────────────────────────────────────────────────────────────
  ['mmap', 'allow'],
  ['mprotect', 'allow'],
  ['brk', 'allow'],

  // ── Time / random ─────────────────────────────────────────────────────
  ['clock_gettime', 'allow'],
  ['getrandom', 'allow'],
  ['nanosleep', 'allow'],

  // ── Sockets: allowed at syscall layer (AF_UNIX). Pod netns + NetworkPolicy
  //    kill AF_INET reachability — that's a kernel + k8s gate, not seccomp. ──
  ['socket', 'allow'],
  ['connect', 'allow'],
  ['sendmsg', 'allow'],

  // ── EXPLICITLY DENIED — these are the high-blast-radius primitives. ────
  ['ptrace', 'deny'],
  ['process_vm_readv', 'deny'],
  ['process_vm_writev', 'deny'],
  ['mount', 'deny'],
  ['umount2', 'deny'],
  ['pivot_root', 'deny'],
  ['chroot', 'deny'],
  ['bpf', 'deny'],
  ['perf_event_open', 'deny'],
  ['init_module', 'deny'],
  ['finit_module', 'deny'],
  ['delete_module', 'deny'],
  ['keyctl', 'deny'],
  ['add_key', 'deny'],
  ['request_key', 'deny'],
  ['setns', 'deny'],
  ['unshare', 'deny'],
  ['userfaultfd', 'deny'],
  ['kexec_load', 'deny'],
  ['reboot', 'deny'],
  ['settimeofday', 'deny'],
  ['clock_settime', 'deny'],
  ['acct', 'deny'],
  ['quotactl', 'deny'],
  ['name_to_handle_at', 'deny'],
  ['open_by_handle_at', 'deny'],
  ['iopl', 'deny'],
  ['ioperm', 'deny'],
  ['syslog', 'deny'],
  ['personality', 'deny'],

  // ── Implicit deny via default-action (not on either list) ──────────────
  ['__some_unknown_syscall__', 'deny'],
];

describe('sandbox profile — static syscall matrix', () => {
  it.each(MATRIX)('verdict(%s) === %s', async (name, expected) => {
    const profile = await loadProfile();
    expect(syscallVerdict(profile, name)).toBe(expected);
  });

  it('drops every capability', async () => {
    const profile = await loadProfile();
    expect(profile.capabilities.drop).toContain('all');
    expect(profile.capabilities.keep).toEqual([]);
    expect(profile.capabilities.no_new_privs).toBe(true);
    expect(profile.capabilities.ambient_clear).toBe(true);
    expect(profile.capabilities.bounding_clear).toBe(true);
    // The container already dropped all caps, so the launcher must not attempt
    // the cap-requiring per-process bounding-set drop.
    expect(profile.capabilities.container_dropped).toBe(true);
  });

  it('does not reassert the pod network namespace (cap-free launcher)', async () => {
    const profile = await loadProfile();
    expect(profile.namespaces.reassert_net).toBe(false);
  });

  it('caps NPROC, NOFILE, CPU, FSIZE (AS/DATA intentionally omitted)', async () => {
    const profile = await loadProfile();
    expect(profile.rlimits.RLIMIT_NPROC.hard).toBeLessThanOrEqual(1024);
    expect(profile.rlimits.RLIMIT_NOFILE.hard).toBeLessThanOrEqual(8192);
    // RLIMIT_AS/RLIMIT_DATA (virtual memory) are deliberately absent: V8 reserves
    // tens of GiB of virtual address space, so any practical cap aborts Node with
    // std::bad_alloc. Physical RAM is bounded by the container cgroup memory limit
    // instead — the correct knob. (PR #363)
    expect(profile.rlimits.RLIMIT_AS).toBeUndefined();
    expect(profile.rlimits.RLIMIT_DATA).toBeUndefined();
    expect(profile.rlimits.RLIMIT_CPU.hard).toBeGreaterThan(0);
    expect(profile.rlimits.RLIMIT_FSIZE.hard).toBeGreaterThan(0);
    expect(profile.rlimits.RLIMIT_CORE.hard).toBe(0);
    expect(profile.rlimits.RLIMIT_MEMLOCK.hard).toBe(0);
  });
});

describe('launcher chain construction', () => {
  it('chains setpriv → prlimit → helper → cmd (cap-free: no nsenter / bounding-set)', async () => {
    const profile = await loadProfile();
    const [cmd, args] = buildLauncher({
      profile,
      helperBin: '/usr/local/bin/headways-sandbox-helper',
      profilePath: DEFAULT_PROFILE_PATH,
      command: '/usr/bin/node',
      args: ['agent.js'],
    });
    // No nsenter (needs CAP_SYS_ADMIN) — setpriv is the head of the chain.
    expect(cmd).toBe('setpriv');
    expect(args).not.toContain('nsenter');
    expect(args).toContain('--no-new-privs');
    expect(args).toContain('--ambient-caps=-all');
    // container_dropped → no per-process bounding/inh drop (needs CAP_SETPCAP).
    expect(args).not.toContain('--bounding-set=-all');
    expect(args).not.toContain('--inh-caps=-all');
    expect(args).toContain('prlimit');
    expect(args.some((a) => a.startsWith('--nproc='))).toBe(true);
    expect(args.some((a) => a.startsWith('--nofile='))).toBe(true);
    expect(args.some((a) => a.startsWith('--cpu='))).toBe(true);
    // RLIMIT_AS removed (PR #363) → the chain no longer emits --as.
    expect(args.some((a) => a.startsWith('--as='))).toBe(false);
    expect(args).toContain('/usr/local/bin/headways-sandbox-helper');
    expect(args).toContain('/usr/bin/node');
    expect(args).toContain('agent.js');
  });

  it('degrades gracefully when the helper binary is absent', async () => {
    const profile = await loadProfile();
    const [cmd, args] = buildLauncher({
      profile,
      helperBin: null,
      profilePath: DEFAULT_PROFILE_PATH,
      command: '/usr/bin/node',
      args: ['agent.js'],
    });
    expect(args).not.toContain('/usr/local/bin/headways-sandbox-helper');
    // Still applies setpriv (head) + prlimit.
    expect(cmd).toBe('setpriv');
    expect(args).toContain('prlimit');
    expect(args).toContain('/usr/bin/node');
  });
});

describe('per-run profile', () => {
  it('adds the run workspace + CLI writable dirs and references the file in the launcher', async () => {
    const base = await loadProfile();
    // The base no longer carries a workspace placeholder — buildRunProfile adds it.
    expect(base.landlock.rules.map((r) => r.path)).not.toContain('/sandbox/workspace');

    const ws = '/sandbox/tasks/task_1/workspaces/thread_1';
    const home = '/home/headways';
    const runProfile = buildRunProfile(base, { workspaceDir: ws, writableDirs: [home] });

    const paths = runProfile.landlock.rules.map((r) => r.path);
    expect(paths).toContain(ws);
    expect(paths).toContain(home); // CLI state dir (~/.claude session/config)
    expect(paths).toContain('/app'); // system reads preserved
    // Both the workspace and the CLI state dir are writable.
    expect(runProfile.landlock.rules.find((r) => r.path === ws)?.access).toContain('write_file');
    expect(runProfile.landlock.rules.find((r) => r.path === home)?.access).toContain('write_file');

    // The launcher passes the per-run profile file to the helper.
    const [, args] = buildLauncher({
      profile: runProfile,
      helperBin: '/usr/local/bin/headways-sandbox-helper',
      profilePath: '/sandbox/tasks/task_1/.run-profiles/thread_1.json',
      command: '/usr/bin/node',
      args: ['cli.js'],
    });
    expect(args).toContain('/sandbox/tasks/task_1/.run-profiles/thread_1.json');
  });

  it('does not alias the base profile access arrays', async () => {
    const base = await loadProfile();
    const ws = '/sandbox/tasks/t/workspaces/th';
    const runProfile = buildRunProfile(base, { workspaceDir: ws });
    const wsRule = runProfile.landlock.rules.find((r) => r.path === ws)!;
    // Mutating the run rule must not touch any base rule's access array.
    wsRule.access.push('execute');
    for (const r of base.landlock.rules) {
      expect(r.access).not.toBe(wsRule.access);
    }
  });
});

describe('env filtering', () => {
  it('filterEnv restricts to the profile env_allowlist', async () => {
    const profile = await loadProfile();
    const filtered = filterEnv(
      { ANTHROPIC_API_KEY: 'sk', PATH: '/bin', POD_SECRET: 'leak', SOME_RANDOM: 'x' },
      profile,
    );
    expect(filtered.ANTHROPIC_API_KEY).toBe('sk'); // allowlisted (model cred)
    expect(filtered.PATH).toBe('/bin');
    expect(filtered.POD_SECRET).toBeUndefined(); // not allowlisted → stripped
    expect(filtered.SOME_RANDOM).toBeUndefined();
  });

  it('keeps the baked Python runtime env through filterEnv', async () => {
    const profile = await loadProfile();
    // The agent-runner sets these for every tool subprocess; if any is missing
    // from the allowlist, filterEnv strips it and `python` isn't the venv.
    const pythonEnv = {
      PATH: '/venv/bin:/usr/bin',
      VIRTUAL_ENV: '/usr/local/share/headways/python/venv',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONNOUSERSITE: '1',
      MPLBACKEND: 'Agg',
      MPLCONFIGDIR: '/cfg/scratch/matplotlib',
      XDG_CACHE_HOME: '/cfg/scratch/xdg',
      OPENBLAS_NUM_THREADS: '1',
      OMP_NUM_THREADS: '1',
      MKL_NUM_THREADS: '1',
      NUMEXPR_NUM_THREADS: '1',
      HEADWAYS_PYTHON_RUNTIME_MANIFEST: '/usr/local/share/headways/python/runtime.json',
    };
    const filtered = filterEnv(pythonEnv, profile);
    for (const [k, v] of Object.entries(pythonEnv)) expect(filtered[k]).toBe(v);
  });
});

// ──────────────────────────────────────────────────────────────────────────
// Runtime kernel matrix (Linux + helper required)
// ──────────────────────────────────────────────────────────────────────────
// The runtime kernel matrix (actually spawning a probe under the helper and
// asserting the kernel denies forbidden syscalls / fs access) now lives in
// `enforcement.test.ts` — it gates on the helper + probe binaries being
// present (CI `sandbox-enforcement` job + the agent-runner image) and runs the
// real `setpriv → prlimit → helper → probe` chain. This file keeps the static
// profile↔matrix agreement check (always-on), which is what `hasHelper`
// here documents the boundary of.
void hasHelper;
