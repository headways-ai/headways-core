/**
 * Local organization-admin middleware for Core workspace admin routes.
 *
 * Authentication comes only from the stock Web session cookie, resolved through
 * the accepted `createLocalAuth` composition and `auth.api.getSession` exactly
 * like the bootstrap claim route. The session must carry an active
 * organization, the live user must not be soft-deleted or a service account,
 * and the user must hold a non-deleted owner or admin membership in that
 * organization. Machine credentials supplied through request headers never
 * authenticate here.
 */
import { createLocalAuth } from '@headways/auth/local-auth';
import type { PrismaClient } from '@headways/db';
import type { MiddlewareHandler } from 'hono';

export const ORG_ADMIN_ACTOR_KEY = 'orgAdminActor' as const;

export type OrgAdminActor = {
  userId: string;
  orgId: string;
  role: 'owner' | 'admin';
};

export type OrgAdminEnv = {
  Variables: {
    [ORG_ADMIN_ACTOR_KEY]: OrgAdminActor;
  };
};

export type OrgAdminGuardOptions = {
  prisma: PrismaClient;
  baseURL: string;
  secret: string;
};

export type OrgAdminGuard = MiddlewareHandler;

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function createOrgAdminGuard(options: OrgAdminGuardOptions): OrgAdminGuard {
  const auth = createLocalAuth({
    prisma: options.prisma,
    appName: 'Headways',
    baseURL: options.baseURL,
    secret: options.secret,
    emailPasswordLoginEnabled: false,
  });

  return async (c, next) => {
    let userId: string;
    let activeOrganizationId: string | null;
    try {
      const result = await auth.api.getSession({ headers: c.req.raw.headers });
      const user = result?.user as { id?: unknown } | undefined;
      const session = result?.session as { activeOrganizationId?: unknown } | undefined;
      if (!result?.session || !user || typeof user.id !== 'string' || user.id.length === 0) {
        return c.json(errorBody('AUTHENTICATION_REQUIRED', 'authentication required'), 401);
      }
      userId = user.id;
      activeOrganizationId =
        typeof session?.activeOrganizationId === 'string'
          ? session.activeOrganizationId.trim()
          : null;
    } catch {
      return c.json(errorBody('AUTHENTICATION_REQUIRED', 'authentication required'), 401);
    }

    const liveUser = await options.prisma.user
      .findUnique({
        where: { id: userId },
        select: { deletedAt: true, isServiceAccount: true },
      })
      .catch(() => null);
    if (!liveUser || liveUser.deletedAt || liveUser.isServiceAccount) {
      return c.json(errorBody('AUTHENTICATION_REQUIRED', 'authentication required'), 401);
    }

    if (!activeOrganizationId) {
      return c.json(
        errorBody('ACTIVE_ORGANIZATION_REQUIRED', 'an active organization is required'),
        403,
      );
    }

    const organization = await options.prisma.organization
      .findFirst({
        where: { id: activeOrganizationId, deletedAt: null },
        select: { id: true },
      })
      .catch(() => null);
    if (!organization) {
      return c.json(
        errorBody('ACTIVE_ORGANIZATION_REQUIRED', 'an active organization is required'),
        403,
      );
    }

    const membership = await options.prisma.orgMember
      .findFirst({
        where: {
          organizationId: activeOrganizationId,
          userId,
          deletedAt: null,
        },
        select: { role: true },
      })
      .catch(() => null);
    if (!membership || (membership.role !== 'owner' && membership.role !== 'admin')) {
      return c.json(errorBody('ORG_ADMIN_REQUIRED', 'organization admin role required'), 403);
    }

    c.set(ORG_ADMIN_ACTOR_KEY, {
      userId,
      orgId: activeOrganizationId,
      role: membership.role,
    });
    await next();
  };
}
