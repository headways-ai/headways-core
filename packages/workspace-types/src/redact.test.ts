import { describe, it, expect } from 'vitest';
import { redactSecrets, clampDetail, redactAndClamp, stripNul, TOOL_DETAIL_CAP } from './redact.js';

// Shaped-but-fake values, built at runtime so no real-looking literal token ever
// lands in the source file.
const fill = (n: number) => 'a'.repeat(n);
const fillAlnum = (n: number) => 'A1'.repeat(Math.ceil(n / 2)).slice(0, n);

describe('redactSecrets — vendor credential shapes', () => {
  const cases: Array<[string, string, string]> = [
    ['anthropic', 'sk-ant-' + fillAlnum(40), 'anthropic-key'],
    ['openai', 'sk-' + fillAlnum(32), 'openai-key'],
    ['stripe', 'sk_live_' + fillAlnum(24), 'stripe-key'],
    ['github token', 'ghp_' + fillAlnum(40), 'github-token'],
    ['github pat', 'github_pat_' + fillAlnum(30), 'github-pat'],
    ['slack bot', 'xoxb-' + fillAlnum(20), 'slack-token'],
    ['slack app', 'xapp-1-' + fillAlnum(20), 'slack-app-token'],
    ['google', 'AIza' + fillAlnum(35), 'google-key'],
    ['aws', 'AKIA' + 'ABCD1234EFGH5678', 'aws-access-key'],
    ['replicate', 'r8_' + fillAlnum(35), 'replicate-token'],
  ];

  for (const [label, secret] of cases) {
    it(`redacts a ${label} key and never leaks the value`, () => {
      const out = redactSecrets(`token is ${secret} end`);
      expect(out).not.toContain(secret);
      expect(out).toContain('[REDACTED:');
    });
  }
});

describe('redactSecrets — structural cases', () => {
  it('redacts a JWT (three base64url segments)', () => {
    const jwt = `eyJ${fillAlnum(20)}.${fillAlnum(30)}.${fillAlnum(40)}`;
    const out = redactSecrets(`Authorization payload ${jwt}`);
    expect(out).not.toContain(jwt);
    expect(out).toContain('[REDACTED:jwt]');
  });

  it('redacts a PEM private-key block', () => {
    const pem = `-----BEGIN RSA PRIVATE KEY-----\n${fill(60)}\n-----END RSA PRIVATE KEY-----`;
    expect(redactSecrets(pem)).toBe('[REDACTED:private-key]');
  });

  it('redacts the password in a connection string but keeps scheme + user + host', () => {
    const out = redactSecrets('postgres://admin:hunter2secret@db.internal:5432/app');
    expect(out).toContain('postgres://admin:');
    expect(out).toContain('[REDACTED:password]');
    expect(out).toContain('@db.internal:5432/app');
    expect(out).not.toContain('hunter2secret');
  });

  it('redacts a Bearer token but keeps the scheme word', () => {
    const out = redactSecrets('Authorization: Bearer ' + fillAlnum(32));
    expect(out).toContain('Bearer [REDACTED:bearer]');
  });

  it('redacts a KEY=value assignment but keeps the key name', () => {
    const out = redactSecrets('SLACK_SIGNING_SECRET=supersecretvalue123');
    expect(out).toContain('SLACK_SIGNING_SECRET=');
    expect(out).toContain('[REDACTED:credential]');
    expect(out).not.toContain('supersecretvalue123');
  });

  it('redacts a JSON-style credential field', () => {
    const out = redactSecrets('{"api_key": "abcdef123456ghijkl"}');
    expect(out).not.toContain('abcdef123456ghijkl');
    expect(out).toContain('[REDACTED:credential]');
  });
});

describe('redactSecrets — safety properties', () => {
  it('leaves benign text untouched', () => {
    const benign = 'Read app/page.tsx — found 3 imports and a default export.';
    expect(redactSecrets(benign)).toBe(benign);
  });

  it('is idempotent (re-running over redacted text is a no-op)', () => {
    const once = redactSecrets('key sk-ant-' + fillAlnum(40));
    expect(redactSecrets(once)).toBe(once);
  });

  it('handles null/undefined/empty without throwing', () => {
    expect(redactSecrets(null)).toBe('');
    expect(redactSecrets(undefined)).toBe('');
    expect(redactSecrets('')).toBe('');
  });

  it('redacts every secret when several share one string', () => {
    const a = 'sk-ant-' + fillAlnum(40);
    const b = 'ghp_' + fillAlnum(40);
    const out = redactSecrets(`first ${a} then ${b}`);
    expect(out).not.toContain(a);
    expect(out).not.toContain(b);
  });
});

describe('redactSecrets — generic fallbacks', () => {
  it('redacts passphrase / pwd / credential assignments', () => {
    for (const key of ['DB_PASSPHRASE', 'pwd', 'client_credential']) {
      const out = redactSecrets(`${key}=topSecretValue99`);
      expect(out).not.toContain('topSecretValue99');
      expect(out).toContain('[REDACTED:credential]');
    }
  });

  it('redacts a connection-string password containing a slash', () => {
    const out = redactSecrets('postgres://admin:pa/ss/word123@db.internal:5432/app');
    expect(out).not.toContain('pa/ss/word123');
    expect(out).toContain('postgres://admin:');
    expect(out).toContain('@db.internal:5432/app');
  });

  it('redacts a bare high-entropy token (upper + lower + digit, 32+)', () => {
    const token = 'Xy9' + 'aB3cD4eF5gH6'.repeat(3);
    const out = redactSecrets(`result token ${token} done`);
    expect(out).not.toContain(token);
    expect(out).toContain('[REDACTED:high-entropy-token]');
  });

  it('spares lowercase-hex SHAs and UUIDs (no uppercase → not high-entropy)', () => {
    const sha = 'a'.repeat(20) + '1234567890abcdef1234';
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(redactSecrets(`commit ${sha}`)).toContain(sha);
    expect(redactSecrets(`id ${uuid}`)).toContain(uuid);
  });
});

describe('clampDetail', () => {
  it('returns short text unchanged', () => {
    expect(clampDetail('hello')).toBe('hello');
  });

  it('is idempotent — re-clamping already-truncated text is a no-op', () => {
    const once = clampDetail(fill(TOOL_DETAIL_CAP + 250));
    expect(clampDetail(once)).toBe(once);
  });

  it('truncates past the cap and names the dropped count', () => {
    const long = fill(TOOL_DETAIL_CAP + 250);
    const out = clampDetail(long);
    expect(out.length).toBeLessThan(long.length);
    expect(out).toContain('+250 more characters truncated');
  });

  it('honors a custom max', () => {
    expect(clampDetail(fill(100), 10)).toContain('+90 more');
  });

  it('handles empty input', () => {
    expect(clampDetail('')).toBe('');
    expect(clampDetail(null)).toBe('');
  });
});

describe('redactAndClamp', () => {
  it('redacts a secret that straddles the cap boundary before truncating', () => {
    const secret = 'sk-ant-' + fillAlnum(40);
    // Place the secret right at the cap edge so a clamp-first order would split it.
    const text = fill(TOOL_DETAIL_CAP - 10) + secret + fill(50);
    const out = redactAndClamp(text);
    expect(out).not.toContain(secret);
  });

  it('clamps after redaction', () => {
    const out = redactAndClamp(fill(TOOL_DETAIL_CAP + 100), TOOL_DETAIL_CAP);
    expect(out).toContain('more characters truncated');
  });
});

describe('stripNul', () => {
  it('removes NUL bytes that Postgres would reject (22P05)', () => {
    expect(stripNul('a\u0000b\u0000c')).toBe('abc');
  });

  it('leaves NUL-free text unchanged', () => {
    expect(stripNul('plain text')).toBe('plain text');
  });

  it('handles empty and null input', () => {
    expect(stripNul('')).toBe('');
    expect(stripNul(null)).toBe('');
  });

  it('redactAndClamp strips NULs from tool output', () => {
    expect(redactAndClamp('secret\u0000value')).toBe('secretvalue');
  });
});
