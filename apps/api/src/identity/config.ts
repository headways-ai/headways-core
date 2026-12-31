/** Pinned adapter API version; the route asserts the auth export equals this at runtime. */
export const IDENTITY_RECEIVER_ADAPTER_API_VERSION = 'identity.headways.dev/v1' as const;

export type IdentityReceiverBindingV1 = {
  apiVersion: typeof IDENTITY_RECEIVER_ADAPTER_API_VERSION;
  adapterId: string;
  organizationId: string;
  issuer: string;
  audience: string;
  compatibleCore: string;
  status: 'active' | 'disabled';
};

export type IdentityReceiverDirectoryDomainsV1 =
  | { mode: 'none' }
  | { mode: 'list'; domains: readonly string[] };

export type IdentityReceiverApiConfig =
  | { enabled: false }
  | {
      enabled: true;
      audience: string;
      expectedSender: string;
      expectedSubject: string;
      binding: IdentityReceiverBindingV1;
      directoryDomains: IdentityReceiverDirectoryDomainsV1;
    };

export class IdentityReceiverApiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdentityReceiverApiConfigurationError';
  }
}

function trimmed(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.trim();
  return result.length > 0 ? result : undefined;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = trimmed(env[key]);
  if (!value) {
    throw new IdentityReceiverApiConfigurationError(
      `${key} is required when the identity receiver API is enabled`,
    );
  }
  return value;
}

function parseDirectoryDomains(raw: string | undefined): IdentityReceiverDirectoryDomainsV1 {
  const value = trimmed(raw);
  if (!value) {
    throw new IdentityReceiverApiConfigurationError(
      'IDENTITY_RECEIVER_DIRECTORY_DOMAINS is required when the identity receiver API is enabled; use `none` or a comma-separated domain list',
    );
  }
  if (value.toLowerCase() === 'none') return { mode: 'none' };
  const domains = value.split(',').map((domain) => domain.trim().toLowerCase());
  if (domains.some((domain) => domain.length === 0)) {
    throw new IdentityReceiverApiConfigurationError(
      'IDENTITY_RECEIVER_DIRECTORY_DOMAINS must not contain empty entries',
    );
  }
  return { mode: 'list', domains };
}

/** Off unless `IDENTITY_RECEIVER_API_ENABLED` is exactly `true`; other values are not read. */
export function loadIdentityReceiverApiConfig(
  env: NodeJS.ProcessEnv = process.env,
): IdentityReceiverApiConfig {
  if (env.IDENTITY_RECEIVER_API_ENABLED !== 'true') return { enabled: false };

  const audience = required(env, 'IDENTITY_RECEIVER_AUDIENCE');
  const expectedSender = required(env, 'IDENTITY_RECEIVER_EXPECTED_SENDER').toLowerCase();
  const expectedSubject = required(env, 'IDENTITY_RECEIVER_EXPECTED_SUBJECT');
  const adapterId = required(env, 'IDENTITY_RECEIVER_ADAPTER_ID');
  const organizationId = required(env, 'IDENTITY_RECEIVER_ORGANIZATION_ID');
  const issuer = required(env, 'IDENTITY_RECEIVER_ISSUER');
  const compatibleCore = required(env, 'IDENTITY_RECEIVER_COMPATIBLE_CORE');
  const directoryDomains = parseDirectoryDomains(env.IDENTITY_RECEIVER_DIRECTORY_DOMAINS);

  return {
    enabled: true,
    audience,
    expectedSender,
    expectedSubject,
    binding: {
      apiVersion: IDENTITY_RECEIVER_ADAPTER_API_VERSION,
      adapterId,
      organizationId,
      issuer,
      audience,
      compatibleCore,
      status: 'active',
    },
    directoryDomains,
  };
}
