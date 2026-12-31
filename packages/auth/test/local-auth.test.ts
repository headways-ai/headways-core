import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@headways/db';
import { createLocalAuth, resolveLocalEmailPasswordLoginEnabled } from '../src/local-auth.js';

const prismaStub = {} as PrismaClient;

function localAuth(overrides: Partial<Parameters<typeof createLocalAuth>[0]> = {}) {
  return createLocalAuth({
    prisma: prismaStub,
    baseURL: 'http://localhost:5173/',
    secret: 'local-signin-unit-test-secret-0123456789abcdef',
    emailPasswordLoginEnabled: false,
    ...overrides,
  });
}

describe('local sign-in operator password gate', () => {
  it('mirrors the pinned EMAIL_LOGIN_ENABLED gate and the non-production dev fallback', () => {
    expect(resolveLocalEmailPasswordLoginEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(
      resolveLocalEmailPasswordLoginEnabled({
        NODE_ENV: 'production',
        EMAIL_LOGIN_ENABLED: 'true',
      }),
    ).toBe(true);
    expect(
      resolveLocalEmailPasswordLoginEnabled({
        NODE_ENV: 'production',
        EMAIL_LOGIN_ENABLED: 'false',
      }),
    ).toBe(false);
    expect(
      resolveLocalEmailPasswordLoginEnabled({
        NODE_ENV: 'production',
        EMAIL_LOGIN_ENABLED: '1',
      }),
    ).toBe(false);
    expect(resolveLocalEmailPasswordLoginEnabled({ NODE_ENV: 'development' })).toBe(true);
    expect(resolveLocalEmailPasswordLoginEnabled({ NODE_ENV: 'test' })).toBe(true);
    expect(
      resolveLocalEmailPasswordLoginEnabled({
        NODE_ENV: 'development',
        EMAIL_LOGIN_ENABLED: 'false',
      }),
    ).toBe(true);
  });
});

describe('createLocalAuth composition', () => {
  it('keeps the pinned local password, session, rate-limit, and magic-link settings', () => {
    const auth = localAuth({ magicLinkExpiresInSec: 1800 });
    expect(auth.options.baseURL).toBe('http://localhost:5173');
    expect(auth.options.emailAndPassword).toMatchObject({
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: false,
      minPasswordLength: 8,
      revokeSessionsOnPasswordReset: true,
    });
    expect(auth.options.rateLimit?.customRules?.['/sign-in/email']).toEqual({
      window: 60,
      max: 10,
    });
    expect(Object.keys(auth.options.session?.additionalFields ?? {})).toEqual([
      'activeOrganizationId',
    ]);
    const magic = (auth.options.plugins ?? []).find((plugin) => plugin.id === 'magic-link') as
      | { options?: { storeToken?: string; disableSignUp?: boolean; expiresIn?: number } }
      | undefined;
    expect(magic?.options).toMatchObject({
      storeToken: 'hashed',
      disableSignUp: false,
      expiresIn: 1800,
    });
  });

  it('registers only the local MFA, passkey, and magic-link plugins', () => {
    const auth = localAuth();
    expect((auth.options.plugins ?? []).map((plugin) => plugin.id)).toEqual([
      'two-factor',
      'passkey',
      'magic-link',
    ]);
    expect(auth.options.socialProviders?.google).toBeUndefined();
    expect(auth.options.socialProviders?.microsoft).toBeUndefined();
  });

  it('leaves public sign-up locked by default and lets an explicit option open it', () => {
    expect(localAuth().options.emailAndPassword?.disableSignUp).toBe(true);
    expect(localAuth({ disablePublicSignUp: false }).options.emailAndPassword?.disableSignUp).toBe(
      false,
    );
  });
});
