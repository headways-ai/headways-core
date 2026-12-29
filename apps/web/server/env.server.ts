import { resolveLocalEmailPasswordLoginEnabled } from '@headways/auth/local-auth';
import { isIP } from 'node:net';

const runtimeEnv = globalThis.process.env;

function required(name: string): string {
  const value = runtimeEnv[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

export function isLoopbackHost(value: string | undefined): boolean {
  if (!value) return false;
  const host = value.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost') return true;
  const version = isIP(host);
  if (version === 4) return host.split('.')[0] === '127';
  if (version === 6) return host === '::1' || host === '0:0:0:0:0:0:0:1';
  return false;
}

function baseURL(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('APP_URL must be an absolute URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('APP_URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('APP_URL must not contain credentials');
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('APP_URL must be an origin without a path, query, or fragment');
  }
  if (
    parsed.protocol === 'http:' &&
    runtimeEnv.NODE_ENV === 'production' &&
    !(isLoopbackHost(parsed.hostname) && isLoopbackHost(runtimeEnv.HOST ?? '127.0.0.1'))
  ) {
    throw new Error(
      'APP_URL must use https in production unless APP_URL and HOST are both loopback',
    );
  }
  return value.replace(/\/+$/, '');
}

function sessionSecret(value: string): string {
  if (value.length < 16) {
    throw new Error('BETTER_AUTH_SECRET must be at least 16 characters');
  }
  return value;
}

function databaseURL(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('DATABASE_URL must be an absolute URL');
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL must use postgres or postgresql');
  }
  return value;
}

export const serverEnv = {
  APP_URL: baseURL(required('APP_URL')),
  BETTER_AUTH_SECRET: sessionSecret(required('BETTER_AUTH_SECRET')),
  DATABASE_URL: databaseURL(required('DATABASE_URL')),
};

export const emailPasswordLoginEnabled = resolveLocalEmailPasswordLoginEnabled({
  EMAIL_LOGIN_ENABLED: runtimeEnv.EMAIL_LOGIN_ENABLED,
  NODE_ENV: runtimeEnv.NODE_ENV,
});
