export type RuntimeInstallationMode = 'self_hosted' | 'managed_dedicated' | 'managed_shared';

export interface OidcRuntimeConfig {
  issuer: string;
  clientId: string;
  clientSecretEnv?: string;
  scopes: string[];
}

export interface IdentityRuntimeConfig {
  localAccounts: boolean;
  oidc?: OidcRuntimeConfig;
}

export interface SemanticEvaluatorConfig {
  enabled: boolean;
  baseUrl?: string;
  apiKeyEnv?: string;
  timeoutMs: number;
}

export interface ModelRuntimeConfig {
  baseUrl?: string;
  apiKeyEnv?: string;
  defaultModel?: string;
  semanticEvaluator: SemanticEvaluatorConfig;
}

export interface MessagingRuntimeConfig {
  enabled: boolean;
  webhookBaseUrl?: string;
  connectorEndpoints: Record<string, string>;
}

export interface EmailRuntimeConfig {
  enabled: boolean;
  transport: 'disabled' | 'smtp' | 'http';
  host?: string;
  port?: number;
  endpointUrl?: string;
  fromAddress?: string;
  secretEnv?: string;
}

export interface ObjectStorageRuntimeConfig {
  provider: 'local' | 's3' | 'gcs';
  endpointUrl?: string;
  bucket: string;
  region?: string;
  accessKeyEnv?: string;
  secretKeyEnv?: string;
}

export interface TelemetryRuntimeConfig {
  enabled: boolean;
  otlpEndpoint?: string;
  authHeaderEnv?: string;
  exportIntervalMs: number;
}

export interface WebhookRuntimeConfig {
  enabled: boolean;
  deliveryBaseUrl?: string;
  signingSecretEnv?: string;
  timeoutMs: number;
  maxAttempts: number;
}

export interface RuntimeConfig {
  mode: RuntimeInstallationMode;
  disconnected: boolean;
  identity: IdentityRuntimeConfig;
  model: ModelRuntimeConfig;
  messaging: MessagingRuntimeConfig;
  email: EmailRuntimeConfig;
  objectStorage: ObjectStorageRuntimeConfig;
  telemetry: TelemetryRuntimeConfig;
  webhooks: WebhookRuntimeConfig;
}

export type RuntimeConfigErrorCode =
  | 'INVALID_MODE'
  | 'INVALID_URL'
  | 'EMBEDDED_CREDENTIALS'
  | 'HOSTED_ENDPOINT_BLOCKED'
  | 'MISSING_REQUIRED_FIELD'
  | 'INVALID_VALUE';

export interface RuntimeConfigValidationIssue {
  code: RuntimeConfigErrorCode;
  field: string;
  message: string;
}

export class RuntimeConfigError extends Error {
  readonly issues: readonly RuntimeConfigValidationIssue[];

  constructor(issues: readonly RuntimeConfigValidationIssue[]) {
    super(
      `Invalid runtime configuration: ${issues.map((issue) => `${issue.field} (${issue.code})`).join(', ')}`,
    );
    this.name = 'RuntimeConfigError';
    this.issues = issues;
  }
}

export interface StartupDependencyReport {
  mode: RuntimeInstallationMode;
  disconnected: boolean;
  hostedRegistrationRequired: false;
  hostedHeartbeatRequired: false;
  billingServiceRequired: false;
  configuredServices: {
    identity: 'local' | 'oidc' | 'local+oidc';
    model: 'disabled' | 'configured';
    semanticEvaluator: 'disabled' | 'configured';
    messaging: 'disabled' | 'configured';
    email: 'disabled' | 'smtp' | 'http';
    objectStorage: 'local' | 's3' | 'gcs';
    telemetry: 'disabled' | 'otlp';
    webhooks: 'disabled' | 'configured';
  };
}

export interface RedactedRuntimeConfig {
  mode: RuntimeInstallationMode;
  disconnected: boolean;
  endpoints: {
    oidcIssuer: string | null;
    modelBaseUrl: string | null;
    semanticEvaluatorBaseUrl: string | null;
    messagingWebhookBaseUrl: string | null;
    connectorEndpointNames: string[];
    emailEndpoint: string | null;
    objectStorageEndpoint: string | null;
    otlpEndpoint: string | null;
    webhookDeliveryBaseUrl: string | null;
  };
  secretEnvRefs: string[];
}

const VALID_MODES = new Set<RuntimeInstallationMode>([
  'self_hosted',
  'managed_dedicated',
  'managed_shared',
]);

const HEADWAYS_OPERATED_DOMAINS = [
  'headways.ai',
  'headways.dev',
  'headways.cloud',
  'headways.app',
] as const;

export function isHeadwaysOperatedHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return false;
  return HEADWAYS_OPERATED_DOMAINS.some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`),
  );
}

function validateEndpointUrl(
  raw: string,
  field: string,
  disconnected: boolean,
  issues: RuntimeConfigValidationIssue[],
): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    issues.push({
      code: 'INVALID_URL',
      field,
      message: 'must be a valid http(s) URL',
    });
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    issues.push({
      code: 'INVALID_URL',
      field,
      message: 'URL scheme must be http or https',
    });
    return null;
  }

  if (parsed.username || parsed.password) {
    issues.push({
      code: 'EMBEDDED_CREDENTIALS',
      field,
      message: 'URL must not embed credentials; pass a secret env var reference instead',
    });
  }

  if (disconnected && isHeadwaysOperatedHost(parsed.hostname)) {
    issues.push({
      code: 'HOSTED_ENDPOINT_BLOCKED',
      field,
      message: `Headways-operated host "${parsed.hostname}" is not allowed in disconnected mode`,
    });
  }

  return parsed;
}

export function validateRuntimeConfig(config: RuntimeConfig): RuntimeConfigValidationIssue[] {
  const issues: RuntimeConfigValidationIssue[] = [];

  if (!VALID_MODES.has(config.mode)) {
    issues.push({
      code: 'INVALID_MODE',
      field: 'mode',
      message: `unsupported installation mode "${String(config.mode)}"`,
    });
  }

  if (!config.identity.localAccounts && !config.identity.oidc) {
    issues.push({
      code: 'MISSING_REQUIRED_FIELD',
      field: 'identity',
      message: 'at least one identity method (localAccounts or oidc) must be enabled',
    });
  }

  if (config.identity.oidc) {
    validateEndpointUrl(
      config.identity.oidc.issuer,
      'identity.oidc.issuer',
      config.disconnected,
      issues,
    );
    if (!config.identity.oidc.clientId.trim()) {
      issues.push({
        code: 'MISSING_REQUIRED_FIELD',
        field: 'identity.oidc.clientId',
        message: 'OIDC clientId is required when OIDC is configured',
      });
    }
  }

  if (config.model.baseUrl) {
    validateEndpointUrl(config.model.baseUrl, 'model.baseUrl', config.disconnected, issues);
  }

  if (config.model.semanticEvaluator.enabled) {
    if (!config.model.semanticEvaluator.baseUrl) {
      issues.push({
        code: 'MISSING_REQUIRED_FIELD',
        field: 'model.semanticEvaluator.baseUrl',
        message: 'semantic evaluator baseUrl is required when enabled',
      });
    } else {
      validateEndpointUrl(
        config.model.semanticEvaluator.baseUrl,
        'model.semanticEvaluator.baseUrl',
        config.disconnected,
        issues,
      );
    }
  }
  if (
    !Number.isInteger(config.model.semanticEvaluator.timeoutMs) ||
    config.model.semanticEvaluator.timeoutMs < 1
  ) {
    issues.push({
      code: 'INVALID_VALUE',
      field: 'model.semanticEvaluator.timeoutMs',
      message: 'timeoutMs must be a positive integer',
    });
  }

  if (config.messaging.webhookBaseUrl) {
    validateEndpointUrl(
      config.messaging.webhookBaseUrl,
      'messaging.webhookBaseUrl',
      config.disconnected,
      issues,
    );
  }
  for (const [name, endpoint] of Object.entries(config.messaging.connectorEndpoints)) {
    validateEndpointUrl(
      endpoint,
      `messaging.connectorEndpoints.${name}`,
      config.disconnected,
      issues,
    );
  }

  if (config.email.enabled) {
    if (config.email.transport === 'disabled') {
      issues.push({
        code: 'INVALID_VALUE',
        field: 'email.transport',
        message: 'email transport cannot be "disabled" when email.enabled is true',
      });
    } else if (config.email.transport === 'http') {
      if (!config.email.endpointUrl) {
        issues.push({
          code: 'MISSING_REQUIRED_FIELD',
          field: 'email.endpointUrl',
          message: 'email endpointUrl is required for http transport',
        });
      } else {
        validateEndpointUrl(
          config.email.endpointUrl,
          'email.endpointUrl',
          config.disconnected,
          issues,
        );
      }
    } else if (config.email.transport === 'smtp') {
      if (!config.email.host || !config.email.host.trim()) {
        issues.push({
          code: 'MISSING_REQUIRED_FIELD',
          field: 'email.host',
          message: 'email host is required for smtp transport',
        });
      } else if (config.disconnected && isHeadwaysOperatedHost(config.email.host)) {
        issues.push({
          code: 'HOSTED_ENDPOINT_BLOCKED',
          field: 'email.host',
          message: `Headways-operated host "${config.email.host}" is not allowed in disconnected mode`,
        });
      }
      if (
        config.email.port !== undefined &&
        (!Number.isInteger(config.email.port) || config.email.port < 1 || config.email.port > 65535)
      ) {
        issues.push({
          code: 'INVALID_VALUE',
          field: 'email.port',
          message: 'email port must be between 1 and 65535',
        });
      }
    }
  }

  if (!config.objectStorage.bucket.trim()) {
    issues.push({
      code: 'MISSING_REQUIRED_FIELD',
      field: 'objectStorage.bucket',
      message: 'objectStorage.bucket must be a non-empty string',
    });
  }
  if (config.objectStorage.endpointUrl) {
    validateEndpointUrl(
      config.objectStorage.endpointUrl,
      'objectStorage.endpointUrl',
      config.disconnected,
      issues,
    );
  }

  if (config.telemetry.enabled) {
    if (!config.telemetry.otlpEndpoint) {
      issues.push({
        code: 'MISSING_REQUIRED_FIELD',
        field: 'telemetry.otlpEndpoint',
        message: 'otlpEndpoint is required when telemetry is enabled',
      });
    } else {
      validateEndpointUrl(
        config.telemetry.otlpEndpoint,
        'telemetry.otlpEndpoint',
        config.disconnected,
        issues,
      );
    }
  }
  if (
    !Number.isInteger(config.telemetry.exportIntervalMs) ||
    config.telemetry.exportIntervalMs < 1
  ) {
    issues.push({
      code: 'INVALID_VALUE',
      field: 'telemetry.exportIntervalMs',
      message: 'exportIntervalMs must be a positive integer',
    });
  }

  if (config.webhooks.enabled) {
    if (!config.webhooks.deliveryBaseUrl) {
      issues.push({
        code: 'MISSING_REQUIRED_FIELD',
        field: 'webhooks.deliveryBaseUrl',
        message: 'deliveryBaseUrl is required when webhooks are enabled',
      });
    } else {
      validateEndpointUrl(
        config.webhooks.deliveryBaseUrl,
        'webhooks.deliveryBaseUrl',
        config.disconnected,
        issues,
      );
    }
  }
  if (!Number.isInteger(config.webhooks.timeoutMs) || config.webhooks.timeoutMs < 1) {
    issues.push({
      code: 'INVALID_VALUE',
      field: 'webhooks.timeoutMs',
      message: 'timeoutMs must be a positive integer',
    });
  }
  if (!Number.isInteger(config.webhooks.maxAttempts) || config.webhooks.maxAttempts < 1) {
    issues.push({
      code: 'INVALID_VALUE',
      field: 'webhooks.maxAttempts',
      message: 'maxAttempts must be a positive integer',
    });
  }

  return issues;
}

function readTrimmed(env: Record<string, string | undefined>, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readBoolean(
  env: Record<string, string | undefined>,
  key: string,
  fallback: boolean,
): boolean {
  const value = readTrimmed(env, key)?.toLowerCase();
  if (value === undefined) return fallback;
  return value === 'true' || value === '1';
}

function readPositiveInt(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
): number {
  const raw = readTrimmed(env, key);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) return Number.NaN;
  return Number.parseInt(raw, 10);
}

function readConnectorEndpoints(env: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  const prefix = 'HEADWAYS_CONNECTOR_ENDPOINT_';
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(prefix)) continue;
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) continue;
    const name = key.slice(prefix.length).toLowerCase().replaceAll('_', '-');
    if (name) result[name] = trimmed;
  }
  return result;
}

/**
 * Loads parameterized runtime configuration from environment variables with
 * zero hardcoded Headways-operated hosts and zero hosted startup dependencies.
 */
export function loadRuntimeConfig(
  env: Record<string, string | undefined> = {},
): RuntimeConfig {
  const mode = (readTrimmed(env, 'HEADWAYS_INSTALLATION_MODE') ??
    'self_hosted') as RuntimeInstallationMode;
  const disconnected = readBoolean(env, 'HEADWAYS_DISCONNECTED', mode === 'self_hosted');

  const oidcIssuer = readTrimmed(env, 'OIDC_ISSUER_URL');
  const oidcClientId = readTrimmed(env, 'OIDC_CLIENT_ID');
  const oidcScopes = (readTrimmed(env, 'OIDC_SCOPES') ?? 'openid profile email')
    .split(/[\s,]+/)
    .filter(Boolean);

  const emailTransportRaw = (readTrimmed(env, 'EMAIL_TRANSPORT') ?? 'disabled').toLowerCase();
  const emailTransport: EmailRuntimeConfig['transport'] =
    emailTransportRaw === 'smtp' || emailTransportRaw === 'http' ? emailTransportRaw : 'disabled';

  const objectStorageProviderRaw = (
    readTrimmed(env, 'OBJECT_STORAGE_PROVIDER') ?? 'local'
  ).toLowerCase();
  const objectStorageProvider: ObjectStorageRuntimeConfig['provider'] =
    objectStorageProviderRaw === 's3' || objectStorageProviderRaw === 'gcs'
      ? objectStorageProviderRaw
      : 'local';

  const config: RuntimeConfig = {
    mode,
    disconnected,
    identity: {
      localAccounts: readBoolean(env, 'IDENTITY_LOCAL_ACCOUNTS_ENABLED', true),
      ...(oidcIssuer
        ? {
            oidc: {
              issuer: oidcIssuer,
              clientId: oidcClientId ?? '',
              ...(readTrimmed(env, 'OIDC_CLIENT_SECRET_ENV')
                ? { clientSecretEnv: readTrimmed(env, 'OIDC_CLIENT_SECRET_ENV') }
                : {}),
              scopes: oidcScopes,
            },
          }
        : {}),
    },
    model: {
      ...(readTrimmed(env, 'MODEL_PROVIDER_BASE_URL')
        ? { baseUrl: readTrimmed(env, 'MODEL_PROVIDER_BASE_URL') }
        : {}),
      ...(readTrimmed(env, 'MODEL_PROVIDER_API_KEY_ENV')
        ? { apiKeyEnv: readTrimmed(env, 'MODEL_PROVIDER_API_KEY_ENV') }
        : {}),
      ...(readTrimmed(env, 'MODEL_DEFAULT_NAME')
        ? { defaultModel: readTrimmed(env, 'MODEL_DEFAULT_NAME') }
        : {}),
      semanticEvaluator: {
        enabled: readBoolean(env, 'SEMANTIC_EVALUATOR_ENABLED', false),
        ...(readTrimmed(env, 'SEMANTIC_EVALUATOR_BASE_URL')
          ? { baseUrl: readTrimmed(env, 'SEMANTIC_EVALUATOR_BASE_URL') }
          : {}),
        ...(readTrimmed(env, 'SEMANTIC_EVALUATOR_API_KEY_ENV')
          ? { apiKeyEnv: readTrimmed(env, 'SEMANTIC_EVALUATOR_API_KEY_ENV') }
          : {}),
        timeoutMs: readPositiveInt(env, 'SEMANTIC_EVALUATOR_TIMEOUT_MS', 10_000),
      },
    },
    messaging: {
      enabled: readBoolean(env, 'MESSAGING_ENABLED', false),
      ...(readTrimmed(env, 'MESSAGING_WEBHOOK_BASE_URL')
        ? { webhookBaseUrl: readTrimmed(env, 'MESSAGING_WEBHOOK_BASE_URL') }
        : {}),
      connectorEndpoints: readConnectorEndpoints(env),
    },
    email: {
      enabled: readBoolean(env, 'EMAIL_ENABLED', false),
      transport: emailTransport,
      ...(readTrimmed(env, 'EMAIL_SMTP_HOST')
        ? { host: readTrimmed(env, 'EMAIL_SMTP_HOST') }
        : {}),
      ...(readTrimmed(env, 'EMAIL_SMTP_PORT')
        ? { port: readPositiveInt(env, 'EMAIL_SMTP_PORT', 587) }
        : {}),
      ...(readTrimmed(env, 'EMAIL_HTTP_ENDPOINT_URL')
        ? { endpointUrl: readTrimmed(env, 'EMAIL_HTTP_ENDPOINT_URL') }
        : {}),
      ...(readTrimmed(env, 'EMAIL_FROM_ADDRESS')
        ? { fromAddress: readTrimmed(env, 'EMAIL_FROM_ADDRESS') }
        : {}),
      ...(readTrimmed(env, 'EMAIL_SECRET_ENV')
        ? { secretEnv: readTrimmed(env, 'EMAIL_SECRET_ENV') }
        : {}),
    },
    objectStorage: {
      provider: objectStorageProvider,
      ...(readTrimmed(env, 'OBJECT_STORAGE_ENDPOINT_URL')
        ? { endpointUrl: readTrimmed(env, 'OBJECT_STORAGE_ENDPOINT_URL') }
        : {}),
      bucket: readTrimmed(env, 'OBJECT_STORAGE_BUCKET') ?? 'headways-local',
      ...(readTrimmed(env, 'OBJECT_STORAGE_REGION')
        ? { region: readTrimmed(env, 'OBJECT_STORAGE_REGION') }
        : {}),
      ...(readTrimmed(env, 'OBJECT_STORAGE_ACCESS_KEY_ENV')
        ? { accessKeyEnv: readTrimmed(env, 'OBJECT_STORAGE_ACCESS_KEY_ENV') }
        : {}),
      ...(readTrimmed(env, 'OBJECT_STORAGE_SECRET_KEY_ENV')
        ? { secretKeyEnv: readTrimmed(env, 'OBJECT_STORAGE_SECRET_KEY_ENV') }
        : {}),
    },
    telemetry: {
      enabled: readBoolean(env, 'OTEL_EXPORT_ENABLED', false),
      ...(readTrimmed(env, 'OTEL_EXPORTER_OTLP_ENDPOINT')
        ? { otlpEndpoint: readTrimmed(env, 'OTEL_EXPORTER_OTLP_ENDPOINT') }
        : {}),
      ...(readTrimmed(env, 'OTEL_EXPORTER_AUTH_HEADER_ENV')
        ? { authHeaderEnv: readTrimmed(env, 'OTEL_EXPORTER_AUTH_HEADER_ENV') }
        : {}),
      exportIntervalMs: readPositiveInt(env, 'OTEL_EXPORT_INTERVAL_MS', 30_000),
    },
    webhooks: {
      enabled: readBoolean(env, 'WEBHOOKS_ENABLED', false),
      ...(readTrimmed(env, 'WEBHOOK_DELIVERY_BASE_URL')
        ? { deliveryBaseUrl: readTrimmed(env, 'WEBHOOK_DELIVERY_BASE_URL') }
        : {}),
      ...(readTrimmed(env, 'WEBHOOK_SIGNING_SECRET_ENV')
        ? { signingSecretEnv: readTrimmed(env, 'WEBHOOK_SIGNING_SECRET_ENV') }
        : {}),
      timeoutMs: readPositiveInt(env, 'WEBHOOK_TIMEOUT_MS', 5_000),
      maxAttempts: readPositiveInt(env, 'WEBHOOK_MAX_ATTEMPTS', 5),
    },
  };

  const issues = validateRuntimeConfig(config);
  if (issues.length > 0) {
    throw new RuntimeConfigError(issues);
  }
  return config;
}

export function describeStartupDependencies(config: RuntimeConfig): StartupDependencyReport {
  const identityMode =
    config.identity.localAccounts && config.identity.oidc
      ? 'local+oidc'
      : config.identity.oidc
        ? 'oidc'
        : 'local';

  return {
    mode: config.mode,
    disconnected: config.disconnected,
    hostedRegistrationRequired: false,
    hostedHeartbeatRequired: false,
    billingServiceRequired: false,
    configuredServices: {
      identity: identityMode,
      model: config.model.baseUrl ? 'configured' : 'disabled',
      semanticEvaluator: config.model.semanticEvaluator.enabled ? 'configured' : 'disabled',
      messaging: config.messaging.enabled ? 'configured' : 'disabled',
      email: config.email.enabled ? config.email.transport : 'disabled',
      objectStorage: config.objectStorage.provider,
      telemetry: config.telemetry.enabled ? 'otlp' : 'disabled',
      webhooks: config.webhooks.enabled ? 'configured' : 'disabled',
    },
  };
}

export function redactRuntimeConfig(config: RuntimeConfig): RedactedRuntimeConfig {
  const secretEnvRefs = [
    config.identity.oidc?.clientSecretEnv,
    config.model.apiKeyEnv,
    config.model.semanticEvaluator.apiKeyEnv,
    config.email.secretEnv,
    config.objectStorage.accessKeyEnv,
    config.objectStorage.secretKeyEnv,
    config.telemetry.authHeaderEnv,
    config.webhooks.signingSecretEnv,
  ].filter((value): value is string => typeof value === 'string' && value.length > 0);

  return {
    mode: config.mode,
    disconnected: config.disconnected,
    endpoints: {
      oidcIssuer: config.identity.oidc?.issuer ?? null,
      modelBaseUrl: config.model.baseUrl ?? null,
      semanticEvaluatorBaseUrl: config.model.semanticEvaluator.baseUrl ?? null,
      messagingWebhookBaseUrl: config.messaging.webhookBaseUrl ?? null,
      connectorEndpointNames: Object.keys(config.messaging.connectorEndpoints).sort(),
      emailEndpoint:
        config.email.transport === 'http'
          ? (config.email.endpointUrl ?? null)
          : config.email.transport === 'smtp'
            ? (config.email.host ?? null)
            : null,
      objectStorageEndpoint: config.objectStorage.endpointUrl ?? null,
      otlpEndpoint: config.telemetry.otlpEndpoint ?? null,
      webhookDeliveryBaseUrl: config.webhooks.deliveryBaseUrl ?? null,
    },
    secretEnvRefs,
  };
}
