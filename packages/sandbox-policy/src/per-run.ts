/**
 * Per-run profile derivation.
 *
 * The bundled profile carries only the static system reads; the writable areas
 * are per-run (the materialized workspace + the CLI's own state dirs), so they
 * are injected here rather than baked into `agent.json`. There is no placeholder
 * to keep in sync — `buildRunProfile` always ADDS the run's writable rules and
 * lets them win over any base rule on the same path.
 */
import type { SandboxProfile, LandlockRule } from './profile.js';

const WRITABLE_ACCESS: LandlockRule['access'] = [
  'read_file',
  'write_file',
  'read_dir',
  'remove_file',
  'remove_dir',
  'make_reg',
  'make_dir',
  'truncate',
  'refer',
];

export function buildRunProfile(
  base: SandboxProfile,
  opts: { workspaceDir: string; writableDirs?: string[] },
): SandboxProfile {
  // Fresh access arrays (never alias the base profile's), deduped by path.
  const wanted = [opts.workspaceDir, ...(opts.writableDirs ?? [])].filter(Boolean);
  const seen = new Set<string>();
  const extra: LandlockRule[] = [];
  for (const path of wanted) {
    if (seen.has(path)) continue;
    seen.add(path);
    extra.push({ path, access: [...WRITABLE_ACCESS] });
  }
  // Run-writable rules win over any base rule on the same path.
  const baseRules = base.landlock.rules.filter((r) => !seen.has(r.path));
  return { ...base, landlock: { ...base.landlock, rules: [...baseRules, ...extra] } };
}
