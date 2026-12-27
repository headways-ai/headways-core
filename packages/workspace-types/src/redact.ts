/**
 * Secret redaction for tool input/output before it is persisted or surfaced.
 *
 * Pure and dependency-free so the agent-runner (at capture, before anything
 * touches the DB) and the API (belt-and-suspenders, before serialize) share one
 * implementation. We bias toward over-redaction: a false positive blanks a
 * harmless string, a false negative leaks a credential onto a shared thread.
 *
 * Each rule replaces a known credential shape with `[REDACTED:<kind>]`. Vendor
 * patterns run before the generic `KEY=value` rule so a recognized token keeps
 * its specific label and the generic rule never re-wraps an already-redacted
 * value.
 */

type Rule = {
  kind: string;
  re: RegExp;
  /** Custom replacement when surrounding structure (a prefix, an assignment) must survive. */
  replace?: (match: string, ...groups: string[]) => string;
};

const RULES: Rule[] = [
  // PEM private key blocks (multi-line).
  {
    kind: 'private-key',
    re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z ]+ )?PRIVATE KEY-----/g,
  },
  // JWTs (header.payload.signature) — covers Supabase service keys, session tokens.
  { kind: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  // Anthropic (must precede the generic sk- rule; the inner hyphens defeat it).
  { kind: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  // Stripe live/test keys.
  { kind: 'stripe-key', re: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  // OpenAI / generic sk- keys.
  { kind: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9]{20,}/g },
  // GitHub personal-access / OAuth / server tokens.
  { kind: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g },
  { kind: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
  // Slack tokens.
  { kind: 'slack-app-token', re: /\bxapp-[0-9]-[A-Za-z0-9-]{10,}/g },
  { kind: 'slack-token', re: /\bxox[baprse]-[A-Za-z0-9-]{10,}/g },
  // Google API key.
  { kind: 'google-key', re: /\bAIza[A-Za-z0-9_-]{35}\b/g },
  // AWS access key id.
  { kind: 'aws-access-key', re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  // Replicate API token.
  { kind: 'replicate-token', re: /\br8_[A-Za-z0-9]{30,}/g },
  // Connection strings with an inline password: scheme://user:pass@host. The
  // password runs up to the `@` (it may contain `/`, `:`, etc. — e.g. base64
  // creds), so only the host delimiter terminates it.
  {
    kind: 'connection-string',
    re: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@]+(@)/gi,
    replace: (_m, pre: string, post: string) => `${pre}[REDACTED:password]${post}`,
  },
  // Bearer / token authorization headers.
  {
    kind: 'bearer-token',
    re: /\b(Bearer\s+)[A-Za-z0-9._-]{16,}/gi,
    replace: (_m, pre: string) => `${pre}[REDACTED:bearer]`,
  },
  // Generic SECRET / TOKEN / PASSWORD / API_KEY assignments (env- or json-style).
  {
    kind: 'credential-assignment',
    re: /\b([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIAL|API[_-]?KEY|ACCESS[_-]?KEY|PRIVATE[_-]?KEY)[A-Za-z0-9_]*["']?\s*[:=]\s*["']?)([^\s"']{6,})(["']?)/gi,
    replace: (m, pre: string, val: string, post: string) =>
      val.includes('REDACTED') ? m : `${pre}[REDACTED:credential]${post}`,
  },
  // Last resort: a bare, prefix-less high-entropy token (≥32 chars containing
  // upper + lower + digit). The mixed-case+digit requirement spares lowercase-hex
  // git SHAs, UUIDs, and prose; runs last so every labeled rule wins first and
  // the `[REDACTED:…]` markers (no digit) never re-match.
  {
    kind: 'high-entropy-token',
    re: /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-])/g,
  },
];

/**
 * Replace every recognized credential shape in `input` with a `[REDACTED:…]`
 * marker. Idempotent: re-running over already-redacted text is a no-op.
 */
export function redactSecrets(input: string | null | undefined): string {
  if (!input) return input ?? '';
  let out = input;
  for (const rule of RULES) {
    out = rule.replace
      ? out.replace(rule.re, rule.replace)
      : out.replace(rule.re, `[REDACTED:${rule.kind}]`);
  }
  return out;
}

/** Default cap for a single tool's input/output detail before persistence. */
export const TOOL_DETAIL_CAP = 4000;

/**
 * Clamp long tool detail to `max` characters, appending a truncation marker that
 * names how many characters were dropped. Returns the input unchanged when short.
 */
const TRUNCATION_MARKER = /\n… \+\d+ more characters truncated$/;

export function clampDetail(
  input: string | null | undefined,
  max: number = TOOL_DETAIL_CAP,
): string {
  if (!input) return input ?? '';
  if (input.length <= max) return input;
  // Already clamped at capture — the marker pushes length past `max`, so a naive
  // re-clamp (e.g. the API's belt-and-suspenders pass) would slice into the
  // truncated body and append a second, wrong marker. Leave it as-is.
  if (TRUNCATION_MARKER.test(input)) return input;
  const dropped = input.length - max;
  return `${input.slice(0, max)}\n… +${dropped} more characters truncated`;
}

/**
 * Capture-time helper: redact first, then clamp. Order matters — redact on the
 * full text so a secret straddling the cap boundary is still caught.
 */
export function redactAndClamp(
  input: string | null | undefined,
  max: number = TOOL_DETAIL_CAP,
): string {
  return clampDetail(stripNul(redactSecrets(input)), max);
}

/**
 * Postgres rejects a NUL byte in a text column (error 22P05), so any tool
 * output that carries one would crash the end-turn commit. Strip it before
 * persistence — it has no legitimate place in a tool's input/output.
 */
export function stripNul(input: string | null | undefined): string {
  if (!input) return '';
  return input.includes('\u0000') ? input.replaceAll('\u0000', '') : input;
}
