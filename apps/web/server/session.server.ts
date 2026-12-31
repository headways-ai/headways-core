import { redirect } from 'react-router';
import { auth, prisma } from './auth.server.js';

export interface LiveWebSession {
  user: {
    id: string;
    email: string;
    name: string | null;
  };
  activeOrganization: {
    id: string;
    name: string;
    slug: string;
    role: string;
  } | null;
}

const ADMIN_ROLES = new Set(['owner', 'admin']);

export function sanitizeReturnTo(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  if (/[\r\n\0]/.test(trimmed)) return fallback;
  return trimmed;
}

export async function getLiveWebSession(request: Request): Promise<LiveWebSession | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  const userId = session?.user?.id;
  if (!userId) return null;

  const liveUser = await prisma.user.findFirst({
    where: {
      id: userId,
      deletedAt: null,
      isServiceAccount: false,
    },
    select: {
      id: true,
      email: true,
      name: true,
    },
  });
  if (!liveUser) return null;

  const sessionObj = session?.session as { activeOrganizationId?: string | null } | undefined;
  const activeOrgId = sessionObj?.activeOrganizationId?.trim() || null;

  if (!activeOrgId) {
    return {
      user: liveUser,
      activeOrganization: null,
    };
  }

  const membership = await prisma.orgMember.findFirst({
    where: {
      organizationId: activeOrgId,
      userId: liveUser.id,
      deletedAt: null,
      organization: {
        deletedAt: null,
      },
    },
    select: {
      role: true,
      organization: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });

  return {
    user: liveUser,
    activeOrganization: membership
      ? {
          id: membership.organization.id,
          name: membership.organization.name,
          slug: membership.organization.slug,
          role: membership.role,
        }
      : null,
  };
}

export async function requireAuthenticatedSession(request: Request): Promise<LiveWebSession> {
  const session = await getLiveWebSession(request);
  if (!session) {
    const url = new URL(request.url);
    const returnTo = sanitizeReturnTo(`${url.pathname}${url.search}`, '/');
    const loginPath = returnTo === '/' ? '/login' : `/login?returnTo=${encodeURIComponent(returnTo)}`;
    throw redirect(loginPath);
  }
  return session;
}

export async function requireOrgAdminSession(
  request: Request,
): Promise<LiveWebSession & { activeOrganization: NonNullable<LiveWebSession['activeOrganization']> }> {
  const session = await requireAuthenticatedSession(request);
  if (!session.activeOrganization) {
    throw new Response('Active organization required', { status: 403 });
  }
  if (!ADMIN_ROLES.has(session.activeOrganization.role)) {
    throw new Response('Organization admin role required', { status: 403 });
  }
  return {
    user: session.user,
    activeOrganization: session.activeOrganization,
  };
}
