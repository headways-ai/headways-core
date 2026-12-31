import type { PrismaClient } from '@headways/db';
import type { Prisma } from '@headways/db/schema';
import {
  IDENTITY_ADAPTER_API_VERSION,
  type IdentityAdapterBindingV1,
  type IdentityAdapterErrorCode,
  type IdentityAdapterReceiptV1,
} from './identity-adapter.js';
import {
  IDENTITY_ADAPTER_ERROR_CODES,
  type IdentityAdapterEffectResultV1,
  type IdentityAdapterReplayClaimV1,
  type IdentityAdapterTransactionPortV1,
  type IdentityAdapterTransactionV1,
} from './identity-adapter-receiver.js';
import {
  identityAdapterBindingScopeKey,
  validateIdentityAdapterTrustedBindings,
  type IdentityAdapterDirectoryDomainsV1,
  type IdentityAdapterTrustedBindingV1,
} from './identity-adapter-trust.js';

export type IdentityAdapterPrismaOptionsV1 = {
  trustedBindings: readonly IdentityAdapterTrustedBindingV1[];
};

type Transaction = Prisma.TransactionClient;

function rejected(): IdentityAdapterEffectResultV1 {
  return { outcome: 'rejected', retryable: false };
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isReceiptOutcome(value: unknown): value is IdentityAdapterReceiptV1['outcome'] {
  return value === 'applied' || value === 'unchanged' || value === 'rejected';
}

function isErrorCode(value: unknown): value is IdentityAdapterErrorCode {
  return (
    typeof value === 'string' && (IDENTITY_ADAPTER_ERROR_CODES as readonly string[]).includes(value)
  );
}

function domainAllowed(policy: IdentityAdapterDirectoryDomainsV1, email: string): boolean {
  if (policy.mode === 'none') return true;
  const at = email.lastIndexOf('@');
  const domain = at === -1 ? '' : email.slice(at + 1).toLowerCase();
  return domain.length > 0 && policy.domains.includes(domain);
}

function sameTrustedBinding(
  binding: IdentityAdapterBindingV1,
  trusted: IdentityAdapterTrustedBindingV1,
): boolean {
  return (
    binding.apiVersion === trusted.binding.apiVersion &&
    binding.adapterId === trusted.binding.adapterId &&
    binding.organizationId === trusted.binding.organizationId &&
    binding.issuer === trusted.binding.issuer &&
    binding.audience === trusted.binding.audience &&
    binding.compatibleCore === trusted.binding.compatibleCore &&
    binding.status === trusted.binding.status
  );
}

async function ensureMembership(
  tx: Transaction,
  organizationId: string,
  email: string,
  displayName: string | undefined,
): Promise<{ userId: string; membershipId: string } | null> {
  let user = await tx.user.findUnique({ where: { email } });
  if (user) {
    if (user.isServiceAccount || user.deletedAt !== null) return null;
  } else {
    user = await tx.user.create({
      data: { email, name: displayName ?? email, emailVerified: false },
    });
  }

  let membership = await tx.orgMember.findUnique({
    where: { organizationId_userId: { organizationId, userId: user.id } },
  });
  if (membership) {
    if (membership.deletedAt !== null) return null;
  } else {
    membership = await tx.orgMember.create({
      data: { organizationId, userId: user.id, role: 'member', identityState: 'active' },
    });
  }
  return { userId: user.id, membershipId: membership.id };
}

function storedReceipt(
  row: Prisma.IdentityAdapterReplayGetPayload<Record<string, never>>,
): IdentityAdapterReceiptV1 | null {
  if (
    row.receiptRequestId === null ||
    row.receiptOutcome === null ||
    row.receiptRetryable === null ||
    !isReceiptOutcome(row.receiptOutcome) ||
    (row.receiptCode !== null && !isErrorCode(row.receiptCode))
  ) {
    return null;
  }
  return {
    apiVersion: IDENTITY_ADAPTER_API_VERSION,
    kind: 'IdentityAdapterReceiptV1',
    requestId: row.receiptRequestId,
    adapterId: row.adapterId,
    organizationId: row.organizationId,
    outcome: row.receiptOutcome,
    replayed: false,
    retryable: row.receiptRetryable,
    ...(row.receiptCode === null ? {} : { code: row.receiptCode }),
  };
}

export function createIdentityAdapterPrismaTransactionPort(
  prisma: PrismaClient,
  options: IdentityAdapterPrismaOptionsV1,
): IdentityAdapterTransactionPortV1 {
  const trustedBindings = validateIdentityAdapterTrustedBindings(options.trustedBindings);

  return {
    transact<T>(work: (transaction: IdentityAdapterTransactionV1) => Promise<T>): Promise<T> {
      return prisma.$transaction(async (tx) => {
        const transaction: IdentityAdapterTransactionV1 = {
          async claimReplay(input): Promise<IdentityAdapterReplayClaimV1> {
            const inserted = await tx.$queryRaw<Array<{ replay_key: string }>>`
              INSERT INTO "identity_adapter_replays"
                ("adapter_id", "organization_id", "replay_key", "payload_digest", "expires_at")
              VALUES
                (${input.adapterId}, ${input.organizationId}, ${input.key}, ${input.payloadDigest}, ${input.expiresAt})
              ON CONFLICT ("adapter_id", "organization_id", "replay_key") DO NOTHING
              RETURNING "replay_key"
            `;
            if (inserted.length === 1) return { claimed: true };

            const existing = await tx.identityAdapterReplay.findUnique({
              where: {
                adapterId_organizationId_replayKey: {
                  adapterId: input.adapterId,
                  organizationId: input.organizationId,
                  replayKey: input.key,
                },
              },
            });
            if (!existing || existing.payloadDigest.length === 0) {
              throw new Error('identity adapter replay claim is missing its stored entry');
            }
            const receipt = storedReceipt(existing);
            if (!receipt) throw new Error('identity adapter replay claim is missing its receipt');
            return {
              claimed: false,
              entry: { payloadDigest: existing.payloadDigest, receipt },
            };
          },

          async applyEffect({ binding, request }): Promise<IdentityAdapterEffectResultV1> {
            const trusted = trustedBindings.find(
              (entry) =>
                identityAdapterBindingScopeKey(entry.binding) ===
                identityAdapterBindingScopeKey(binding),
            );
            if (!trusted || !sameTrustedBinding(binding, trusted)) return rejected();
            if (request.kind !== 'IdentityLifecycleCommandV1') return rejected();
            const operation = request.operation;
            if (operation.operation !== 'membership.upsert') return rejected();
            if (operation.role !== 'member') return rejected();
            if (binding.status !== 'active') return rejected();

            const organization = await tx.organization.findUnique({
              where: { id: binding.organizationId },
              select: { deletedAt: true },
            });
            if (!organization || organization.deletedAt !== null) return rejected();
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${binding.organizationId})::bigint)`;

            const email = normalizeEmail(operation.email);
            const subject = operation.subject;
            const association = await tx.identityDirectorySubject.findUnique({
              where: {
                organizationId_subject: { organizationId: binding.organizationId, subject },
              },
            });

            if (association) {
              if (association.deletedAt !== null) return rejected();
              if (association.membershipId !== null && association.userId === null)
                return rejected();
            }
            if (!association || association.userId === null) {
              const otherSubject = await tx.identityDirectorySubject.findFirst({
                where: {
                  organizationId: binding.organizationId,
                  email,
                  NOT: { subject },
                },
                select: { id: true },
              });
              if (otherSubject) return rejected();
            }

            if (association && association.userId !== null) {
              const user = await tx.user.findUnique({ where: { id: association.userId } });
              if (!user || user.deletedAt !== null || user.isServiceAccount) return rejected();
              const membership = await tx.orgMember.findUnique({
                where: {
                  organizationId_userId: {
                    organizationId: binding.organizationId,
                    userId: user.id,
                  },
                },
              });
              if (!membership || membership.deletedAt !== null) return rejected();
              if (association.membershipId !== null && association.membershipId !== membership.id) {
                return rejected();
              }
              if (association.email !== email || association.membershipId === null) {
                await tx.identityDirectorySubject.update({
                  where: { id: association.id },
                  data: {
                    email,
                    membershipId: membership.id,
                  },
                });
                return { outcome: 'applied' };
              }
              return { outcome: 'unchanged' };
            }

            if (!domainAllowed(trusted.directoryDomains, email)) return rejected();
            const ensured = await ensureMembership(
              tx,
              binding.organizationId,
              email,
              operation.displayName,
            );
            if (!ensured) return rejected();

            if (association) {
              await tx.identityDirectorySubject.update({
                where: { id: association.id },
                data: {
                  email,
                  userId: ensured.userId,
                  membershipId: ensured.membershipId,
                },
              });
              return { outcome: 'applied' };
            }

            await tx.identityDirectorySubject.create({
              data: {
                organizationId: binding.organizationId,
                subject,
                email,
                userId: ensured.userId,
                membershipId: ensured.membershipId,
              },
            });
            return { outcome: 'applied' };
          },

          async recordAudit(record): Promise<void> {
            await tx.identityAdapterAudit.create({
              data: {
                recordedAt: record.recordedAt,
                adapterId: record.adapterId,
                organizationId: record.organizationId,
                requestId: record.requestId,
                replayKey: record.replayKey,
                payloadDigest: record.payloadDigest,
                requestKind: record.requestKind,
                operation: record.operation ?? null,
                outcome: record.outcome,
                code: record.code ?? null,
              },
            });
          },

          async storeReceipt(input): Promise<void> {
            if (
              input.receipt.adapterId !== input.adapterId ||
              input.receipt.organizationId !== input.organizationId
            ) {
              throw new Error('identity adapter receipt binding does not match the replay scope');
            }
            const updated = await tx.identityAdapterReplay.updateMany({
              where: {
                adapterId: input.adapterId,
                organizationId: input.organizationId,
                replayKey: input.key,
                receiptRequestId: null,
              },
              data: {
                receiptRequestId: input.receipt.requestId,
                receiptOutcome: input.receipt.outcome,
                receiptRetryable: input.receipt.retryable,
                receiptCode: input.receipt.code ?? null,
              },
            });
            if (updated.count !== 1) {
              throw new Error('identity adapter receipt has no open replay reservation');
            }
          },
        };
        return work(transaction);
      });
    },
  };
}
