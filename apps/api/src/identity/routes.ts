/**
 * Opt-in Core HTTP receiver; disabled requests, even with auth headers, get
 * `404 IDENTITY_RECEIVER_DISABLED`, and auth runs before the body is read.
 */
import type { PrismaClient } from '@headways/db';
import { Hono, type Context } from 'hono';
import { randomUUID } from 'node:crypto';
import type { ControlPlaneIdTokenVerifier } from '../control-plane-auth.js';
import { verifyGoogleControlPlaneIdToken } from '../control-plane-auth.js';
import {
  IDENTITY_RECEIVER_ADAPTER_API_VERSION,
  IdentityReceiverApiConfigurationError,
  type IdentityReceiverApiConfig,
  type IdentityReceiverBindingV1,
  type IdentityReceiverDirectoryDomainsV1,
} from './config.js';

export const IDENTITY_RECEIVER_BASE_PATH = '/internal/identity/v1' as const;
export const IDENTITY_RECEIVER_COMMANDS_PATH = '/internal/identity/v1/commands' as const;
const COMMANDS_SUBPATH = '/commands';

export type IdentityReceiverIdTokenVerifier = ControlPlaneIdTokenVerifier;

type EnabledIdentityReceiverConfig = Extract<IdentityReceiverApiConfig, { enabled: true }>;

export type IdentityReceiverRoutesOptions = {
  config: IdentityReceiverApiConfig;
  prisma: PrismaClient;
  verifyIdToken?: IdentityReceiverIdTokenVerifier;
  now?: () => Date;
};

type IdentityReceiverErrorStatus = 400 | 401 | 403 | 404 | 500 | 503;

type TrustedBindingV1 = {
  sender: { subject: string; email?: string };
  binding: IdentityReceiverBindingV1;
  directoryDomains: IdentityReceiverDirectoryDomainsV1;
};

type IdentityAdapterReceiptV1 = {
  apiVersion: string;
  kind: 'IdentityAdapterReceiptV1';
  requestId: string;
  adapterId: string;
  organizationId: string;
  outcome: 'applied' | 'unchanged' | 'rejected';
  replayed: boolean;
  retryable: boolean;
  code?: string;
};

type IdentityReceiverFailureReason =
  | 'transport_unavailable'
  | 'invalid_binding'
  | 'malformed_request'
  | 'invalid_clock'
  | 'transaction_unavailable';

type IdentityAdapterReceiveResultV1 =
  | { ok: true; receipt: IdentityAdapterReceiptV1 }
  | { ok: false; reason: IdentityReceiverFailureReason };

type IdentityAdapterVerifiedTransport = {
  verify(
    inbound: unknown,
  ): Promise<
    { ok: true; delivery: { binding: IdentityReceiverBindingV1; message: unknown } } | { ok: false }
  >;
};

type IdentityAuthModule = {
  IDENTITY_ADAPTER_API_VERSION: string;
  validateIdentityAdapterTrustedBindings(
    bindings: readonly TrustedBindingV1[],
  ): readonly TrustedBindingV1[];
  createIdentityAdapterPrismaTransactionPort(
    prisma: PrismaClient,
    options: { trustedBindings: readonly TrustedBindingV1[] },
  ): unknown;
  receiveIdentityAdapterRequestV1(
    dependencies: {
      transport: IdentityAdapterVerifiedTransport;
      transaction: unknown;
      now: () => Date;
    },
    inbound: unknown,
  ): Promise<IdentityAdapterReceiveResultV1>;
};

let authModulePromise: Promise<IdentityAuthModule> | undefined;

/**
 * Deferred because a static import pulls the accepted receiver's
 * `noUncheckedIndexedAccess` diagnostics into the stricter API type-check.
 */
function loadIdentityAuthModule(): Promise<IdentityAuthModule> {
  authModulePromise ??= import('@headways/auth' as string) as Promise<IdentityAuthModule>;
  return authModulePromise;
}

function identityRequestId(c: Context): string {
  return c.req.header('x-request-id')?.trim() || randomUUID();
}

function errorJson(c: Context, status: IdentityReceiverErrorStatus, code: string, message: string) {
  return c.json(
    { error: { code, message, requestId: identityRequestId(c), retryable: false } },
    status,
  );
}

function bearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

function isJsonContentType(value: string | undefined): boolean {
  if (typeof value !== 'string') return false;
  return /^application\/json(?:\s*;|$)/i.test(value.trim());
}

function validateEnabledConfig(config: EnabledIdentityReceiverConfig): TrustedBindingV1 {
  if (
    typeof config.audience !== 'string' ||
    config.audience.trim().length === 0 ||
    config.audience !== config.audience.trim()
  ) {
    throw new IdentityReceiverApiConfigurationError(
      'an explicit identity receiver audience is required',
    );
  }
  if (
    typeof config.expectedSubject !== 'string' ||
    config.expectedSubject.trim().length === 0 ||
    config.expectedSubject !== config.expectedSubject.trim()
  ) {
    throw new IdentityReceiverApiConfigurationError(
      'an explicit stable identity receiver sender subject is required',
    );
  }
  if (
    typeof config.expectedSender !== 'string' ||
    config.expectedSender.trim().length === 0 ||
    config.expectedSender !== config.expectedSender.trim()
  ) {
    throw new IdentityReceiverApiConfigurationError(
      'an explicit verified identity receiver sender email is required',
    );
  }
  if (config.binding.audience !== config.audience) {
    throw new IdentityReceiverApiConfigurationError(
      'the trusted identity binding audience must equal the configured receiver audience',
    );
  }
  if (config.binding.apiVersion !== IDENTITY_RECEIVER_ADAPTER_API_VERSION) {
    throw new IdentityReceiverApiConfigurationError(
      'the trusted identity binding does not match the pinned adapter API version',
    );
  }
  for (const field of ['adapterId', 'organizationId', 'issuer', 'compatibleCore'] as const) {
    const value = config.binding[field];
    if (typeof value !== 'string' || value.trim().length === 0 || value !== value.trim()) {
      throw new IdentityReceiverApiConfigurationError(
        `the trusted identity binding ${field} is invalid`,
      );
    }
  }
  if (config.binding.status !== 'active' && config.binding.status !== 'disabled') {
    throw new IdentityReceiverApiConfigurationError(
      'the trusted identity binding status is invalid',
    );
  }
  if (config.directoryDomains.mode === 'list') {
    const domains = config.directoryDomains.domains;
    if (
      !Array.isArray(domains) ||
      domains.length === 0 ||
      domains.some((domain) => typeof domain !== 'string' || domain.trim().length === 0)
    ) {
      throw new IdentityReceiverApiConfigurationError(
        'the identity receiver directory domain policy is invalid',
      );
    }
  } else if (config.directoryDomains.mode !== 'none') {
    throw new IdentityReceiverApiConfigurationError(
      'the identity receiver directory domain policy is invalid',
    );
  }
  return {
    sender: {
      subject: config.expectedSubject,
      email: config.expectedSender.trim().toLowerCase(),
    },
    binding: config.binding,
    directoryDomains: config.directoryDomains,
  };
}

function senderMatches(
  config: EnabledIdentityReceiverConfig,
  identity: { subject: string; email?: string; emailVerified?: boolean },
): boolean {
  if (identity.subject !== config.expectedSubject) return false;
  if (identity.emailVerified !== true) return false;
  if (typeof identity.email !== 'string') return false;
  return identity.email.trim().toLowerCase() === config.expectedSender.trim().toLowerCase();
}

/** Disabled still mounts an `ALL` handler so the path fails closed without changing non-ALL route tables. */
export function createIdentityReceiverRoutes(options: IdentityReceiverRoutesOptions): Hono {
  const routes = new Hono({ strict: false });
  const { config } = options;

  if (!config.enabled) {
    routes.all(COMMANDS_SUBPATH, (c) =>
      errorJson(c, 404, 'IDENTITY_RECEIVER_DISABLED', 'the hosted identity receiver is disabled'),
    );
    return routes;
  }

  const enabledConfig: EnabledIdentityReceiverConfig = config;
  const trustedBinding = validateEnabledConfig(enabledConfig);
  const verifyIdToken = options.verifyIdToken ?? verifyGoogleControlPlaneIdToken;
  const now = options.now ?? (() => new Date());

  let runtime:
    | {
        transaction: unknown;
        transport: IdentityAdapterVerifiedTransport;
      }
    | undefined;

  async function ensureRuntime(auth: IdentityAuthModule) {
    if (runtime) return runtime;
    if (auth.IDENTITY_ADAPTER_API_VERSION !== IDENTITY_RECEIVER_ADAPTER_API_VERSION) {
      throw new IdentityReceiverApiConfigurationError(
        'the identity adapter API version does not match the pinned receiver contract',
      );
    }
    let trustedBindings;
    try {
      trustedBindings = auth.validateIdentityAdapterTrustedBindings([trustedBinding]);
    } catch (error) {
      throw new IdentityReceiverApiConfigurationError(
        error instanceof Error ? error.message : 'the identity receiver binding is invalid',
      );
    }
    const trusted = trustedBindings[0];
    if (!trusted) {
      throw new IdentityReceiverApiConfigurationError('the identity receiver binding is invalid');
    }
    if (trusted.binding.audience !== enabledConfig.audience) {
      throw new IdentityReceiverApiConfigurationError(
        'the trusted identity binding audience must equal the configured receiver audience',
      );
    }
    const transaction = auth.createIdentityAdapterPrismaTransactionPort(options.prisma, {
      trustedBindings: [trusted],
    });
    // Binding comes from trusted configuration; the request body never selects or widens it.
    const transport: IdentityAdapterVerifiedTransport = {
      async verify(inbound) {
        return { ok: true, delivery: { binding: trusted.binding, message: inbound } };
      },
    };
    runtime = { transaction, transport };
    return runtime;
  }

  routes.post(COMMANDS_SUBPATH, async (c) => {
    const idToken = bearerToken(c.req.header('authorization'));
    if (!idToken) {
      return errorJson(
        c,
        401,
        'IDENTITY_RECEIVER_UNAUTHORIZED',
        'a workload identity bearer token is required',
      );
    }

    let identity;
    try {
      identity = await verifyIdToken({ idToken, audience: enabledConfig.audience });
    } catch {
      identity = null;
    }
    if (!identity || typeof identity.subject !== 'string' || identity.subject.length === 0) {
      return errorJson(
        c,
        401,
        'IDENTITY_RECEIVER_UNAUTHORIZED',
        'the workload identity token is not valid for this receiver',
      );
    }
    if (!senderMatches(enabledConfig, identity)) {
      return errorJson(
        c,
        403,
        'IDENTITY_RECEIVER_FORBIDDEN',
        'the verified workload sender is not authorized for this receiver',
      );
    }

    if (!isJsonContentType(c.req.header('content-type'))) {
      return errorJson(
        c,
        400,
        'IDENTITY_RECEIVER_INVALID_REQUEST',
        'a JSON request body is required',
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(await c.req.text());
    } catch {
      return errorJson(
        c,
        400,
        'IDENTITY_RECEIVER_INVALID_REQUEST',
        'the request body is not valid JSON',
      );
    }

    let result: IdentityAdapterReceiveResultV1;
    try {
      const auth = await loadIdentityAuthModule();
      const { transaction, transport } = await ensureRuntime(auth);
      result = await auth.receiveIdentityAdapterRequestV1({ transport, transaction, now }, body);
    } catch (error) {
      if (error instanceof IdentityReceiverApiConfigurationError) {
        return errorJson(
          c,
          500,
          'IDENTITY_RECEIVER_MISCONFIGURED',
          'the identity receiver binding is invalid',
        );
      }
      return errorJson(
        c,
        503,
        'IDENTITY_RECEIVER_UNAVAILABLE',
        'the identity receiver is unavailable',
      );
    }
    if (!result.ok) {
      switch (result.reason) {
        case 'malformed_request':
          return errorJson(
            c,
            400,
            'IDENTITY_RECEIVER_INVALID_REQUEST',
            'the identity command envelope is malformed',
          );
        case 'transaction_unavailable':
          return errorJson(
            c,
            503,
            'IDENTITY_RECEIVER_UNAVAILABLE',
            'the identity command could not be committed',
          );
        case 'invalid_clock':
          return errorJson(
            c,
            503,
            'IDENTITY_RECEIVER_UNAVAILABLE',
            'the identity receiver clock is unavailable',
          );
        case 'transport_unavailable':
          return errorJson(
            c,
            401,
            'IDENTITY_RECEIVER_UNAUTHORIZED',
            'the workload identity is not authorized',
          );
        case 'invalid_binding':
          return errorJson(
            c,
            500,
            'IDENTITY_RECEIVER_MISCONFIGURED',
            'the identity receiver binding is invalid',
          );
      }
    }

    const receipt: IdentityAdapterReceiptV1 = result.receipt;
    return c.json(receipt, 200);
  });

  return routes;
}
