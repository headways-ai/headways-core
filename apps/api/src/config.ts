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
