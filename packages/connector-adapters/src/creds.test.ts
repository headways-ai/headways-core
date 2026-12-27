import { describe, it, expect, beforeEach } from 'vitest';
import { envForConnector, resolveClientCreds } from './creds.js';

// `resolveClientCreds` only touches the secret-store when a per-org override
// points at a `clientSecretRef`; otherwise creds resolve from env / the
// connector default. The secret lookup is injected, so these tests stay DB-free.
const makeResolver =
  (store: Record<string, string>): ((orgId: string, ref: string) => Promise<string | null>) =>
  (_orgId, ref) => Promise.resolve(store[ref] ?? null);

describe('envForConnector', () => {
  beforeEach(() => {
    delete process.env.OAUTH_CLIENT_ID__NOTION;
    delete process.env.OAUTH_CLIENT_ID__GOOGLE;
    delete process.env.OAUTH_CLIENT_SECRET__GOOGLE;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.OAUTH_CLIENT_ID__MICROSOFT;
  });

  it('reads a per-key env var', () => {
    process.env.OAUTH_CLIENT_ID__NOTION = 'notion-cid';
    expect(envForConnector('OAUTH_CLIENT_ID', 'notion')).toBe('notion-cid');
  });

  it('falls back to the shared __GOOGLE var for Google connectors', () => {
    process.env.OAUTH_CLIENT_ID__GOOGLE = 'google-cid';
    expect(envForConnector('OAUTH_CLIENT_ID', 'gmail')).toBe('google-cid');
    expect(envForConnector('OAUTH_CLIENT_ID', 'google-drive')).toBe('google-cid');
  });

  it('falls back to the login-client var for Google connectors in dev', () => {
    process.env.GOOGLE_CLIENT_ID = 'login-cid';
    expect(envForConnector('OAUTH_CLIENT_ID', 'gmail')).toBe('login-cid');
  });

  it('falls back to the shared __MICROSOFT var for Microsoft connectors', () => {
    process.env.OAUTH_CLIENT_ID__MICROSOFT = 'microsoft-cid';
    expect(envForConnector('OAUTH_CLIENT_ID', 'teams')).toBe('microsoft-cid');
    expect(envForConnector('OAUTH_CLIENT_ID', 'outlook')).toBe('microsoft-cid');
    expect(envForConnector('OAUTH_CLIENT_ID', 'sharepoint')).toBe('microsoft-cid');
  });

  it('returns undefined for a non-Google/Microsoft connector with no per-key var', () => {
    expect(envForConnector('OAUTH_CLIENT_ID', 'slack')).toBeUndefined();
  });

  // FR-004: connector resolution must never read the dedicated login-only
  // credential pair in either direction.
  it('never reads MICROSOFT_CLIENT_ID/SECRET for Microsoft connectors', () => {
    delete process.env.OAUTH_CLIENT_ID__MICROSOFT;
    delete process.env.OAUTH_CLIENT_SECRET__MICROSOFT;
    process.env.MICROSOFT_CLIENT_ID = 'login-only-cid';
    process.env.MICROSOFT_CLIENT_SECRET = 'login-only-sec';
    try {
      expect(envForConnector('OAUTH_CLIENT_ID', 'teams')).toBeUndefined();
      expect(envForConnector('OAUTH_CLIENT_ID', 'outlook')).toBeUndefined();
      expect(envForConnector('OAUTH_CLIENT_ID', 'sharepoint')).toBeUndefined();
      expect(envForConnector('OAUTH_CLIENT_SECRET', 'teams')).toBeUndefined();
    } finally {
      delete process.env.MICROSOFT_CLIENT_ID;
      delete process.env.MICROSOFT_CLIENT_SECRET;
    }
  });
});

describe('resolveClientCreds', () => {
  beforeEach(() => {
    delete process.env.OAUTH_CLIENT_ID__NOTION;
    delete process.env.OAUTH_CLIENT_SECRET__NOTION;
  });

  it('resolves id + secret independently from env', async () => {
    process.env.OAUTH_CLIENT_ID__NOTION = 'cid';
    process.env.OAUTH_CLIENT_SECRET__NOTION = 'sec';
    const creds = await resolveClientCreds(
      makeResolver({}),
      'org-1',
      'notion',
      { defaultClientId: null, allowClientIdOverride: false },
      undefined,
    );
    expect(creds).toEqual({ clientId: 'cid', clientSecret: 'sec' });
  });

  it('falls back to the connector defaultClientId (id only)', async () => {
    process.env.OAUTH_CLIENT_SECRET__NOTION = 'sec';
    const creds = await resolveClientCreds(
      makeResolver({}),
      'org-1',
      'notion',
      { defaultClientId: 'legacy-cid', allowClientIdOverride: false },
      undefined,
    );
    expect(creds).toEqual({ clientId: 'legacy-cid', clientSecret: 'sec' });
  });

  it('honors a per-org override only when allowClientIdOverride is true', async () => {
    const override = { clientId: 'org-cid', clientSecretRef: 'ref_org_sec' };
    const allowed = await resolveClientCreds(
      makeResolver({ ref_org_sec: 'org-sec' }),
      'org-1',
      'notion',
      { defaultClientId: 'default-cid', allowClientIdOverride: true },
      override,
    );
    expect(allowed).toEqual({ clientId: 'org-cid', clientSecret: 'org-sec' });

    const denied = await resolveClientCreds(
      makeResolver({ ref_org_sec: 'org-sec' }),
      'org-1',
      'notion',
      { defaultClientId: 'default-cid', allowClientIdOverride: false },
      override,
    );
    // Override ignored → falls to default id; no secret env set → null.
    expect(denied).toBeNull();
  });

  it('returns null when either half is missing', async () => {
    process.env.OAUTH_CLIENT_ID__NOTION = 'cid';
    const creds = await resolveClientCreds(
      makeResolver({}),
      'org-1',
      'notion',
      { defaultClientId: null, allowClientIdOverride: false },
      undefined,
    );
    expect(creds).toBeNull();
  });
});