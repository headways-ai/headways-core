import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { magicLink } from 'better-auth/plugins/magic-link';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { passkey } from '@better-auth/passkey';
import type { PrismaClient } from '@headways/db';

export type LocalAuthEnv = {
  EMAIL_LOGIN_ENABLED?: string;
  NODE_ENV?: string;
};

/** Mirrors the pinned apps/web/server/auth.server.ts operator password gate. */
export function resolveLocalEmailPasswordLoginEnabled(env: LocalAuthEnv): boolean {
  const emailLoginEnabled = env.EMAIL_LOGIN_ENABLED === 'true';
  const allowDevPasswordFallback = env.NODE_ENV !== 'production';
  return emailLoginEnabled || allowDevPasswordFallback;
}

export type LocalSignupEligibility = { eligible: boolean; orgId?: string };

/** The pinned invite gate, minus the enterprise verified-domain branch Core's schema omits. */
export async function isEligibleForLocalSignup(
  prisma: PrismaClient,
  email: string,
): Promise<LocalSignupEligibility> {
  const normalized = email.toLowerCase();
  const invitation = await prisma.invitation.findFirst({
    where: { email: normalized, status: 'pending', expiresAt: { gt: new Date() } },
    select: { organizationId: true },
  });
  if (invitation) return { eligible: true, orgId: invitation.organizationId };
  return { eligible: false };
}

export type LocalMagicLinkSendDecision =
  | { deliver: true; orgId?: string }
  | { deliver: false; reason: 'service_account' | 'uninvited' };

/**
 * Mirrors the pinned queueMagicLinkEmail suppression. Core has no hosted public
 * registration switch, so new uninvited addresses are always suppressed.
 */
export async function resolveLocalMagicLinkSend(
  prisma: PrismaClient,
  email: string,
): Promise<LocalMagicLinkSendDecision> {
  const normalized = email.toLowerCase();
  const existing = await prisma.user.findFirst({
    where: { email: normalized },
    select: { id: true, isServiceAccount: true },
  });
  if (existing?.isServiceAccount) return { deliver: false, reason: 'service_account' };
  const { eligible, orgId } = await isEligibleForLocalSignup(prisma, normalized);
  if (!existing && !eligible) return { deliver: false, reason: 'uninvited' };
  return orgId ? { deliver: true, orgId } : { deliver: true };
}

export type CreateLocalAuthOptions = {
  prisma: PrismaClient;
  baseURL: string;
  secret: string;
  cookiePrefix?: string;
  trustedOrigins?: string[];
  appName?: string;
  disablePublicSignUp?: boolean;
  emailPasswordLoginEnabled: boolean;
  sendMagicLink?: (data: {
    email: string;
    url: string;
    token: string;
    metadata?: Record<string, unknown>;
  }) => Promise<void>;
  magicLinkExpiresInSec?: number;
  notifyPasskeyAdded?: (data: { userId: string; passkeyName?: string }) => Promise<void>;
};

export function createLocalAuth(opts: CreateLocalAuthOptions) {
  const baseURL = opts.baseURL.replace(/\/$/, '');
  const appName = opts.appName ?? 'Headways';

  return betterAuth({
    appName,
    baseURL,
    secret: opts.secret,
    advanced: {
      ...(opts.cookiePrefix ? { cookiePrefix: opts.cookiePrefix } : {}),
    },
    trustedOrigins: Array.from(new Set([baseURL, ...(opts.trustedOrigins ?? [])])),
    database: prismaAdapter(opts.prisma, { provider: 'postgresql' }),
    session: {
      additionalFields: {
        activeOrganizationId: { type: 'string', required: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: opts.disablePublicSignUp ?? true,
      requireEmailVerification: false,
      minPasswordLength: 8,
      revokeSessionsOnPasswordReset: true,
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/email' && opts.emailPasswordLoginEnabled !== true) {
          throw new APIError('FORBIDDEN', {
            code: 'EMAIL_LOGIN_DISABLED',
            message: 'Email and password sign-in is disabled.',
          });
        }
        if (ctx.path !== '/change-password') return;
        return { context: { body: { ...(ctx.body ?? {}), revokeOtherSessions: true } } };
      }),
    },
    rateLimit: {
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
      },
    },
    plugins: [
      twoFactor(),
      passkey({
        rpName: appName,
        registration: {
          afterVerification: async ({ ctx, user }) => {
            if (!opts.notifyPasskeyAdded) return;
            const sessionUserId = ctx.context.session?.user?.id;
            const userId = sessionUserId ?? user.id;
            const bodyName = (ctx.body as { name?: unknown } | undefined)?.name;
            const passkeyName =
              typeof bodyName === 'string' ? bodyName.trim() || undefined : undefined;
            try {
              await opts.notifyPasskeyAdded({ userId, passkeyName });
            } catch (err) {
              console.error(
                `[auth] notifyPasskeyAdded failed for user ${userId}:`,
                err instanceof Error ? err.message : String(err),
              );
            }
          },
        },
      }),
      magicLink({
        disableSignUp: false,
        storeToken: 'hashed',
        expiresIn: opts.magicLinkExpiresInSec ?? 900,
        sendMagicLink: async (data) => {
          const decision = await resolveLocalMagicLinkSend(opts.prisma, data.email);
          if (!decision.deliver) return;
          await (opts.sendMagicLink ?? (async () => {}))(data);
        },
      }),
    ],
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const userId = String((session as { userId?: string }).userId ?? '');
            if (!userId) return;
            const user = await opts.prisma.user.findUnique({
              where: { id: userId },
              select: { isServiceAccount: true },
            });
            if (user?.isServiceAccount) {
              throw new APIError('FORBIDDEN', {
                code: 'SERVICE_ACCOUNT_SIGN_IN_FORBIDDEN',
                message: 'Service accounts cannot sign in interactively.',
              });
            }
          },
        },
      },
      user: {
        create: {
          before: async (user, ctx) => {
            const email = String((user as { email?: string }).email ?? '');
            if (!email) return false;
            // An OAuth auto-link must never attach a credential to a service account (D14).
            const existing = await opts.prisma.user.findFirst({
              where: { email },
              select: { isServiceAccount: true },
            });
            if (existing?.isServiceAccount) return false;
            const verified = (user as { emailVerified?: boolean }).emailVerified === true;
            const { eligible } = await isEligibleForLocalSignup(opts.prisma, email);
            const signUpPath = ctx?.path ?? '';
            if (eligible) {
              if (signUpPath === '/sign-up/email') return;
              return verified ? undefined : false;
            }
            return false;
          },
        },
      },
    },
  });
}

export type LocalAuth = ReturnType<typeof createLocalAuth>;
