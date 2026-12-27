/**
 * Sandbox profile schema + loader.
 *
 * The profile JSON in `./profile/agent.json` is the source of truth for what
 * the hardened agent subprocess is allowed to do at the kernel layer. This
 * module loads + validates it; `apply.ts` enforces it.
 */

import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const LandlockAccess = z.enum([
  'read_file',
  'write_file',
  'read_dir',
  'remove_file',
  'remove_dir',
  'make_reg',
  'make_dir',
  'make_sock',
  'make_fifo',
  'make_block',
  'make_char',
  'make_sym',
  'truncate',
  'refer',
  'execute',
]);

const LandlockRule = z.object({
  path: z.string().min(1),
  access: z.array(LandlockAccess).min(1),
});

const SeccompArg = z.object({
  index: z.number().int().min(0).max(5),
  op: z.enum([
    'SCMP_CMP_NE',
    'SCMP_CMP_LT',
    'SCMP_CMP_LE',
    'SCMP_CMP_EQ',
    'SCMP_CMP_GE',
    'SCMP_CMP_GT',
    'SCMP_CMP_MASKED_EQ',
  ]),
  value: z.number().int().nonnegative(),
  comment: z.string().optional(),
});

const SeccompRule = z.object({
  names: z.array(z.string().min(1)).min(1),
  action: z.enum([
    'SCMP_ACT_ALLOW',
    'SCMP_ACT_LOG',
    'SCMP_ACT_KILL',
    'SCMP_ACT_KILL_PROCESS',
    'SCMP_ACT_TRAP',
    'SCMP_ACT_TRACE',
    'SCMP_ACT_NOTIFY',
    'SCMP_ACT_ERRNO(EPERM)',
    'SCMP_ACT_ERRNO(EACCES)',
    'SCMP_ACT_ERRNO(ENOSYS)',
  ]),
  args: z.array(SeccompArg).optional(),
  comment: z.string().optional(),
});

const Rlimit = z.object({
  soft: z.number().int().nonnegative(),
  hard: z.number().int().nonnegative(),
  comment: z.string().optional(),
});

export const SandboxProfile = z.object({
  $schema: z.string().optional(),
  name: z.string(),
  version: z.number().int(),
  description: z.string().optional(),
  landlock: z.object({
    abi: z.number().int().min(1),
    best_effort: z.boolean(),
    rules: z.array(LandlockRule),
  }),
  seccomp: z.object({
    default_action: z.string(),
    architectures: z.array(z.string()),
    syscalls: z.array(SeccompRule),
    denied_syscalls_explicit: z.array(z.string()).default([]),
  }),
  namespaces: z.object({
    inherit_from_pod: z.array(z.string()),
    reassert_net: z.boolean(),
    comment: z.string().optional(),
  }),
  capabilities: z.object({
    keep: z.array(z.string()),
    drop: z.array(z.string()),
    ambient_clear: z.boolean(),
    bounding_clear: z.boolean(),
    no_new_privs: z.boolean(),
    // The container already runs non-root with every capability dropped, so the
    // per-process launcher must NOT try to drop the bounding set itself
    // (PR_CAPBSET_DROP needs CAP_SETPCAP, which it doesn't have). When set, the
    // launcher emits only the cap-free privilege steps.
    container_dropped: z.boolean().default(false),
    comment: z.string().optional(),
  }),
  rlimits: z.record(z.string(), Rlimit),
  env_allowlist: z.array(z.string()),
});

export type SandboxProfile = z.infer<typeof SandboxProfile>;
export type LandlockRule = z.infer<typeof LandlockRule>;
export type SeccompRule = z.infer<typeof SeccompRule>;
export type Rlimit = z.infer<typeof Rlimit>;

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Absolute path to the bundled default profile. */
export const DEFAULT_PROFILE_PATH = resolve(__dirname, 'profile', 'agent.json');

export async function loadProfile(path: string = DEFAULT_PROFILE_PATH): Promise<SandboxProfile> {
  const abs = isAbsolute(path) ? path : resolve(process.cwd(), path);
  const raw = await readFile(abs, 'utf8');
  const parsed = JSON.parse(raw);
  return SandboxProfile.parse(parsed);
}

/**
 * Returns true if a syscall is allowed by the profile, false if it is
 * explicitly denied or falls through to the default-deny action.
 *
 * Used by the syscall-matrix test to assert each name's expected verdict
 * without spinning up a real child process.
 */
export function syscallVerdict(profile: SandboxProfile, name: string): 'allow' | 'deny' {
  if (profile.seccomp.denied_syscalls_explicit.includes(name)) return 'deny';
  for (const rule of profile.seccomp.syscalls) {
    if (!rule.names.includes(name)) continue;
    if (rule.action === 'SCMP_ACT_ALLOW' || rule.action === 'SCMP_ACT_LOG') return 'allow';
    return 'deny';
  }
  // Default action is errno/kill — deny.
  return 'deny';
}
