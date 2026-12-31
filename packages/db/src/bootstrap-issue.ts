import { randomBytes } from 'node:crypto';
import {
  createBootstrapClaim,
  hashBootstrapToken,
  revokeBootstrapClaim,
  type BootstrapClaim,
  type BootstrapClaimObserver,
  type BootstrapClaimSignal,
} from '@headways/deployment-mode';
import type {
  BootstrapClaim as BootstrapClaimRecord,
  Prisma,
  PrismaClient,
} from '../generated/prisma/index.js';

export const DEFAULT_BOOTSTRAP_CLAIM_TTL_MS = 15 * 60 * 1000;
export const MAX_BOOTSTRAP_CLAIM_TTL_MS = 24 * 60 * 60 * 1000;

export type BootstrapClaimIssuanceErrorCode =
  | 'INVALID_INPUT'
  | 'INSTALLATION_NOT_FOUND'
  | 'ORGANIZATION_NOT_FOUND'
  | 'ORGANIZATION_LIMIT_REACHED'
  | 'ALREADY_CLAIMED'
  | 'PENDING_CLAIM_EXISTS'
  | 'TOKEN_CONFLICT';

export type BootstrapClaimIssuanceInput = {
  installationId: string;
  organizationId: string;
  authorizedBy: string;
  ttlMs?: number;
  now?: Date | string;
  token?: string;
  observer?: BootstrapClaimObserver;
};

export type IssueBootstrapClaimInput = BootstrapClaimIssuanceInput;
export type RecoverBootstrapClaimInput = BootstrapClaimIssuanceInput;

export type IssueBootstrapClaimResult =
  | {
      ok: true;
      claimId: string;
      token: string;
      expiresAt: string;
      installationId: string;
      organizationId: string;
    }
  | { ok: false; code: BootstrapClaimIssuanceErrorCode };

export type RecoverBootstrapClaimResult =
  | {
      ok: true;
      claimId: string;
      token: string;
      expiresAt: string;
      revokedClaimIds: string[];
      installationId: string;
      organizationId: string;
    }
  | { ok: false; code: BootstrapClaimIssuanceErrorCode };

type NormalizedInput = {
  installationId: string;
  organizationId: string;
  authorizedBy: string;
  now: Date;
  nowMs: number;
  expiresAt: Date;
  token?: string;
  observer?: BootstrapClaimObserver;
};

type LockResult =
  | { ok: true }
  | {
      ok: false;
      code: 'INSTALLATION_NOT_FOUND' | 'ORGANIZATION_NOT_FOUND' | 'ORGANIZATION_LIMIT_REACHED';
    };

function normalizeInput(input: BootstrapClaimIssuanceInput): NormalizedInput | null {
  if (typeof input !== 'object' || input === null) return null;
  const installationId =
    typeof input.installationId === 'string' ? input.installationId.trim() : '';
  const organizationId =
    typeof input.organizationId === 'string' ? input.organizationId.trim() : '';
  const authorizedBy = typeof input.authorizedBy === 'string' ? input.authorizedBy.trim() : '';
  if (!installationId || !organizationId || !authorizedBy) return null;

  const ttlMs = input.ttlMs === undefined ? DEFAULT_BOOTSTRAP_CLAIM_TTL_MS : input.ttlMs;
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0 || ttlMs > MAX_BOOTSTRAP_CLAIM_TTL_MS) {
    return null;
  }

  let now: Date;
  if (input.now === undefined) now = new Date();
  else if (input.now instanceof Date) now = new Date(input.now.getTime());
  else if (typeof input.now === 'string') now = new Date(input.now);
  else return null;
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return null;
  const expiresAt = new Date(nowMs + ttlMs);
  if (Number.isNaN(expiresAt.getTime())) return null;

  let token: string | undefined;
  if (input.token !== undefined) {
    if (typeof input.token !== 'string' || input.token.trim().length === 0) return null;
    token = input.token;
  }
  if (input.observer !== undefined && typeof input.observer !== 'function') return null;

  return {
    installationId,
    organizationId,
    authorizedBy,
    now,
    nowMs,
    expiresAt,
    token,
    observer: input.observer,
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function tokenHashBytes(tokenHash: string): Uint8Array<ArrayBuffer> {
  if (!tokenHash.startsWith('sha256:')) {
    throw new Error('bootstrap claim token hash must use sha256');
  }
  const hex = tokenHash.slice('sha256:'.length);
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error('bootstrap claim token hash must be 32 bytes');
  }
  return new Uint8Array(Buffer.from(hex, 'hex'));
}

async function lockInstallation(
  tx: Prisma.TransactionClient,
  installationId: string,
): Promise<{ ok: true; mode: string } | { ok: false; code: 'INSTALLATION_NOT_FOUND' }> {
  const installations = await tx.$queryRaw<Array<{ id: string; mode: string }>>`
    SELECT "id", "mode"::text AS "mode"
    FROM "installations"
    WHERE "id" = ${installationId} AND "singleton" = true
    FOR UPDATE
  `;
  const installation = installations[0];
  if (!installation) return { ok: false, code: 'INSTALLATION_NOT_FOUND' };
  return { ok: true, mode: installation.mode };
}

async function lockOrganization(
  tx: Prisma.TransactionClient,
  organizationId: string,
  mode: string,
): Promise<LockResult> {
  const organizations = await tx.$queryRaw<Array<{ id: string; deleted: boolean }>>`
    SELECT "id", ("deleted_at" IS NOT NULL) AS "deleted"
    FROM "organizations"
    WHERE "id" = ${organizationId}
    FOR UPDATE
  `;
  const organization = organizations[0];
  if (!organization || organization.deleted) {
    return { ok: false, code: 'ORGANIZATION_NOT_FOUND' };
  }

  if (mode !== 'managed_shared') {
    const allOrganizations = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "organizations" ORDER BY "id" ASC
    `;
    if (allOrganizations.length !== 1 || allOrganizations[0]?.id !== organizationId) {
      return { ok: false, code: 'ORGANIZATION_LIMIT_REACHED' };
    }
  }

  return { ok: true };
}

async function lockLiveClaims(
  tx: Prisma.TransactionClient,
  installationId: string,
  organizationId: string,
): Promise<BootstrapClaimRecord[]> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "bootstrap_claims"
    WHERE "installation_id" = ${installationId}
      AND "organization_id" = ${organizationId}
      AND "status" IN ('pending', 'claimed')
    ORDER BY "created_at" ASC, "id" ASC
    FOR UPDATE
  `;
  if (locked.length === 0) return [];
  const rows = await tx.bootstrapClaim.findMany({
    where: { id: { in: locked.map((row) => row.id) } },
  });
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return locked.flatMap((row) => {
    const found = rowsById.get(row.id);
    return found ? [found] : [];
  });
}

function claimStateFromRow(row: BootstrapClaimRecord): BootstrapClaim {
  return {
    id: row.id,
    installationId: row.installationId,
    organizationId: row.organizationId,
    tokenHash: `sha256:${Buffer.from(row.tokenHash).toString('hex')}`,
    expiresAt: row.expiresAt.toISOString(),
    claimedAt: row.claimedAt?.toISOString() ?? null,
    claimedByUserId: row.claimedByUserId,
    authorizedBy: row.authorizedBy,
    status: row.status,
  };
}

async function createPendingClaim(
  tx: Prisma.TransactionClient,
  input: NormalizedInput,
  observer: BootstrapClaimObserver | undefined,
): Promise<{ claimId: string; token: string; expiresAt: string }> {
  const token = input.token ?? randomBytes(32).toString('base64url');
  const tokenHash = hashBootstrapToken(token);
  const claim = createBootstrapClaim({
    installationId: input.installationId,
    organizationId: input.organizationId,
    token,
    expiresAt: input.expiresAt,
    authorizedBy: input.authorizedBy,
    now: input.now,
    observer,
  });
  if (claim.tokenHash !== tokenHash) {
    throw new Error('bootstrap claim token hash mismatch');
  }
  await tx.bootstrapClaim.create({
    data: {
      id: claim.id,
      installationId: claim.installationId,
      organizationId: claim.organizationId,
      tokenHash: tokenHashBytes(tokenHash),
      expiresAt: new Date(claim.expiresAt),
      authorizedBy: claim.authorizedBy,
      status: 'pending',
      createdAt: input.now,
    },
  });
  return { claimId: claim.id, token, expiresAt: claim.expiresAt };
}

function forwardSignals(
  observer: BootstrapClaimObserver | undefined,
  signals: BootstrapClaimSignal[],
): void {
  if (!observer) return;
  for (const signal of signals) observer(signal);
}

export async function issueBootstrapClaim(
  prisma: PrismaClient,
  input: IssueBootstrapClaimInput,
): Promise<IssueBootstrapClaimResult> {
  const normalized = normalizeInput(input);
  if (!normalized) return { ok: false, code: 'INVALID_INPUT' };

  const signals: BootstrapClaimSignal[] = [];
  const observer = normalized.observer;
  const capture: BootstrapClaimObserver | undefined = observer
    ? (signal) => {
        signals.push(signal);
      }
    : undefined;

  let result: IssueBootstrapClaimResult;
  try {
    result = await prisma.$transaction(async (tx): Promise<IssueBootstrapClaimResult> => {
      const installation = await lockInstallation(tx, normalized.installationId);
      if (!installation.ok) return installation;

      // Claim rows lock before the organization: redemption holds a claim row then takes
      // the organization FK key-share lock, so the reverse order deadlocks.
      const liveClaims = await lockLiveClaims(
        tx,
        normalized.installationId,
        normalized.organizationId,
      );
      const organization = await lockOrganization(tx, normalized.organizationId, installation.mode);
      if (!organization.ok) return organization;

      if (liveClaims.some((claim) => claim.status === 'claimed')) {
        return { ok: false, code: 'ALREADY_CLAIMED' };
      }
      if (
        liveClaims.some(
          (claim) => claim.status === 'pending' && claim.expiresAt.getTime() > normalized.nowMs,
        )
      ) {
        return { ok: false, code: 'PENDING_CLAIM_EXISTS' };
      }

      const created = await createPendingClaim(tx, normalized, capture);
      return {
        ok: true,
        claimId: created.claimId,
        token: created.token,
        expiresAt: created.expiresAt,
        installationId: normalized.installationId,
        organizationId: normalized.organizationId,
      };
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) return { ok: false, code: 'TOKEN_CONFLICT' };
    throw error;
  }

  forwardSignals(observer, signals);
  return result;
}

export async function recoverBootstrapClaim(
  prisma: PrismaClient,
  input: RecoverBootstrapClaimInput,
): Promise<RecoverBootstrapClaimResult> {
  const normalized = normalizeInput(input);
  if (!normalized) return { ok: false, code: 'INVALID_INPUT' };

  const signals: BootstrapClaimSignal[] = [];
  const observer = normalized.observer;
  const capture: BootstrapClaimObserver | undefined = observer
    ? (signal) => {
        signals.push(signal);
      }
    : undefined;

  let result: RecoverBootstrapClaimResult;
  try {
    result = await prisma.$transaction(async (tx): Promise<RecoverBootstrapClaimResult> => {
      const installation = await lockInstallation(tx, normalized.installationId);
      if (!installation.ok) return installation;

      // Claim rows lock before the organization: redemption holds a claim row then takes
      // the organization FK key-share lock, so the reverse order deadlocks.
      const liveClaims = await lockLiveClaims(
        tx,
        normalized.installationId,
        normalized.organizationId,
      );
      const organization = await lockOrganization(tx, normalized.organizationId, installation.mode);
      if (!organization.ok) return organization;

      if (liveClaims.some((claim) => claim.status === 'claimed')) {
        return { ok: false, code: 'ALREADY_CLAIMED' };
      }

      const revokedClaimIds: string[] = [];
      for (const row of liveClaims) {
        if (row.status !== 'pending') continue;
        const revoked = revokeBootstrapClaim(claimStateFromRow(row), {
          now: normalized.now,
          observer: capture,
        });
        if (revoked.status === 'revoked') revokedClaimIds.push(row.id);
      }
      if (revokedClaimIds.length > 0) {
        const updated = await tx.bootstrapClaim.updateMany({
          where: { id: { in: revokedClaimIds }, status: 'pending' },
          data: { status: 'revoked' },
        });
        if (updated.count !== revokedClaimIds.length) {
          throw new Error('bootstrap claim recovery could not revoke every live pending claim');
        }
      }

      const created = await createPendingClaim(tx, normalized, capture);
      return {
        ok: true,
        claimId: created.claimId,
        token: created.token,
        expiresAt: created.expiresAt,
        revokedClaimIds,
        installationId: normalized.installationId,
        organizationId: normalized.organizationId,
      };
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) return { ok: false, code: 'TOKEN_CONFLICT' };
    throw error;
  }

  forwardSignals(observer, signals);
  return result;
}
