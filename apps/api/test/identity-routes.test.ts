import { readFileSync } from 'node:fs';
import type { PrismaClient } from '@headways/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const receiveState = vi.hoisted(() => ({
  override: undefined as
    | undefined
    | ((dependencies: unknown, inbound: unknown) => Promise<unknown>),
}));

vi.mock('@headways/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@headways/auth')>();
  return {
    ...actual,
    receiveIdentityAdapterRequestV1: async (dependencies: unknown, inbound: unknown) => {
      if (receiveState.override) return await receiveState.override(dependencies, inbound);
      return await actual.receiveIdentityAdapterRequestV1(dependencies as never, inbound);
    },
  };
});

import { createCoreApiApp } from '../src/app.js';
import type { ControlPlaneIdTokenVerifier } from '../src/control-plane-auth.js';
import {
  IdentityReceiverApiConfigurationError,
  loadIdentityReceiverApiConfig,
  type IdentityReceiverApiConfig,
} from '../src/identity/config.js';
import {
  createIdentityReceiverRoutes,
  IDENTITY_RECEIVER_BASE_PATH,
  IDENTITY_RECEIVER_COMMANDS_PATH,
} from '../src/identity/routes.js';

const audience = 'https://core-identity-route.example.test/internal/identity/v1/commands';
const expectedSender = 'identity-route-sender@example.test';
const expectedSubject = 'identity-route-sender';
const adapterId = 'synthetic-identity-route-adapter';
const organizationId = 'org-identity-route';
const issuer = 'https://issuer.example.test';
const apiVersion = 'identity.headways.dev/v1';

const enabledConfig: Extract<IdentityReceiverApiConfig, { enabled: true }> = {
  enabled: true,
  audience,
  expectedSender,
  expectedSubject,
  binding: {
    apiVersion,
    adapterId,
    organizationId,
    issuer,
    audience,
    compatibleCore: '^1.0.0',
    status: 'active',
  },
  directoryDomains: { mode: 'list', domains: ['example.test'] },
};

const controlPlane = { enabled: false as const, organizationLimit: 100 };

type IdentityClaims = {
  subject: string;
  email?: string;
  emailVerified?: boolean;
  aud?: string;
};

const claimsByToken: Record<string, IdentityClaims> = {
  'valid-token': { subject: expectedSubject, email: expectedSender, emailVerified: true },
  'wrong-subject-token': {
    subject: 'some-other-subject',
    email: expectedSender,
    emailVerified: true,
  },
  'wrong-email-token': {
    subject: expectedSubject,
    email: 'other-sender@example.test',
    emailVerified: true,
  },
  'unverified-email-token': {
    subject: expectedSubject,
    email: expectedSender,
    emailVerified: false,
  },
  'missing-email-token': { subject: expectedSubject },
  'wrong-audience-token': {
    subject: expectedSubject,
    email: expectedSender,
    emailVerified: true,
    aud: 'https://different-audience.example.test',
  },
};

const verifyToken: ControlPlaneIdTokenVerifier = async ({
  idToken,
  audience: requestedAudience,
}) => {
  const claims = claimsByToken[idToken];
  if (!claims) return null;
  if (claims.aud !== undefined && claims.aud !== requestedAudience) return null;
  return {
    subject: claims.subject,
    ...(claims.email === undefined ? {} : { email: claims.email }),
    ...(claims.emailVerified === undefined ? {} : { emailVerified: claims.emailVerified }),
  };
};

const emptyPrisma = {} as unknown as PrismaClient;

function appWith(
  options: {
    config?: IdentityReceiverApiConfig;
    prisma?: PrismaClient;
    verifier?: ControlPlaneIdTokenVerifier;
    now?: () => Date;
  } = {},
) {
  return createCoreApiApp({
    prisma: options.prisma ?? emptyPrisma,
    controlPlane,
    identityReceiver: options.config ?? enabledConfig,
    verifyIdentityReceiverToken: options.verifier ?? verifyToken,
  });
}

function commandBody(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    apiVersion,
    kind: 'IdentityLifecycleCommandV1',
    commandId: 'command-1',
    adapterId,
    organizationId,
    issuer,
    audience,
    issuedAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 300_000).toISOString(),
    operation: {
      operation: 'membership.upsert',
      subject: 'subject-1',
      email: 'member@example.test',
      role: 'member',
    },
    ...overrides,
  };
}

async function postCommand(
  app: ReturnType<typeof createCoreApiApp>,
  body: unknown,
  options: {
    token?: string | null;
    contentType?: string | null;
    rawBody?: string;
  } = {},
) {
  const headers: Record<string, string> = {};
  if (options.contentType !== null)
    headers['content-type'] = options.contentType ?? 'application/json';
  if (options.token !== null) {
    headers.authorization = `Bearer ${options.token ?? 'valid-token'}`;
  }
  return app.request(IDENTITY_RECEIVER_COMMANDS_PATH, {
    method: 'POST',
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

async function errorCode(response: Response): Promise<string | undefined> {
  const body = (await response.json()) as { error?: { code?: string } };
  return body.error?.code;
}

const appliedReceipt = {
  apiVersion,
  kind: 'IdentityAdapterReceiptV1',
  requestId: 'command-1',
  adapterId,
  organizationId,
  outcome: 'applied',
  replayed: false,
  retryable: false,
};

const identityEnvKeys = [
  'IDENTITY_RECEIVER_API_ENABLED',
  'IDENTITY_RECEIVER_AUDIENCE',
  'IDENTITY_RECEIVER_EXPECTED_SENDER',
  'IDENTITY_RECEIVER_EXPECTED_SUBJECT',
  'IDENTITY_RECEIVER_ADAPTER_ID',
  'IDENTITY_RECEIVER_ORGANIZATION_ID',
  'IDENTITY_RECEIVER_ISSUER',
  'IDENTITY_RECEIVER_COMPATIBLE_CORE',
  'IDENTITY_RECEIVER_DIRECTORY_DOMAINS',
];

const savedIdentityEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  receiveState.override = undefined;
  for (const key of identityEnvKeys) {
    savedIdentityEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  receiveState.override = undefined;
  for (const key of identityEnvKeys) {
    const saved = savedIdentityEnv[key];
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
});

describe('identity receiver API configuration', () => {
  it('is disabled by default and ignores partial values while disabled', () => {
    expect(loadIdentityReceiverApiConfig({})).toEqual({ enabled: false });
    expect(
      loadIdentityReceiverApiConfig({
        IDENTITY_RECEIVER_AUDIENCE: audience,
        IDENTITY_RECEIVER_EXPECTED_SENDER: expectedSender,
        IDENTITY_RECEIVER_EXPECTED_SUBJECT: expectedSubject,
        IDENTITY_RECEIVER_ADAPTER_ID: adapterId,
        IDENTITY_RECEIVER_ORGANIZATION_ID: organizationId,
        IDENTITY_RECEIVER_ISSUER: issuer,
        IDENTITY_RECEIVER_COMPATIBLE_CORE: '^1.0.0',
        IDENTITY_RECEIVER_DIRECTORY_DOMAINS: 'example.test',
      }),
    ).toEqual({ enabled: false });
    for (const raw of ['TRUE', '1', 'yes', ' false ', '']) {
      expect(loadIdentityReceiverApiConfig({ IDENTITY_RECEIVER_API_ENABLED: raw }).enabled).toBe(
        false,
      );
    }
  });

  it('requires every explicit identity receiver value when enabled', () => {
    const base: Record<string, string> = {
      IDENTITY_RECEIVER_API_ENABLED: 'true',
      IDENTITY_RECEIVER_AUDIENCE: audience,
      IDENTITY_RECEIVER_EXPECTED_SENDER: expectedSender,
      IDENTITY_RECEIVER_EXPECTED_SUBJECT: expectedSubject,
      IDENTITY_RECEIVER_ADAPTER_ID: adapterId,
      IDENTITY_RECEIVER_ORGANIZATION_ID: organizationId,
      IDENTITY_RECEIVER_ISSUER: issuer,
      IDENTITY_RECEIVER_COMPATIBLE_CORE: '^1.0.0',
      IDENTITY_RECEIVER_DIRECTORY_DOMAINS: 'example.test',
    };
    for (const key of Object.keys(base)) {
      if (key === 'IDENTITY_RECEIVER_API_ENABLED') continue;
      expect(() => loadIdentityReceiverApiConfig({ ...base, [key]: '  ' })).toThrow(
        IdentityReceiverApiConfigurationError,
      );
    }
    expect(() =>
      loadIdentityReceiverApiConfig({
        ...base,
        IDENTITY_RECEIVER_DIRECTORY_DOMAINS: 'a.test,,b.test',
      }),
    ).toThrow(IdentityReceiverApiConfigurationError);
  });

  it('loads a normalized enabled configuration with the pinned binding', () => {
    const config = loadIdentityReceiverApiConfig({
      IDENTITY_RECEIVER_API_ENABLED: 'true',
      IDENTITY_RECEIVER_AUDIENCE: ` ${audience} `,
      IDENTITY_RECEIVER_EXPECTED_SENDER: ' Identity-Route-Sender@Example.Test ',
      IDENTITY_RECEIVER_EXPECTED_SUBJECT: ` ${expectedSubject} `,
      IDENTITY_RECEIVER_ADAPTER_ID: ` ${adapterId} `,
      IDENTITY_RECEIVER_ORGANIZATION_ID: organizationId,
      IDENTITY_RECEIVER_ISSUER: issuer,
      IDENTITY_RECEIVER_COMPATIBLE_CORE: '^1.0.0',
      IDENTITY_RECEIVER_DIRECTORY_DOMAINS: ' Example.Test , Other.Test ',
    });
    expect(config).toEqual({
      enabled: true,
      audience,
      expectedSender,
      expectedSubject,
      binding: {
        apiVersion,
        adapterId,
        organizationId,
        issuer,
        audience,
        compatibleCore: '^1.0.0',
        status: 'active',
      },
      directoryDomains: { mode: 'list', domains: ['example.test', 'other.test'] },
    });
    expect(
      loadIdentityReceiverApiConfig({
        IDENTITY_RECEIVER_API_ENABLED: 'true',
        IDENTITY_RECEIVER_AUDIENCE: audience,
        IDENTITY_RECEIVER_EXPECTED_SENDER: expectedSender,
        IDENTITY_RECEIVER_EXPECTED_SUBJECT: expectedSubject,
        IDENTITY_RECEIVER_ADAPTER_ID: adapterId,
        IDENTITY_RECEIVER_ORGANIZATION_ID: organizationId,
        IDENTITY_RECEIVER_ISSUER: issuer,
        IDENTITY_RECEIVER_COMPATIBLE_CORE: '^1.0.0',
        IDENTITY_RECEIVER_DIRECTORY_DOMAINS: 'NONE',
      }),
    ).toMatchObject({ enabled: true, directoryDomains: { mode: 'none' } });
  });
});

describe('identity receiver route mounting and default-off behavior', () => {
  it('stays unmounted from the non-ALL route table and returns 404 IDENTITY_RECEIVER_DISABLED', async () => {
    const app = createCoreApiApp({ prisma: emptyPrisma, controlPlane });
    expect(
      app.routes
        .filter((route) => route.method !== 'ALL')
        .map((route) => `${route.method} ${route.path}`)
        .sort(),
    ).toEqual(['GET /health', 'GET /health/ready']);
    expect(
      app.routes.some(
        (route) => route.method === 'ALL' && route.path === IDENTITY_RECEIVER_COMMANDS_PATH,
      ),
    ).toBe(true);

    const response = await postCommand(app, commandBody());
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_DISABLED');

    const withAuth = await postCommand(app, commandBody(), { token: 'valid-token' });
    expect(withAuth.status).toBe(404);
    expect(await errorCode(withAuth)).toBe('IDENTITY_RECEIVER_DISABLED');

    const get = await app.request(IDENTITY_RECEIVER_COMMANDS_PATH, {
      headers: { authorization: 'Bearer valid-token' },
    });
    expect(get.status).toBe(404);
    expect(await errorCode(get)).toBe('IDENTITY_RECEIVER_DISABLED');
  });

  it('stays closed when explicitly disabled', async () => {
    const app = appWith({ config: { enabled: false } });
    expect(
      app.routes
        .filter((route) => route.method !== 'ALL')
        .map((route) => `${route.method} ${route.path}`)
        .sort(),
    ).toEqual(['GET /health', 'GET /health/ready']);
    const response = await postCommand(app, commandBody());
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_DISABLED');
  });

  it('mounts the single POST route at /internal/identity/v1/commands when enabled', () => {
    const app = appWith();
    const routes = app.routes
      .filter((route) => route.method !== 'ALL')
      .map((route) => `${route.method} ${route.path}`)
      .sort();
    expect(routes).toEqual([
      'GET /health',
      'GET /health/ready',
      `POST ${IDENTITY_RECEIVER_COMMANDS_PATH}`,
    ]);
    expect(IDENTITY_RECEIVER_BASE_PATH).toBe('/internal/identity/v1');
    expect(IDENTITY_RECEIVER_COMMANDS_PATH).toBe('/internal/identity/v1/commands');
  });

  it('reads explicit environment configuration for the compiled entrypoint', () => {
    process.env.IDENTITY_RECEIVER_API_ENABLED = 'true';
    process.env.IDENTITY_RECEIVER_AUDIENCE = audience;
    process.env.IDENTITY_RECEIVER_EXPECTED_SENDER = expectedSender;
    process.env.IDENTITY_RECEIVER_EXPECTED_SUBJECT = expectedSubject;
    process.env.IDENTITY_RECEIVER_ADAPTER_ID = adapterId;
    process.env.IDENTITY_RECEIVER_ORGANIZATION_ID = organizationId;
    process.env.IDENTITY_RECEIVER_ISSUER = issuer;
    process.env.IDENTITY_RECEIVER_COMPATIBLE_CORE = '^1.0.0';
    process.env.IDENTITY_RECEIVER_DIRECTORY_DOMAINS = 'example.test';
    const app = createCoreApiApp({ prisma: emptyPrisma, controlPlane });
    expect(
      app.routes.some(
        (route) => route.method === 'POST' && route.path === IDENTITY_RECEIVER_COMMANDS_PATH,
      ),
    ).toBe(true);
  });

  it('refuses invalid in-process configuration before the route is created', () => {
    expect(() =>
      createIdentityReceiverRoutes({
        config: { ...enabledConfig, audience: '  ' },
        prisma: emptyPrisma,
      }),
    ).toThrow(IdentityReceiverApiConfigurationError);
    expect(() =>
      createIdentityReceiverRoutes({
        config: { ...enabledConfig, expectedSubject: ' padded ' },
        prisma: emptyPrisma,
      }),
    ).toThrow(IdentityReceiverApiConfigurationError);
    expect(() =>
      createIdentityReceiverRoutes({
        config: { ...enabledConfig, binding: { ...enabledConfig.binding, audience: 'https://x' } },
        prisma: emptyPrisma,
      }),
    ).toThrow(IdentityReceiverApiConfigurationError);
    expect(() =>
      createIdentityReceiverRoutes({
        config: {
          ...enabledConfig,
          binding: { ...enabledConfig.binding, apiVersion: 'identity.headways.dev/v2' as never },
        },
        prisma: emptyPrisma,
      }),
    ).toThrow(IdentityReceiverApiConfigurationError);
    expect(() =>
      createIdentityReceiverRoutes({
        config: { ...enabledConfig, directoryDomains: { mode: 'list', domains: [] } },
        prisma: emptyPrisma,
      }),
    ).toThrow(IdentityReceiverApiConfigurationError);
    expect(() =>
      createIdentityReceiverRoutes({
        config: {
          ...enabledConfig,
          binding: { ...enabledConfig.binding, organizationId: '  ' },
        },
        prisma: emptyPrisma,
      }),
    ).toThrow(IdentityReceiverApiConfigurationError);
  });

  it('honors the injected workload identity verifier when no identity-specific verifier is supplied', async () => {
    const app = createCoreApiApp({
      prisma: emptyPrisma,
      controlPlane,
      identityReceiver: enabledConfig,
      verifyWorkloadIdentity: verifyToken,
    });
    // The injected verifier authenticates the request, so the receiver reaches
    // envelope validation and returns a rejected receipt without a transaction.
    // The default Google verifier would reject the synthetic token with 401.
    const expired = await postCommand(
      app,
      commandBody({ issuedAt: '2020-01-01T00:00:00.000Z', expiresAt: '2020-01-01T00:05:00.000Z' }),
      { token: 'valid-token' },
    );
    expect(expired.status).toBe(200);
  });
});

describe('identity receiver authentication', () => {
  it('rejects a missing, malformed, unknown, or wrong-audience token with 401 before reading the body', async () => {
    const app = appWith();
    for (const token of [null, undefined]) {
      const response = await postCommand(app, commandBody(), { token: token ?? null });
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_UNAUTHORIZED');
    }
    for (const authorization of ['Basic synthetic', 'Bearer', 'Bearer   ', 'Token valid-token']) {
      const response = await app.request(IDENTITY_RECEIVER_COMMANDS_PATH, {
        method: 'POST',
        headers: { authorization, 'content-type': 'application/json' },
        body: JSON.stringify(commandBody()),
      });
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_UNAUTHORIZED');
    }
    for (const token of ['unknown-token', 'wrong-audience-token']) {
      const response = await postCommand(app, commandBody(), { token });
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_UNAUTHORIZED');
    }
    const throwing = appWith({
      verifier: async () => {
        throw new Error('verifier unavailable');
      },
    });
    const thrown = await postCommand(throwing, commandBody());
    expect(thrown.status).toBe(401);
    expect(await errorCode(thrown)).toBe('IDENTITY_RECEIVER_UNAUTHORIZED');
    // Auth runs before body parsing: a malformed body still surfaces 401.
    const malformed = await postCommand(app, commandBody(), {
      token: 'unknown-token',
      rawBody: '{',
    });
    expect(malformed.status).toBe(401);
  });

  it('rejects a valid token from a wrong subject or wrong/unverified sender with 403', async () => {
    const app = appWith();
    for (const token of [
      'wrong-subject-token',
      'wrong-email-token',
      'unverified-email-token',
      'missing-email-token',
    ]) {
      const response = await postCommand(app, commandBody(), { token });
      expect(response.status).toBe(403);
      expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_FORBIDDEN');
    }
    // Sender matching also runs before body parsing.
    const malformed = await postCommand(app, commandBody(), {
      token: 'wrong-subject-token',
      rawBody: '{',
    });
    expect(malformed.status).toBe(403);
  });
});

describe('identity receiver request validation and envelope behavior', () => {
  it('rejects a non-JSON content type or non-JSON body with 400', async () => {
    const app = appWith();
    for (const contentType of [null, 'text/plain', 'application/x-www-form-urlencoded']) {
      const response = await postCommand(app, commandBody(), { contentType });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_INVALID_REQUEST');
    }
    for (const rawBody of ['', 'not-json', '{', '{"kind":']) {
      const response = await postCommand(app, commandBody(), { rawBody });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_INVALID_REQUEST');
    }
  });

  it('rejects a malformed envelope through the accepted receiver without opening a transaction', async () => {
    let transactions = 0;
    const prisma = {
      $transaction: async () => {
        transactions += 1;
        throw new Error('transaction must not be opened');
      },
    } as unknown as PrismaClient;
    const app = appWith({ prisma });
    for (const body of [
      {},
      [],
      { kind: 'IdentityAssertionV1' },
      commandBody({ kind: 'UnknownKind' }),
      commandBody({ extra: 'not-allowed' }),
      commandBody({
        operation: { operation: 'membership.upsert', subject: 's', email: 'bad', role: 'super' },
      }),
    ]) {
      const response = await postCommand(app, body);
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_INVALID_REQUEST');
    }
    expect(transactions).toBe(0);
  });

  it('returns schema-valid rejected receipts for envelope mismatches without opening a transaction', async () => {
    let transactions = 0;
    const prisma = {
      $transaction: async () => {
        transactions += 1;
        throw new Error('transaction must not be opened');
      },
    } as unknown as PrismaClient;
    const app = appWith({ prisma });
    const expired = await postCommand(
      app,
      commandBody({
        issuedAt: '2020-01-01T00:00:00.000Z',
        expiresAt: '2020-01-01T00:05:00.000Z',
      }),
    );
    expect(expired.status).toBe(200);
    expect(await expired.json()).toEqual({
      ...appliedReceipt,
      outcome: 'rejected',
      code: 'identity.expired',
    });

    const wrongOrganization = await postCommand(
      app,
      commandBody({ organizationId: 'org-other-tenant' }),
    );
    expect(wrongOrganization.status).toBe(200);
    expect(await wrongOrganization.json()).toEqual({
      ...appliedReceipt,
      outcome: 'rejected',
      code: 'identity.organization_mismatch',
    });

    const unsupported = await postCommand(
      app,
      commandBody({ apiVersion: 'identity.headways.dev/v2' }),
    );
    expect(unsupported.status).toBe(200);
    expect(await unsupported.json()).toEqual({
      ...appliedReceipt,
      outcome: 'rejected',
      code: 'identity.api_unsupported',
    });
    expect(transactions).toBe(0);
  });

  it('maps transaction failures to 503 IDENTITY_RECEIVER_UNAVAILABLE', async () => {
    const prisma = {
      $transaction: async () => {
        throw new Error('database unavailable');
      },
    } as unknown as PrismaClient;
    const app = appWith({ prisma });
    const response = await postCommand(app, commandBody());
    expect(response.status).toBe(503);
    expect(await errorCode(response)).toBe('IDENTITY_RECEIVER_UNAVAILABLE');
  });

  it('returns the accepted receiver receipt verbatim on success and replay', async () => {
    const app = appWith();
    receiveState.override = async () => ({ ok: true, receipt: appliedReceipt });
    const applied = await postCommand(app, commandBody());
    expect(applied.status).toBe(200);
    expect(await applied.json()).toEqual(appliedReceipt);

    receiveState.override = async () => ({
      ok: true,
      receipt: { ...appliedReceipt, replayed: true },
    });
    const replayed = await postCommand(app, commandBody());
    expect(replayed.status).toBe(200);
    expect(await replayed.json()).toEqual({ ...appliedReceipt, replayed: true });
  });

  it('maps receiver failure reasons to fail-closed HTTP responses', async () => {
    const app = appWith();
    const expected: Array<[string, number, string]> = [
      ['malformed_request', 400, 'IDENTITY_RECEIVER_INVALID_REQUEST'],
      ['transaction_unavailable', 503, 'IDENTITY_RECEIVER_UNAVAILABLE'],
      ['invalid_clock', 503, 'IDENTITY_RECEIVER_UNAVAILABLE'],
      ['invalid_binding', 500, 'IDENTITY_RECEIVER_MISCONFIGURED'],
      ['transport_unavailable', 401, 'IDENTITY_RECEIVER_UNAUTHORIZED'],
    ];
    for (const [reason, status, code] of expected) {
      receiveState.override = async () => ({ ok: false, reason });
      const response = await postCommand(app, commandBody());
      expect(response.status).toBe(status);
      expect(await errorCode(response)).toBe(code);
    }
  });
});

describe('identity receiver source and bundle hygiene', () => {
  it('uses the accepted receiver, Prisma transaction port, and Google verifier', () => {
    const routes = readFileSync(new URL('../src/identity/routes.ts', import.meta.url), 'utf8');
    expect(routes).toContain('receiveIdentityAdapterRequestV1');
    expect(routes).toContain('createIdentityAdapterPrismaTransactionPort');
    expect(routes).toContain('validateIdentityAdapterTrustedBindings');
    expect(routes).toContain('verifyGoogleControlPlaneIdToken');
    expect(routes).toContain('IDENTITY_RECEIVER_DISABLED');
    expect(routes).toContain("import('@headways/auth' as string)");
    expect(routes).not.toContain('fetch(');
    const config = readFileSync(new URL('../src/identity/config.ts', import.meta.url), 'utf8');
    expect(config).toContain('IDENTITY_RECEIVER_API_ENABLED');
    expect(config).toContain('IDENTITY_RECEIVER_EXPECTED_SENDER');
    expect(config).toContain('IDENTITY_RECEIVER_EXPECTED_SUBJECT');
    const tsup = readFileSync(new URL('../tsup.config.ts', import.meta.url), 'utf8');
    expect(tsup).toContain('filter: /^@headways\\/db\\/schema$/');
    expect(tsup).toContain("path: '@headways/db/schema'");
    expect(tsup).toContain('external: true');
    expect(tsup).toContain('/apps/api/src/identity/');
  });
});
