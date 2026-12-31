import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const webRoot = resolve(repoRoot, 'apps/web');

function readWeb(relPath: string): string {
  return readFileSync(resolve(webRoot, relPath), 'utf8');
}

describe('Core Web UI OSS product routes (Wave 10)', () => {
  it('sanitizes returnTo paths and rejects open redirects', async () => {
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.BETTER_AUTH_SECRET ??= 'test-secret-0123456789abcdef0123456789abcdef';
    process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@127.0.0.1:5432/headways_test';
    const { sanitizeReturnTo } = await import('../../apps/web/server/session.server.js');
    expect(sanitizeReturnTo('/settings/webhooks')).toBe('/settings/webhooks');
    expect(sanitizeReturnTo('/settings/otel?tab=headers')).toBe('/settings/otel?tab=headers');
    expect(sanitizeReturnTo('https://evil.example/phish')).toBe('/');
    expect(sanitizeReturnTo('//evil.example/phish')).toBe('/');
    expect(sanitizeReturnTo('/\\evil.example')).toBe('/');
    expect(sanitizeReturnTo('/login\r\nSet-Cookie: evil=1')).toBe('/');
    expect(sanitizeReturnTo('')).toBe('/');
    expect(sanitizeReturnTo(null)).toBe('/');
  });

  it('registers all 9 Core OSS routes with zero enterprise or commercial imports', () => {
    const files = [
      'app/routes.ts',
      'app/routes/_index.tsx',
      'app/routes/login.tsx',
      'app/routes/logout.tsx',
      'app/routes/bootstrap.tsx',
      'app/routes/settings.workspace.tsx',
      'app/routes/settings.webhooks.tsx',
      'app/routes/settings.otel.tsx',
      'server/session.server.ts',
    ];

    const forbidden = [
      '@headways/enterprise-identity',
      '@headways/billing',
      'isEnterprise',
      'enterprise/complete',
      'STRIPE_',
    ];

    for (const file of files) {
      const content = readWeb(file);
      for (const token of forbidden) {
        expect(content, `${file} must not contain ${token}`).not.toContain(token);
      }
    }
  });

  it('enforces org-admin guards on all settings routes and HTTPS on webhook/OTel endpoints', () => {
    for (const file of [
      'app/routes/settings.workspace.tsx',
      'app/routes/settings.webhooks.tsx',
      'app/routes/settings.otel.tsx',
    ]) {
      expect(readWeb(file)).toContain('requireOrgAdminSession');
    }
    expect(readWeb('app/routes/bootstrap.tsx')).toContain('requireAuthenticatedSession');
    expect(readWeb('app/routes/bootstrap.tsx')).toContain('claimBootstrapOwner');
    expect(readWeb('app/routes/settings.webhooks.tsx')).toContain("startsWith('https://')");
    expect(readWeb('app/routes/settings.otel.tsx')).toContain("startsWith('https://')");
    expect(readWeb('app/routes/settings.otel.tsx')).not.toContain('decryptWebhookEndpointSecret');
  });

  it('builds a clean React Router SSR bundle including all Core OSS routes', () => {
    const serverBuild = resolve(webRoot, 'build/server/index.js');
    const serverAssetsDir = resolve(webRoot, 'build/server/assets');
    expect(existsSync(serverBuild)).toBe(true);
    const serverChunk = readdirSync(serverAssetsDir).find((f) => f.startsWith('server-build-'));
    expect(serverChunk).toBeTruthy();
    const bundle = readFileSync(resolve(serverAssetsDir, serverChunk!), 'utf8');
    expect(bundle).toContain('routes/_index');
    expect(bundle).toContain('routes/login');
    expect(bundle).toContain('routes/logout');
    expect(bundle).toContain('routes/bootstrap');
    expect(bundle).toContain('routes/settings.workspace');
    expect(bundle).toContain('routes/settings.webhooks');
    expect(bundle).toContain('routes/settings.otel');
  });
});
