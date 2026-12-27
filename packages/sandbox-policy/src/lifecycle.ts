/**
 * Sandbox lifecycle hooks.
 *
 * Order of operations for a single agent run:
 *
 *   prepare()  → pod-level setup: load + cache the profile, verify the
 *                helper binary is present, pre-resolve the netns symlink,
 *                pre-create writable scratch dirs that Landlock will allow.
 *
 *   run(spec)  → spawn the agent subprocess under the profile. Returns the
 *                ChildProcess so the caller can plumb stdio + wait().
 *
 *   snapshot() → record any state the runner needs to survive a cold-resume
 *                (currently nothing — Claude Agent SDK snapshots are owned
 *                by `apps/agent-runner/src/session.ts` and persisted via the
 *                workspace API). Kept as a hook for future netns/Landlock
 *                state we may want to checkpoint.
 *
 *   teardown() → revoke any connection handles the runner minted (see
 *                handle-client) and reset cached profile state. Idempotent.
 */

import { mkdir } from 'node:fs/promises';
import type { ChildProcess } from 'node:child_process';
import { loadProfile, DEFAULT_PROFILE_PATH, type SandboxProfile } from './profile.js';
import { spawnSandboxed, type SandboxSpawnOptions } from './apply.js';
import { revokeAllHandles } from './handle-client.js';

let cachedProfile: SandboxProfile | null = null;
let cachedProfilePath: string | null = null;

export type PrepareOpts = {
  profilePath?: string;
};

export async function prepare(opts: PrepareOpts = {}): Promise<SandboxProfile> {
  const path = opts.profilePath ?? DEFAULT_PROFILE_PATH;
  cachedProfile = await loadProfile(path);
  cachedProfilePath = path;

  if (process.platform === 'linux') {
    // Pre-create any writable Landlock paths that look like scratch dirs.
    // Best-effort — failure is non-fatal because the pod image may already
    // ship them as part of its rootfs.
    for (const rule of cachedProfile.landlock.rules) {
      const writable = rule.access.some((a) => a === 'write_file' || a === 'make_reg' || a === 'make_dir');
      if (!writable) continue;
      if (!rule.path.startsWith('/sandbox/')) continue;
      try {
        await mkdir(rule.path, { recursive: true, mode: 0o750 });
      } catch {
        // ignore — Landlock add_rule will fail loudly if the path is wrong
      }
    }
  }

  return cachedProfile;
}

export type RunSpec = {
  command: string;
  args?: readonly string[];
  options?: Omit<SandboxSpawnOptions, 'sandbox'>;
};

export async function run(spec: RunSpec): Promise<ChildProcess> {
  if (!cachedProfile) {
    await prepare();
  }
  return spawnSandboxed(spec.command, spec.args ?? [], {
    ...(spec.options ?? {}),
    sandbox: { profile: cachedProfile!, profilePath: cachedProfilePath ?? DEFAULT_PROFILE_PATH },
  });
}

export async function snapshot(): Promise<{ profileName: string; profileVersion: number } | null> {
  if (!cachedProfile) return null;
  return { profileName: cachedProfile.name, profileVersion: cachedProfile.version };
}

export async function teardown(): Promise<void> {
  try {
    await revokeAllHandles();
  } finally {
    cachedProfile = null;
    cachedProfilePath = null;
  }
}
