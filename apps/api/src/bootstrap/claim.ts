import { createLocalAuth } from '@headways/auth/local-auth';
import { claimBootstrapOwner, type PrismaClient } from '@headways/db';
import type { ClaimBootstrapOwnerErrorCode } from '@headways/db';
import { Hono, type Context } from 'hono';
import { assertBootstrapClaimApiConfig, type BootstrapClaimApiConfig } from './config.js';

const UUID_PATTERN =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

const failureStatus: Record<ClaimBootstrapOwnerErrorCode, 400 | 401 | 403 | 404 | 409 | 410> = {
  AUTHENTICATION_REQUIRED: 401,
  INVALID_CLAIM_REQUEST: 400,
  CLAIM_NOT_FOUND: 404,
  INVALID_CLAIM_STATE: 400,
  INVALID_TOKEN: 403,
  EXPIRED: 410,
  REVOKED: 410,
  CLAIMED_BY_OTHER_USER: 409,
  CLAIM_ORGANIZATION_MISSING: 409,
  CLAIM_ORGANIZATION_NOT_FOUND: 404,
  NOT_AUTHORIZED_OWNER: 403,
  ORGANIZATION_LIMIT_REACHED: 409,
};

function parseClaimRequest(value: unknown): { claimId: string; token: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== 2) return null;
  if (!Object.hasOwn(record, 'claimId') || !Object.hasOwn(record, 'token')) return null;
  const claimId = record.claimId;
  const token = record.token;
  if (typeof claimId !== 'string' || !UUID_PATTERN.test(claimId)) return null;
  if (typeof token !== 'string' || token.length < 1) return null;
  return { claimId, token };
}

function originOf(value: string): string | null {
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

function allowsBrowserRequest(c: Context, expectedOrigin: string): boolean {
  const origin = c.req.header('origin');
  if (origin !== undefined) return originOf(origin) === expectedOrigin;
  const site = c.req.header('sec-fetch-site');
  return site === undefined || site === 'same-origin' || site === 'none';
}

function createSessionUserIdResolver(
  prisma: PrismaClient,
  config: Extract<BootstrapClaimApiConfig, { enabled: true }>,
) {
  const auth = createLocalAuth({
    prisma,
    appName: 'Headways',
    baseURL: config.baseURL,
    secret: config.secret,
    emailPasswordLoginEnabled: false,
  });
  return async (headers: Headers): Promise<string | null> => {
    try {
      const result = await auth.api.getSession({ headers });
      const user = result?.user as { id: string } | undefined;
      if (!result?.session || !user) return null;
      const live = await prisma.user.findUnique({
        where: { id: user.id },
        select: { deletedAt: true, isServiceAccount: true },
      });
      if (!live || live.deletedAt || live.isServiceAccount) return null;
      return user.id;
    } catch {
      return null;
    }
  };
}

export function createBootstrapClaimRoutes(options: {
  prisma: PrismaClient;
  config: Extract<BootstrapClaimApiConfig, { enabled: true }>;
}): Hono {
  assertBootstrapClaimApiConfig(options.config, process.env);
  const routes = new Hono();
  const expectedOrigin = originOf(options.config.baseURL);
  if (!expectedOrigin) throw new Error('bootstrap claim requires a valid configured origin');
  const resolveUserId = createSessionUserIdResolver(options.prisma, options.config);

  routes.post('/claim', async (c) => {
    if (!allowsBrowserRequest(c, expectedOrigin)) {
      return c.text('Cross-origin request blocked.', 403);
    }
    const userId = await resolveUserId(c.req.raw.headers);
    if (!userId) return c.json({ error: { code: 'AUTHENTICATION_REQUIRED' } }, 401);
    const parsed = parseClaimRequest(await c.req.json().catch(() => null));
    if (!parsed) return c.json({ error: { code: 'INVALID_CLAIM_REQUEST' } }, 400);

    const outcome = await claimBootstrapOwner(options.prisma, {
      claimId: parsed.claimId,
      token: parsed.token,
      userId,
    });
    if (!outcome.ok) {
      return c.json({ error: { code: outcome.code } }, failureStatus[outcome.code]);
    }
    return c.json({
      ok: true,
      claimId: outcome.claimId,
      organizationId: outcome.organizationId,
      status: 'claimed',
      alreadyClaimed: outcome.alreadyClaimed,
    });
  });

  return routes;
}
