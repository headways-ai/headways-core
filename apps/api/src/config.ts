import { loadBootstrapClaimApiConfig } from './bootstrap/config.js';
import {
  CAPABILITY_GATE_DEFAULT_TIMEOUT_MS,
  CAPABILITY_GATE_MAX_TIMEOUT_MS,
  CapabilityGateConfigurationError,
  validateCapabilityGateEndpointUrl,
  type CapabilityGateConfig,
} from './capability-gate.js';

export const DEFAULT_CONTROL_PLANE_ORGANIZATION_LIMIT = 100;

export type ControlPlaneApiSender = {
  subject: string;
  email?: string;
};

export type ControlPlaneApiConfig =
  | { enabled: false; organizationLimit: number }
  | {
      enabled: true;
      organizationLimit: number;
      audience: string;
      sender: ControlPlaneApiSender;
    };

export class ControlPlaneApiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ControlPlaneApiConfigurationError';
  }
}

function trimmed(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.trim();
  return result.length > 0 ? result : undefined;
}

function organizationLimit(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? String(DEFAULT_CONTROL_PLANE_ORGANIZATION_LIMIT), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CONTROL_PLANE_ORGANIZATION_LIMIT;
}

export function loadControlPlaneApiConfig(
  env: NodeJS.ProcessEnv = process.env,
): ControlPlaneApiConfig {
  const limit = organizationLimit(env.CONTROL_PLANE_ORGANIZATION_LIMIT);
  if (env.CONTROL_PLANE_API_ENABLED !== 'true') {
    return { enabled: false, organizationLimit: limit };
  }

  const audience = trimmed(env.CONTROL_PLANE_MANAGEMENT_AUDIENCE);
  if (!audience) {
    throw new ControlPlaneApiConfigurationError(
      'CONTROL_PLANE_MANAGEMENT_AUDIENCE is required when the control-plane API is enabled',
    );
  }

  const subject = trimmed(env.CONTROL_PLANE_WORKLOAD_IDENTITY);
  if (!subject) {
    throw new ControlPlaneApiConfigurationError(
      'CONTROL_PLANE_WORKLOAD_IDENTITY is required when the control-plane API is enabled; an email is never sufficient',
    );
  }

  const email = trimmed(env.CONTROL_PLANE_SERVICE_ACCOUNT_EMAIL)?.toLowerCase();
  return {
    enabled: true,
    organizationLimit: limit,
    audience,
    sender: { subject, ...(email ? { email } : {}) },
  };
}

export type WebhookAdminApiConfig =
  | { enabled: false }
  | {
      enabled: true;
      baseURL: string;
      secret: string;
      capabilityGate: CapabilityGateConfig;
    };

export class WebhookAdminApiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookAdminApiConfigurationError';
  }
}

function capabilityGateTimeout(raw: string | undefined): number {
  if (raw === undefined) return CAPABILITY_GATE_DEFAULT_TIMEOUT_MS;
  const value = raw.trim();
  if (!/^\d+$/.test(value)) {
    throw new CapabilityGateConfigurationError(
      `CAPABILITY_GATE_TIMEOUT_MS must be an integer between 1 and ${CAPABILITY_GATE_MAX_TIMEOUT_MS}`,
    );
  }
  const parsed = Number.parseInt(value, 10);
  if (parsed < 1 || parsed > CAPABILITY_GATE_MAX_TIMEOUT_MS) {
    throw new CapabilityGateConfigurationError(
      `CAPABILITY_GATE_TIMEOUT_MS must be an integer between 1 and ${CAPABILITY_GATE_MAX_TIMEOUT_MS}`,
    );
  }
  return parsed;
}

/**
 * Capability gate configuration is opt-in. An unset or non-`true`
 * `CAPABILITY_GATE_ENABLED` keeps the OSS default: no out-of-process call and
 * no network seam, regardless of other supplied values.
 */
export function loadCapabilityGateConfig(
  env: NodeJS.ProcessEnv = process.env,
): CapabilityGateConfig {
  if (env.CAPABILITY_GATE_ENABLED !== 'true') return { enabled: false };

  const endpointUrl = trimmed(env.CAPABILITY_GATE_URL);
  if (!endpointUrl) {
    throw new CapabilityGateConfigurationError(
      'CAPABILITY_GATE_URL is required when the capability gate is enabled',
    );
  }
  validateCapabilityGateEndpointUrl(endpointUrl);

  const bearerToken = trimmed(env.CAPABILITY_GATE_BEARER_TOKEN);
  const timeoutMs = capabilityGateTimeout(env.CAPABILITY_GATE_TIMEOUT_MS);
  return {
    enabled: true,
    endpointUrl,
    ...(bearerToken ? { bearerToken } : {}),
    timeoutMs,
  };
}

/**
 * Webhook admin routes are opt-in and reuse the shared stock Web session
 * configuration (`APP_URL` + `BETTER_AUTH_SECRET`) so the API can verify Web
 * session cookies locally. Unset or non-`true` `WEBHOOK_ADMIN_API_ENABLED`
 * returns `{ enabled: false }` without validating or reading other values.
 */
export function loadWebhookAdminApiConfig(
  env: NodeJS.ProcessEnv = process.env,
): WebhookAdminApiConfig {
  if (env.WEBHOOK_ADMIN_API_ENABLED !== 'true') return { enabled: false };

  const bootstrap = loadBootstrapClaimApiConfig(env);
  if (!bootstrap.enabled) {
    throw new WebhookAdminApiConfigurationError(
      'APP_URL and BETTER_AUTH_SECRET are required when the webhook admin API is enabled',
    );
  }
  return {
    enabled: true,
    baseURL: bootstrap.baseURL,
    secret: bootstrap.secret,
    capabilityGate: loadCapabilityGateConfig(env),
  };
}
