/**
 * Apply the hardened Linux sandbox profile (Landlock + seccomp-bpf + netns +
 * cap drops + RLIMITs) to a child process.
 *
 * Strategy
 * ────────
 * Linux-only enforcement. macOS / Windows return a no-op with a warn — the
 * real kernel enforcement lives inside the Pod (constitution §VIII). Local
 * dev should never rely on this for security.
 *
 * Node has no first-party Landlock/seccomp APIs and pulling C bindings into
 * the Turbo workspace via FFI is fragile. We instead synthesize a launcher
 * command that chains the right system tools the kernel ships with:
 *
 *   unshare ‹ns flags› setpriv ‹caps + no-new-privs› prlimit ‹rlimits› \
 *     headways-sandbox-helper --profile=<path> -- <real argv...>
 *
 * `headways-sandbox-helper` is a tiny C binary shipped with the agent-runner
 * image (built in the Dockerfile at `apps/agent-runner/Dockerfile`). It does
 * the two things `setpriv`/`prlimit` cannot:
 *
 *   1. installs the Landlock ruleset (landlock_create_ruleset / add_rule /
 *      restrict_self) over `profile.landlock.rules`, and
 *   2. installs the seccomp-bpf filter (prctl(PR_SET_NO_NEW_PRIVS) +
 *      seccomp(SECCOMP_SET_MODE_FILTER, …)) translated from
 *      `profile.seccomp.syscalls`.
 *
 * If the helper binary is missing we fall back to a degraded mode that
 * applies only what plain `unshare`/`setpriv`/`prlimit` can do, and we log a
 * loud warning. Production images must include the helper — the integration
 * tests under `test/syscall-matrix.test.ts` verify it.
 */

import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { loadProfile, type SandboxProfile, DEFAULT_PROFILE_PATH } from './profile.js';

/** Default install path of the Landlock/seccomp helper in the agent-runner image. */
export const DEFAULT_HELPER_BIN = '/usr/local/bin/headways-sandbox-helper';

const HELPER_BIN = process.env.HEADWAYS_SANDBOX_HELPER_BIN ?? DEFAULT_HELPER_BIN;

/**
 * T327: when `SANDBOX_REQUIRED=1` (set in the prod K8s values, NEVER in the dev
 * image), refuse to launch an agent that cannot be confined. Degraded mode
 * (non-Linux dev box, missing helper) is only tolerated when this is unset.
 */
function sandboxRequired(): boolean {
  return process.env.SANDBOX_REQUIRED === '1';
}

export type ApplyProfileOpts = {
  /** Path to the sandbox profile JSON. Defaults to the bundled agent profile. */
  profilePath?: string;
  /** Pre-loaded profile (overrides profilePath if both are given). */
  profile?: SandboxProfile;
};

export type SandboxSpawnOptions = SpawnOptions & {
  sandbox?: ApplyProfileOpts;
};

/**
 * Spawn a child process under the hardened sandbox profile.
 *
 * On Linux, builds a launcher chain (`unshare` → `setpriv` → `prlimit` →
 * helper) that re-enters the pod's network namespace, drops every capability
 * plus ambient/bounding, sets `no_new_privs`, applies RLIMITs, then enters
 * Landlock + seccomp before exec'ing the real command.
 *
 * On non-Linux, prints a single dev-mode warning and spawns the command
 * directly with no isolation. The Pod profile is the only thing trusted in
 * production.
 */
export async function spawnSandboxed(
  command: string,
  args: readonly string[] = [],
  options: SandboxSpawnOptions = {},
): Promise<ChildProcess> {
  const { sandbox, env, ...rest } = options;

  if (process.platform !== 'linux') {
    if (sandboxRequired()) {
      // Fail closed (T327): never run an unconfined agent when the deployment
      // declared sandboxing mandatory.
      throw new Error(
        `[sandbox-policy] SANDBOX_REQUIRED=1 but platform is ${process.platform} (no Landlock/seccomp) — refusing to launch an unconfined agent`,
      );
    }
    // Constitution §VIII: real enforcement is only in the Pod. Warn loudly so
    // that no one accidentally ships an unsandboxed agent because their dev
    // box was a Mac.
     
    console.warn(
      '[sandbox-policy] non-Linux platform (%s) — spawning %s with NO sandbox enforcement. Production runs MUST be on Linux.',
      process.platform,
      command,
    );
    return spawn(command, args, { env, ...rest });
  }

  const profile = sandbox?.profile ?? (await loadProfile(sandbox?.profilePath ?? DEFAULT_PROFILE_PATH));
  const filteredEnv = filterEnv(env ?? process.env, profile);

  const helperAvailable = await fileExists(HELPER_BIN, fsConstants.X_OK);
  if (!helperAvailable) {
    if (sandboxRequired()) {
      // Fail closed (T327): the prod image MUST ship the helper. Without it
      // there is no Landlock/seccomp — refuse rather than run unconfined.
      throw new Error(
        `[sandbox-policy] SANDBOX_REQUIRED=1 but helper ${HELPER_BIN} is missing/not executable — refusing to launch an unconfined agent`,
      );
    }
     
    console.warn(
      '[sandbox-policy] DEGRADED MODE: %s missing or not executable. Landlock + seccomp filters will NOT be applied. unshare/setpriv/prlimit will still be applied. Rebuild the agent-runner image with the helper bin to restore full isolation.',
      HELPER_BIN,
    );
  }

  const [launcherCmd, launcherArgs] = buildLauncher({
    profile,
    helperBin: helperAvailable ? HELPER_BIN : null,
    profilePath: sandbox?.profilePath ?? DEFAULT_PROFILE_PATH,
    command,
    args,
  });

  return spawn(launcherCmd, launcherArgs, {
    ...rest,
    env: filteredEnv,
  });
}

/**
 * Apply the sandbox profile to an already-spawned child process. This is the
 * weaker variant: most isolation primitives (caps, netns, no-new-privs,
 * Landlock self-restrict, seccomp filter) must be installed BEFORE the agent
 * binary runs. We can still tighten RLIMITs post-hoc via `prlimit --pid`,
 * which is what this entrypoint does — and we throw on non-Linux/no-pid.
 *
 * Prefer `spawnSandboxed()` for new code. `applyProfile()` exists for the
 * lifecycle-hook surface where we are handed an externally-spawned subprocess.
 */
export async function applyProfile(opts: {
  profilePath?: string;
  profile?: SandboxProfile;
  pid: number;
}): Promise<void> {
  if (process.platform !== 'linux') {
     
    console.warn('[sandbox-policy] applyProfile no-op on %s', process.platform);
    return;
  }
  if (!opts.pid || opts.pid <= 1) {
    throw new Error('applyProfile requires a valid pid > 1');
  }
  const profile = opts.profile ?? (await loadProfile(opts.profilePath ?? DEFAULT_PROFILE_PATH));
  await applyRlimitsToPid(opts.pid, profile);
}

// ──────────────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────────────

type LauncherInputs = {
  profile: SandboxProfile;
  helperBin: string | null;
  // null when no helper runs (e.g. under gVisor); required + non-empty whenever
  // helperBin is set — buildLauncher throws otherwise.
  profilePath: string | null;
  command: string;
  args: readonly string[];
};

/**
 * Build the launcher invocation: `unshare … setpriv … prlimit … [helper …] cmd …`.
 * Exported for the syscall matrix test to inspect the planned chain.
 */
export function buildLauncher(inputs: LauncherInputs): [string, string[]] {
  const { profile, helperBin, profilePath, command, args } = inputs;

  // The pod already owns the namespaces; we don't try to create new ones
  // here. We only re-assert no-new-privs and drop caps. If the profile asks
  // us to reassert the netns we do so via `nsenter` against the pod's
  // network namespace symlink at /proc/1/ns/net (best-effort; harmless if
  // already in that ns).
  const chain: string[] = [];

  if (profile.namespaces.reassert_net) {
    chain.push('nsenter', '--net=/proc/1/ns/net', '--');
  }

  // setpriv: re-assert no_new_privs + clear privileges before exec. When the
  // container already dropped every capability (the prod posture), the
  // per-process bounding-set drop is both redundant and impossible
  // (PR_CAPBSET_DROP needs CAP_SETPCAP), so we emit only the cap-free steps.
  chain.push('setpriv');
  if (profile.capabilities.no_new_privs) chain.push('--no-new-privs');
  if (!profile.capabilities.container_dropped) {
    if (profile.capabilities.drop.includes('all')) {
      chain.push('--inh-caps=-all', '--bounding-set=-all');
    } else {
      for (const cap of profile.capabilities.drop) {
        chain.push(`--inh-caps=-${cap}`, `--bounding-set=-${cap}`);
      }
    }
  }
  if (profile.capabilities.ambient_clear) chain.push('--ambient-caps=-all');
  chain.push('--keep-groups', '--');

  // prlimit chain — one invocation, last one in the launcher wraps the cmd.
  const limitMap: Record<string, string> = {
    RLIMIT_AS: '--as',
    RLIMIT_CORE: '--core',
    RLIMIT_CPU: '--cpu',
    RLIMIT_DATA: '--data',
    RLIMIT_FSIZE: '--fsize',
    RLIMIT_LOCKS: '--locks',
    RLIMIT_MEMLOCK: '--memlock',
    RLIMIT_MSGQUEUE: '--msgqueue',
    RLIMIT_NOFILE: '--nofile',
    RLIMIT_NPROC: '--nproc',
    RLIMIT_SIGPENDING: '--sigpending',
    RLIMIT_STACK: '--stack',
  };
  // Only wrap with prlimit when there are limits to set. An empty rlimit set
  // (e.g. under gVisor, where runsc rejects several limits and the all-or-nothing
  // wrapper would abort the launch) must NOT emit a bare `prlimit --`.
  const rlimitFlags: string[] = [];
  for (const [key, rl] of Object.entries(profile.rlimits)) {
    const flag = limitMap[key];
    if (!flag) continue;
    rlimitFlags.push(`${flag}=${rl.soft}:${rl.hard}`);
  }
  if (rlimitFlags.length > 0) {
    chain.push('prlimit', ...rlimitFlags, '--');
  }

  // Helper installs Landlock + seccomp + execs the real command.
  if (helperBin) {
    if (!profilePath) {
      throw new Error('buildLauncher: helperBin requires a non-empty profilePath');
    }
    chain.push(helperBin, '--profile', profilePath, '--');
  }
  chain.push(command, ...args);

  const [head, ...tail] = chain;
  if (!head) throw new Error('buildLauncher produced an empty chain');
  return [head, tail];
}

async function applyRlimitsToPid(pid: number, profile: SandboxProfile): Promise<void> {
  const limitMap: Record<string, string> = {
    RLIMIT_AS: '--as',
    RLIMIT_CORE: '--core',
    RLIMIT_CPU: '--cpu',
    RLIMIT_DATA: '--data',
    RLIMIT_FSIZE: '--fsize',
    RLIMIT_LOCKS: '--locks',
    RLIMIT_MEMLOCK: '--memlock',
    RLIMIT_MSGQUEUE: '--msgqueue',
    RLIMIT_NOFILE: '--nofile',
    RLIMIT_NPROC: '--nproc',
    RLIMIT_SIGPENDING: '--sigpending',
    RLIMIT_STACK: '--stack',
  };
  for (const [key, rl] of Object.entries(profile.rlimits)) {
    const flag = limitMap[key];
    if (!flag) continue;
    await runOnce('prlimit', [`--pid=${pid}`, `${flag}=${rl.soft}:${rl.hard}`]);
  }
}

/** Restrict an env to the profile's `env_allowlist` (the agent never sees more). */
export function filterEnv(env: NodeJS.ProcessEnv, profile: SandboxProfile): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of profile.env_allowlist) {
    const v = env[key];
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * Synchronous spawn under a prepared profile — the single place that assembles
 * the launcher + filters env, so app code (e.g. the agent-runner SDK spawn hook)
 * never re-implements the perimeter. The async work (load + build the profile +
 * write its file + resolve the helper) is the caller's; this is the sync exec.
 */
export function spawnUnderProfile(opts: {
  profile: SandboxProfile;
  helperBin: string | null;
  profilePath: string | null;
  command: string;
  args?: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  stdio?: SpawnOptions['stdio'];
}): ChildProcess {
  const [cmd, launcherArgs] = buildLauncher({
    profile: opts.profile,
    helperBin: opts.helperBin,
    profilePath: opts.profilePath,
    command: opts.command,
    args: opts.args ?? [],
  });
  return spawn(cmd, launcherArgs, {
    cwd: opts.cwd,
    env: filterEnv(opts.env ?? process.env, opts.profile),
    signal: opts.signal,
    stdio: opts.stdio ?? ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
}

/**
 * Whether the Landlock LSM is active in the running kernel. `unknown` when the
 * status can't be read (don't fail-closed on an unreadable securityfs). Lets
 * callers refuse to launch when FS confinement is required but unavailable.
 */
export async function landlockStatus(): Promise<'active' | 'inactive' | 'unknown'> {
  if (process.platform !== 'linux') return 'unknown';
  try {
    const lsm = await readFile('/sys/kernel/security/lsm', 'utf8');
    return lsm.split(',').map((s) => s.trim()).includes('landlock') ? 'active' : 'inactive';
  } catch {
    return 'unknown';
  }
}

/** Whether `path` exists with the given access mode (X_OK, R_OK, …). */
export async function fileExists(path: string, mode: number): Promise<boolean> {
  try {
    await access(path, mode);
    return true;
  } catch {
    return false;
  }
}

function runOnce(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolveP, rejectP) => {
    const child = spawn(cmd, args, { stdio: 'inherit' });
    child.once('error', rejectP);
    child.once('exit', (code) => {
      if (code === 0) resolveP();
      else rejectP(new Error(`${cmd} exited ${code}`));
    });
  });
}
