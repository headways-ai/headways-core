/**
 * Tenant-scoped OTel export configuration admin routes for Core.
 *
 * Mounted at `/v1/workspace/otel`. Every route requires a stock Web session
 * for a non-deleted user who holds a non-deleted owner/admin membership in the
 * session's active organization, and optionally checks the out-of-process
 * Option B capability gate (`capability: 'otel.admin'`).
 *
 * Auth headers are encrypted at rest in `@headways/db` and never returned in
 * plaintext or ciphertext — responses include only `hasHeaders` and sorted
 * `headerKeys`.
 */
import {
  deleteOtelExportConfig,
  getOtelExportConfig,
  upsertOtelExportConfig,
  WebhookCredentialConfigurationError,
  type PrismaClient,
} from '@headways/db';
import { assertSafeUrl } from '@headways/url-guard';
import { Hono, type Context } from 'hono';
import {
  createCapabilityGate,
  createCapabilityGateMiddleware,
  type CapabilityGateConfig,
} from '../capability-gate.js';
import {
  createOrgAdminGuard,
  ORG_ADMIN_ACTOR_KEY,
  type OrgAdminActor,
  type OrgAdminGuard,
} from '../middleware/org-admin.js';

export const OTEL_ADMIN_BASE_PATH = '/v1/workspace/otel' as const;
export const OTEL_ADMIN_CAPABILITY = 'otel.admin' as const;
export const OTEL_MAX_HEADERS = 20;
export const OTEL_MAX_HEADER_VALUE_LENGTH = 4096;

const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

type ErrorStatus = 400 | 403 | 404 | 500 | 503;

export type OtelAdminRoutesConfig = {
  baseURL?: string;
  secret?: string;
  orgAdmin?: OrgAdminGuard;
  capabilityGate?: CapabilityGateConfig;
};

export type OtelAdminRoutesOptions = {
  prisma: PrismaClient;
  config?: OtelAdminRoutesConfig;
};

type ParsedPutPayload = {
  endpointUrl: string;
  headers?: Record<string, string> | null;
  enabled?: boolean;
  sampleRate?: number;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

function errorJson(c: Context, status: ErrorStatus, code: string, message: string) {
  return c.json({ error: { code, message } }, status);
}

function actorOf(c: Context): OrgAdminActor {
  return c.get(ORG_ADMIN_ACTOR_KEY) as OrgAdminActor;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function readJsonBody(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await c.req.json();
    return asRecord(parsed);
  } catch {
    return null;
  }
}

function parseHeaders(value: unknown): Parsed<Record<string, string> | null> {
  if (value === null) return { ok: true, value: null };
  const record = asRecord(value);
  if (!record) return { ok: false, message: 'headers must be an object or null' };
  const entries = Object.entries(record);
  if (entries.length > OTEL_MAX_HEADERS) {
    return { ok: false, message: `headers must contain at most ${OTEL_MAX_HEADERS} entries` };
  }
  const headers: Record<string, string> = {};
  for (const [key, rawValue] of entries) {
    const name = key.trim();
    if (!name || !HEADER_NAME_PATTERN.test(name)) {
      return { ok: false, message: 'invalid header name' };
    }
    if (typeof rawValue !== 'string' || rawValue.length > OTEL_MAX_HEADER_VALUE_LENGTH) {
      return { ok: false, message: 'invalid header value' };
    }
    headers[name] = rawValue;
  }
  return { ok: true, value: headers };
}

function parsePutPayload(body: Record<string, unknown>): Parsed<ParsedPutPayload> {
  if (typeof body.endpointUrl !== 'string' || body.endpointUrl.trim().length === 0) {
    return { ok: false, message: 'endpointUrl is required' };
  }
  const result: ParsedPutPayload = {
    endpointUrl: body.endpointUrl.trim(),
  };

  if (Object.hasOwn(body, 'headers')) {
    const parsedHeaders = parseHeaders(body.headers);
    if (!parsedHeaders.ok) return parsedHeaders;
    result.headers = parsedHeaders.value;
  }

  if (Object.hasOwn(body, 'enabled')) {
    if (typeof body.enabled !== 'boolean') {
      return { ok: false, message: 'enabled must be a boolean' };
    }
    result.enabled = body.enabled;
  }

  if (Object.hasOwn(body, 'sampleRate')) {
    if (
      typeof body.sampleRate !== 'number' ||
      !Number.isFinite(body.sampleRate) ||
      body.sampleRate < 0 ||
      body.sampleRate > 1
    ) {
      return { ok: false, message: 'sampleRate must be a number between 0 and 1' };
    }
    result.sampleRate = body.sampleRate;
  }

  return { ok: true, value: result };
}

/** SSRF-validated strict public HTTPS; no localhost/HTTP exception on OTel export paths. */
async function isSafeOtelEndpointUrl(url: string): Promise<boolean> {
  try {
    await assertSafeUrl(url, { schemeLabel: 'OTel export endpoint' });
    return true;
  } catch {
    return false;
  }
}

function prismaErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function createOtelAdminRoutes(options: OtelAdminRoutesOptions): Hono {
  const routes = new Hono();
  const config = options.config;
  const orgAdmin =
    config?.orgAdmin ??
    (() => {
      if (!config?.baseURL || !config.secret) {
        throw new Error('createOtelAdminRoutes requires config.orgAdmin or config.baseURL and config.secret');
      }
      return createOrgAdminGuard({
        prisma: options.prisma,
        baseURL: config.baseURL,
        secret: config.secret,
      });
    })();
  const gate = createCapabilityGate(config?.capabilityGate);

  routes.use('*', orgAdmin);
  routes.use(
    '*',
    createCapabilityGateMiddleware({
      gate,
      capability: OTEL_ADMIN_CAPABILITY,
      resolveOrgId: (c) => {
        const actor = c.get(ORG_ADMIN_ACTOR_KEY) as OrgAdminActor | undefined;
        return actor?.orgId;
      },
    }),
  );

  routes.onError((error, c) => {
    if (error instanceof WebhookCredentialConfigurationError) {
      return errorJson(c, 503, 'OTEL_CREDENTIAL_UNAVAILABLE', 'credential encryption unavailable');
    }
    const code = prismaErrorCode(error);
    if (code === 'P2025' || code === 'P2003') {
      return errorJson(c, 404, 'NOT_FOUND', 'otel export config not found');
    }
    if (code === 'P2024' || (code !== undefined && code.startsWith('P1'))) {
      return errorJson(c, 503, 'OTEL_ADMIN_UNAVAILABLE', 'otel admin storage unavailable');
    }
    return errorJson(c, 500, 'INTERNAL_ERROR', 'otel admin request failed');
  });

  routes.get('/', async (c) => {
    const { orgId } = actorOf(c);
    const configRow = await getOtelExportConfig(options.prisma, orgId);
    return c.json({ config: configRow });
  });

  routes.put('/', async (c) => {
    const { orgId } = actorOf(c);
    const body = await readJsonBody(c);
    if (!body) {
      return errorJson(c, 400, 'VALIDATION_FAILED', 'invalid otel export config payload');
    }
    const parsed = parsePutPayload(body);
    if (!parsed.ok) {
      return errorJson(c, 400, 'VALIDATION_FAILED', parsed.message);
    }
    if (!(await isSafeOtelEndpointUrl(parsed.value.endpointUrl))) {
      return errorJson(
        c,
        400,
        'VALIDATION_FAILED',
        'OTel export endpoint URL must be public HTTPS',
      );
    }
    const saved = await upsertOtelExportConfig(options.prisma, orgId, parsed.value);
    return c.json({ config: saved });
  });

  routes.delete('/', async (c) => {
    const { orgId } = actorOf(c);
    const deleted = await deleteOtelExportConfig(options.prisma, orgId);
    if (!deleted) {
      return errorJson(c, 404, 'NOT_FOUND', 'otel export config not found');
    }
    return c.body(null, 204);
  });

  return routes;
}
