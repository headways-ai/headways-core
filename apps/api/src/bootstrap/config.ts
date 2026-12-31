import { isIP } from 'node:net';

export type BootstrapClaimApiConfig =
  | { enabled: false }
  | {
      enabled: true;
      baseURL: string;
      secret: string;
    };

export class BootstrapClaimApiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BootstrapClaimApiConfigurationError';
  }
}

function isLoopbackHost(value: string | undefined): boolean {
  if (!value) return false;
  const host = value.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost') return true;
  const version = isIP(host);
  if (version === 4) return host.split('.')[0] === '127';
  if (version === 6) return host === '::1' || host === '0:0:0:0:0:0:0:1';
  return false;
}

export function resolveCoreApiBindHost(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const host = env.HOST?.trim();
  return host ? host : undefined;
}

function validatedBaseURL(value: string, env: NodeJS.ProcessEnv): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BootstrapClaimApiConfigurationError('APP_URL must be an absolute URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BootstrapClaimApiConfigurationError('APP_URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new BootstrapClaimApiConfigurationError('APP_URL must not contain credentials');
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new BootstrapClaimApiConfigurationError(
      'APP_URL must be an origin without a path, query, or fragment',
    );
  }
  if (
    parsed.protocol === 'http:' &&
    !(isLoopbackHost(parsed.hostname) && isLoopbackHost(resolveCoreApiBindHost(env)))
  ) {
    throw new BootstrapClaimApiConfigurationError(
      'APP_URL must use https unless APP_URL and HOST are both loopback',
    );
  }
  return value.replace(/\/+$/, '');
}

function validatedSecret(value: string): string {
  if (value.length < 16) {
    throw new BootstrapClaimApiConfigurationError(
      'BETTER_AUTH_SECRET must be at least 16 characters',
    );
  }
  return value;
}

export function assertBootstrapClaimApiConfig(
  config: Extract<BootstrapClaimApiConfig, { enabled: true }>,
  env: NodeJS.ProcessEnv = process.env,
): void {
  validatedBaseURL(config.baseURL, env);
  validatedSecret(config.secret);
}

export function loadBootstrapClaimApiConfig(
  env: NodeJS.ProcessEnv = process.env,
): BootstrapClaimApiConfig {
  const appUrl = env.APP_URL || undefined;
  const secret = env.BETTER_AUTH_SECRET || undefined;
  if (!appUrl || !secret) return { enabled: false };
  return {
    enabled: true,
    baseURL: validatedBaseURL(appUrl, env),
    secret: validatedSecret(secret),
  };
}
