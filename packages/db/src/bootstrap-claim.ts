import { redeemBootstrapClaim, type BootstrapClaim } from '@headways/deployment-mode';
import type { PrismaClient } from '../generated/prisma/index.js';

export type ClaimBootstrapOwnerErrorCode =
  | 'AUTHENTICATION_REQUIRED'
  | 'INVALID_CLAIM_REQUEST'
  | 'CLAIM_NOT_FOUND'
  | 'INVALID_CLAIM_STATE'
  | 'INVALID_TOKEN'
  | 'EXPIRED'
  | 'REVOKED'
  | 'CLAIMED_BY_OTHER_USER'
  | 'CLAIM_ORGANIZATION_MISSING'
  | 'CLAIM_ORGANIZATION_NOT_FOUND'
  | 'NOT_AUTHORIZED_OWNER'
  | 'ORGANIZATION_LIMIT_REACHED';

export type ClaimBootstrapOwnerResult =
  | {
      ok: true;
      claimId: string;
      organizationId: string;
      status: 'claimed';
      alreadyClaimed: boolean;
    }
  | { ok: false; code: ClaimBootstrapOwnerErrorCode };

type ClaimRow = {
  id: string;
  installationId: string;
  organizationId: string | null;
  tokenHash: Uint8Array;
  expiresAt: Date;
  claimedAt: Date | null;
  claimedByUserId: string | null;
  authorizedBy: string;
  status: string;
};

function asState(row: ClaimRow): BootstrapClaim | null {
  if (!['pending', 'claimed', 'expired', 'revoked'].includes(row.status)) return null;
  return {
    id: row.id,
    installationId: row.installationId,
    organizationId: row.organizationId,
    tokenHash: `sha256:${Buffer.from(row.tokenHash).toString('hex')}`,
    expiresAt: row.expiresAt.toISOString(),
    claimedAt: row.claimedAt?.toISOString() ?? null,
    claimedByUserId: row.claimedByUserId,
    authorizedBy: row.authorizedBy,
    status: row.status as BootstrapClaim['status'],
  };
}

export async function claimBootstrapOwner(
  prisma: PrismaClient,
  input: { claimId: string; token: string; userId: string; now?: Date },
): Promise<ClaimBootstrapOwnerResult> {
  if (!input.userId) return { ok: false, code: 'AUTHENTICATION_REQUIRED' };
  if (!input.claimId || !input.token) return { ok: false, code: 'INVALID_CLAIM_REQUEST' };

  return prisma.$transaction(async (tx): Promise<ClaimBootstrapOwnerResult> => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "bootstrap_claims" WHERE "id" = ${input.claimId} FOR UPDATE
    `;
    if (locked.length === 0) return { ok: false, code: 'CLAIM_NOT_FOUND' };
    const row = await tx.bootstrapClaim.findUnique({ where: { id: input.claimId } });
    if (!row) return { ok: false, code: 'CLAIM_NOT_FOUND' };
    const state = asState(row);
    if (!state) return { ok: false, code: 'INVALID_CLAIM_STATE' };

    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { deletedAt: true },
    });
    if (!user || user.deletedAt) return { ok: false, code: 'AUTHENTICATION_REQUIRED' };

    const outcome = redeemBootstrapClaim({
      claim: state,
      token: input.token,
      installationId: row.installationId,
      userId: input.userId,
      now: input.now,
    });

    if (!outcome.ok) {
      if (outcome.changed) {
        await tx.bootstrapClaim.update({
          where: { id: row.id },
          data: {
            status: outcome.claim.status,
            claimedAt: outcome.claim.claimedAt ? new Date(outcome.claim.claimedAt) : null,
            claimedByUserId: outcome.claim.claimedByUserId,
          },
        });
      }
      return { ok: false, code: outcome.reason.toUpperCase() as ClaimBootstrapOwnerErrorCode };
    }

    if (!outcome.claim.organizationId) {
      return { ok: false, code: 'CLAIM_ORGANIZATION_MISSING' };
    }
    const organization = await tx.organization.findUnique({
      where: { id: outcome.claim.organizationId },
      select: { id: true, ownerId: true, deletedAt: true },
    });
    if (!organization || organization.deletedAt) {
      return { ok: false, code: 'CLAIM_ORGANIZATION_NOT_FOUND' };
    }
    if (organization.ownerId !== input.userId) {
      return { ok: false, code: 'NOT_AUTHORIZED_OWNER' };
    }

    const installation = await tx.installation.findUnique({
      where: { id: row.installationId },
      select: { mode: true },
    });
    if (!installation) return { ok: false, code: 'CLAIM_ORGANIZATION_NOT_FOUND' };
    if (installation.mode !== 'managed_shared') {
      const organizationCount = await tx.organization.count();
      if (organizationCount !== 1) {
        return { ok: false, code: 'ORGANIZATION_LIMIT_REACHED' };
      }
    }

    if (!outcome.alreadyClaimed) {
      if (outcome.changed) {
        await tx.bootstrapClaim.update({
          where: { id: row.id },
          data: {
            status: outcome.claim.status,
            claimedAt: outcome.claim.claimedAt ? new Date(outcome.claim.claimedAt) : null,
            claimedByUserId: outcome.claim.claimedByUserId,
          },
        });
      }
      await tx.orgMember.upsert({
        where: {
          organizationId_userId: { organizationId: organization.id, userId: input.userId },
        },
        update: { role: 'owner', deletedAt: null, identityState: 'active' },
        create: {
          organizationId: organization.id,
          userId: input.userId,
          role: 'owner',
          identityState: 'active',
        },
      });
    }

    return {
      ok: true,
      claimId: row.id,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: outcome.alreadyClaimed,
    };
  });
}
