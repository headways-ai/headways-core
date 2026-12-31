import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createIdentityAdapterPrismaTransactionPort,
  createIdentityAdapterWorkloadTransport,
  IDENTITY_ADAPTER_API_VERSION,
  receiveIdentityAdapterRequestV1,
  type IdentityAdapterBindingV1,
  type IdentityAdapterDirectoryDomainsV1,
  type IdentityAdapterGoogleIdTokenVerifierV1,
  type IdentityAdapterLifecycleCommandV1,
  type IdentityAdapterReceiptV1,
  type IdentityAdapterRequestV1,
  type IdentityAdapterTransactionPortV1,
  type IdentityAdapterTransactionV1,
  type IdentityAdapterTrustedBindingV1,
} from '../../packages/auth/src/index.js';
import { PrismaClient } from '../../packages/db/src/index.js';

const databaseUrl = process.env.CORE_HOSTED_IDENTITY_URL;
const strictDatabaseRun = process.env.CORE_HOSTED_IDENTITY_ACCEPTANCE === '1';

if (strictDatabaseRun && !databaseUrl) {
  throw new Error('CORE_HOSTED_IDENTITY_URL is required when CORE_HOSTED_IDENTITY_ACCEPTANCE=1');
}

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_identity')
  ) {
    throw new Error(
      'CORE_HOSTED_IDENTITY_URL must name an isolated loopback headways_core_identity database',
    );
  }
  return value;
}

const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeDescribe = disposableUrl ? describe : describe.skip;

const receiverAudience = 'https://core.example.test/identity-adapter/v1';
const sender = {
  subject: 'hosted-identity-adapter-synthetic-sender',
  email: 'hosted-identity-adapter@example.test',
};
const senderToken = 'synthetic-adapter-token';
const defaultTokens: Record<string, SyntheticTokenClaims> = {
  [senderToken]: { subject: sender.subject, email: sender.email },
};
const NOW = new Date('2026-12-28T12:00:00.000Z');
const issuedAt = new Date(NOW.getTime() - 60_000).toISOString();
const expiresAt = new Date(NOW.getTime() + 300_000).toISOString();

type SyntheticTokenClaims = {
  subject: string;
  email?: string;
  aud?: string;
  emailVerified?: boolean;
};

const prismaRoot = new URL('../../packages/db/prisma/', import.meta.url);

function prismaModel(name: string): string {
  const schema = readFileSync(new URL('schema.prisma', prismaRoot), 'utf8');
  const block = schema.match(new RegExp(`^model ${name} \\{[\\s\\S]*?^\\}`, 'm'));
  if (!block) throw new Error(`missing Prisma model ${name}`);
  return block[0];
}

describe('hosted identity additive schema', () => {
  it('ships only Core-owned adapter tables and keeps the hosted directory schema out', () => {
    expect(prismaModel('IdentityDirectorySubject')).toContain(
      '@@unique([organizationId, subject])',
    );
    expect(prismaModel('IdentityDirectorySubject')).toContain('deletedAt');
    expect(prismaModel('IdentityAdapterReplay')).toContain(
      '@@id([adapterId, organizationId, replayKey])',
    );
    expect(prismaModel('IdentityAdapterAudit')).toContain('payloadDigest');
    expect(prismaModel('User')).toMatch(
      /isServiceAccount\s+Boolean\s+@default\(false\)\s+@map\("is_service_account"\)/,
    );
    const schema = readFileSync(new URL('schema.prisma', prismaRoot), 'utf8');
    expect(schema).not.toMatch(/^model ScimUser \{/m);
    expect(schema).not.toMatch(/^model OrganizationDomain \{/m);
    expect(schema).not.toMatch(/^model EnterpriseIdentity \{/m);
    const migration = readFileSync(
      new URL('migrations/20261228120000_hosted_identity_adapter/migration.sql', prismaRoot),
      'utf8',
    );
    for (const table of [
      'identity_directory_subjects',
      'identity_adapter_replays',
      'identity_adapter_audits',
    ]) {
      expect(migration).toContain(`CREATE TABLE "${table}"`);
    }
    expect(migration).toContain(
      'ADD COLUMN     "is_service_account" BOOLEAN NOT NULL DEFAULT false',
    );
    expect(migration).not.toContain('scim_users');
  });
});

runtimeDescribe('hosted identity adapter: real Prisma transaction and Core policy', () => {
  let prisma: PrismaClient;

  async function clean() {
    await prisma.identityAdapterAudit.deleteMany();
    await prisma.identityAdapterReplay.deleteMany();
    await prisma.identityDirectorySubject.deleteMany();
    await prisma.bootstrapClaim.deleteMany();
    await prisma.orgMember.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.installation.deleteMany();
    await prisma.user.deleteMany();
  }

  async function seedOrganization(label: string) {
    const suffix = randomUUID();
    const owner = await prisma.user.create({
      data: { email: `owner-${label}-${suffix}@example.test`, name: `${label} owner` },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId: owner.id, slug: `identity-${label}-${suffix}`, name: `Identity ${label}` },
      });
    });
    return { organization, owner };
  }

  function makeBinding(
    organizationId: string,
    overrides: Partial<IdentityAdapterBindingV1> = {},
  ): IdentityAdapterBindingV1 {
    return {
      apiVersion: IDENTITY_ADAPTER_API_VERSION,
      adapterId: 'synthetic-hosted-identity-adapter',
      organizationId,
      issuer: 'https://issuer.example.test',
      audience: receiverAudience,
      compatibleCore: '^1.0.0',
      status: 'active',
      ...overrides,
    };
  }

  function makeTrusted(
    organizationId: string,
    options: {
      binding?: Partial<IdentityAdapterBindingV1>;
      directoryDomains?: IdentityAdapterDirectoryDomainsV1;
    } = {},
  ): IdentityAdapterTrustedBindingV1 {
    return {
      sender: { subject: sender.subject, email: sender.email },
      binding: makeBinding(organizationId, options.binding),
      directoryDomains: options.directoryDomains ?? { mode: 'list', domains: ['example.test'] },
    };
  }

  function syntheticVerifier(
    tokens: Record<string, SyntheticTokenClaims>,
  ): IdentityAdapterGoogleIdTokenVerifierV1 {
    return async ({ idToken, audience }) => {
      if (audience !== receiverAudience) return null;
      const claims = tokens[idToken];
      if (!claims || (claims.aud !== undefined && claims.aud !== audience)) return null;
      return claims.email === undefined
        ? { subject: claims.subject }
        : {
            subject: claims.subject,
            email: claims.email,
            emailVerified: claims.emailVerified ?? true,
          };
    };
  }

  function transportFor(
    trustedBindings: readonly IdentityAdapterTrustedBindingV1[],
    options: {
      enabled?: boolean;
      tokens?: Record<string, SyntheticTokenClaims>;
    } = {},
  ) {
    return createIdentityAdapterWorkloadTransport({
      enabled: options.enabled ?? true,
      receiverAudience,
      trustedBindings,
      verifyIdToken: syntheticVerifier(options.tokens ?? defaultTokens),
    });
  }

  function transactionFor(trustedBindings: readonly IdentityAdapterTrustedBindingV1[]) {
    return createIdentityAdapterPrismaTransactionPort(prisma, { trustedBindings });
  }

  function memberUpsert(
    binding: IdentityAdapterBindingV1,
    overrides: {
      commandId?: string;
      subject?: string;
      email?: string;
      displayName?: string;
      role?: 'owner' | 'admin' | 'member' | 'viewer';
      envelope?: Partial<Pick<IdentityAdapterLifecycleCommandV1, 'organizationId' | 'audience'>>;
    } = {},
  ): IdentityAdapterLifecycleCommandV1 {
    const envelope = overrides.envelope ?? {};
    return {
      apiVersion: IDENTITY_ADAPTER_API_VERSION,
      kind: 'IdentityLifecycleCommandV1',
      commandId: overrides.commandId ?? `command-${randomUUID()}`,
      adapterId: binding.adapterId,
      organizationId: envelope.organizationId ?? binding.organizationId,
      issuer: binding.issuer,
      audience: envelope.audience ?? binding.audience,
      issuedAt,
      expiresAt,
      operation: {
        operation: 'membership.upsert',
        subject: overrides.subject ?? 'subject-primary',
        email: overrides.email ?? 'member@example.test',
        ...(overrides.displayName === undefined ? {} : { displayName: overrides.displayName }),
        role: overrides.role ?? 'member',
      },
    };
  }

  function buildRequest(
    message: unknown,
    options: { authorization?: string | null; url?: string } = {},
  ): Request {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (options.authorization !== null) {
      headers.set('authorization', options.authorization ?? `Bearer ${senderToken}`);
    }
    return new Request(options.url ?? 'https://core.example.test/identity-adapter/receive', {
      method: 'POST',
      headers,
      body: JSON.stringify(message),
    });
  }

  function receiveWith(
    transport: ReturnType<typeof transportFor>,
    transaction: IdentityAdapterTransactionPortV1,
    inbound: unknown,
  ) {
    const request = inbound instanceof Request ? inbound : buildRequest(inbound);
    return receiveIdentityAdapterRequestV1({ transport, transaction, now: () => NOW }, request);
  }

  function appliedReceipt(
    binding: IdentityAdapterBindingV1,
    requestId: string,
  ): IdentityAdapterReceiptV1 {
    return {
      apiVersion: IDENTITY_ADAPTER_API_VERSION,
      kind: 'IdentityAdapterReceiptV1',
      requestId,
      adapterId: binding.adapterId,
      organizationId: binding.organizationId,
      outcome: 'applied',
      replayed: false,
      retryable: false,
    };
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    await prisma.installation.create({
      data: {
        mode: 'managed_shared',
        releaseVersion: '0.0.0',
        schemaVersion: '2026.12.0',
        deploymentContractVersion: '1.0.0',
        controlPlaneContractVersion: '1.0.0',
        archiveFormatVersion: '1.0.0',
      },
    });
  });

  afterEach(clean);

  it('applies one member-only directory upsert with an unverified local account, minimal audit, and receipt in one Prisma transaction', async () => {
    const { organization } = await seedOrganization('primary');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);
    const message = memberUpsert(trusted.binding, {
      commandId: 'command-first',
      subject: 'subject-first',
      email: 'Member@Example.Test',
      displayName: 'Synthetic Member',
    });

    const result = await receiveWith(transport, transaction, message);
    expect(result).toEqual({ ok: true, receipt: appliedReceipt(trusted.binding, 'command-first') });

    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'member@example.test' } });
    expect(user).toMatchObject({
      email: 'member@example.test',
      name: 'Synthetic Member',
      emailVerified: false,
      isServiceAccount: false,
      deletedAt: null,
    });
    const membership = await prisma.orgMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
    });
    expect(membership).toMatchObject({
      role: 'member',
      identityState: 'active',
      deletedAt: null,
    });
    const link = await prisma.identityDirectorySubject.findUniqueOrThrow({
      where: {
        organizationId_subject: { organizationId: organization.id, subject: 'subject-first' },
      },
    });
    expect(link).toMatchObject({
      email: 'member@example.test',
      userId: user.id,
      membershipId: membership.id,
      deletedAt: null,
    });

    const audits = await prisma.identityAdapterAudit.findMany();
    expect(audits).toHaveLength(1);
    const audit = audits[0]!;
    expect(audit).toMatchObject({
      adapterId: trusted.binding.adapterId,
      organizationId: organization.id,
      requestId: 'command-first',
      replayKey: 'IdentityLifecycleCommandV1:command-first',
      requestKind: 'IdentityLifecycleCommandV1',
      operation: 'membership.upsert',
      outcome: 'applied',
      code: null,
    });
    expect(audit.payloadDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    const auditJson = JSON.stringify(audits);
    for (const sensitive of [
      'subject-first',
      'member@example.test',
      'Synthetic Member',
      '"role"',
      '"email"',
      '"displayName"',
      '"subject"',
    ]) {
      expect(auditJson).not.toContain(sensitive);
    }
    for (const forbidden of ['request', 'subject', 'email', 'displayName', 'reason', 'role']) {
      expect(audit).not.toHaveProperty(forbidden);
    }

    const replay = await prisma.identityAdapterReplay.findUniqueOrThrow({
      where: {
        adapterId_organizationId_replayKey: {
          adapterId: trusted.binding.adapterId,
          organizationId: organization.id,
          replayKey: 'IdentityLifecycleCommandV1:command-first',
        },
      },
    });
    expect(replay).toMatchObject({
      payloadDigest: audit.payloadDigest,
      receiptRequestId: 'command-first',
      receiptOutcome: 'applied',
      receiptRetryable: false,
      receiptCode: null,
    });
    expect(replay.expiresAt).toEqual(new Date(expiresAt));
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.account.count()).toBe(0);
  });

  it('replays the stored receipt after reopening the store and denies a changed payload under the same command id', async () => {
    const { organization } = await seedOrganization('replay');
    const trusted = makeTrusted(organization.id);
    let transport = transportFor([trusted]);
    let transaction = transactionFor([trusted]);
    const message = memberUpsert(trusted.binding, {
      commandId: 'command-replay',
      subject: 'subject-replay',
      email: 'replay@example.test',
      displayName: 'Replay User',
    });

    const first = await receiveWith(transport, transaction, message);
    if (!first.ok) throw new Error('first delivery did not apply');
    expect(first.receipt).toMatchObject({ outcome: 'applied', replayed: false });

    await prisma.$disconnect();
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
    transport = transportFor([trusted]);
    transaction = transactionFor([trusted]);

    const replay = await receiveWith(transport, transaction, message);
    expect(replay).toEqual({
      ok: true,
      receipt: { ...first.receipt, replayed: true },
    });

    const changed = memberUpsert(trusted.binding, {
      commandId: 'command-replay',
      subject: 'subject-replay',
      email: 'replay@example.test',
      displayName: 'Changed Display Name',
    });
    const conflict = await receiveWith(transport, transaction, changed);
    expect(conflict).toEqual({
      ok: true,
      receipt: {
        apiVersion: IDENTITY_ADAPTER_API_VERSION,
        kind: 'IdentityAdapterReceiptV1',
        requestId: 'command-replay',
        adapterId: trusted.binding.adapterId,
        organizationId: organization.id,
        outcome: 'rejected',
        replayed: false,
        retryable: false,
        code: 'identity.command_conflict',
      },
    });

    expect(await prisma.user.count({ where: { email: 'replay@example.test' } })).toBe(1);
    expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(1);
    expect(await prisma.identityDirectorySubject.count()).toBe(1);
    expect(await prisma.identityAdapterAudit.count()).toBe(1);
    expect(await prisma.identityAdapterReplay.count()).toBe(1);
  });

  it('rolls back the replay reservation, membership effect, audit, and receipt when a transaction step is injected to fail', async () => {
    const { organization } = await seedOrganization('rollback');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const base = transactionFor([trusted]);
    const failing: IdentityAdapterTransactionPortV1 = {
      transact<T>(work: (transaction: IdentityAdapterTransactionV1) => Promise<T>): Promise<T> {
        return base.transact((transaction) =>
          work({
            ...transaction,
            async storeReceipt() {
              throw new Error('injected receipt failure');
            },
          }),
        );
      },
    };
    const message = memberUpsert(trusted.binding, {
      commandId: 'command-rollback',
      subject: 'subject-rollback',
      email: 'rollback@example.test',
      displayName: 'Rollback User',
    });

    const result = await receiveWith(transport, failing, message);
    expect(result).toEqual({ ok: false, reason: 'transaction_unavailable' });
    expect(await prisma.user.count({ where: { email: 'rollback@example.test' } })).toBe(0);
    expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(0);
    expect(
      await prisma.identityDirectorySubject.count({ where: { organizationId: organization.id } }),
    ).toBe(0);
    expect(await prisma.identityAdapterAudit.count()).toBe(0);
    expect(await prisma.identityAdapterReplay.count()).toBe(0);
  });

  it('denies a role-bearing upsert, never elevates an existing role, and gives only new memberships the member role', async () => {
    const { organization } = await seedOrganization('roles');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);
    const existingUser = await prisma.user.create({
      data: { email: 'viewer@example.test', name: 'Existing Viewer', emailVerified: true },
    });
    const existingMembership = await prisma.orgMember.create({
      data: {
        organizationId: organization.id,
        userId: existingUser.id,
        role: 'viewer',
        identityState: 'active',
      },
    });

    const denied = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-owner',
        subject: 'viewer-subject',
        email: 'viewer@example.test',
        role: 'owner',
      }),
    );
    expect(denied).toEqual({
      ok: true,
      receipt: {
        apiVersion: IDENTITY_ADAPTER_API_VERSION,
        kind: 'IdentityAdapterReceiptV1',
        requestId: 'command-owner',
        adapterId: trusted.binding.adapterId,
        organizationId: organization.id,
        outcome: 'rejected',
        replayed: false,
        retryable: false,
      },
    });
    expect(
      (await prisma.orgMember.findUniqueOrThrow({ where: { id: existingMembership.id } })).role,
    ).toBe('viewer');
    expect(await prisma.identityDirectorySubject.count()).toBe(0);

    const applied = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-member',
        subject: 'viewer-subject',
        email: 'viewer@example.test',
        role: 'member',
      }),
    );
    expect(applied).toEqual({
      ok: true,
      receipt: appliedReceipt(trusted.binding, 'command-member'),
    });
    expect(
      (await prisma.orgMember.findUniqueOrThrow({ where: { id: existingMembership.id } })).role,
    ).toBe('viewer');
    const link = await prisma.identityDirectorySubject.findUniqueOrThrow({
      where: {
        organizationId_subject: { organizationId: organization.id, subject: 'viewer-subject' },
      },
    });
    expect(link).toMatchObject({
      userId: existingUser.id,
      membershipId: existingMembership.id,
    });
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: existingUser.id },
      }),
    ).toBe(1);
  });

  it('denies service-account, tombstoned-account, tombstoned-membership, and tombstoned-association identities without restoring them', async () => {
    const { organization } = await seedOrganization('tombstones');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);

    const serviceAccount = await prisma.user.create({
      data: {
        email: 'service-account@example.test',
        name: 'Service Account',
        isServiceAccount: true,
      },
    });
    const deletedUser = await prisma.user.create({
      data: { email: 'deleted-account@example.test', name: 'Deleted Account', deletedAt: NOW },
    });
    const memberUser = await prisma.user.create({
      data: { email: 'tombstoned-member@example.test', name: 'Tombstoned Member' },
    });
    const tombstonedMembership = await prisma.orgMember.create({
      data: {
        organizationId: organization.id,
        userId: memberUser.id,
        role: 'member',
        identityState: 'active',
        deletedAt: NOW,
      },
    });
    const associationUser = await prisma.user.create({
      data: { email: 'tombstoned-link@example.test', name: 'Tombstoned Link' },
    });
    const associationMembership = await prisma.orgMember.create({
      data: {
        organizationId: organization.id,
        userId: associationUser.id,
        role: 'member',
        identityState: 'active',
      },
    });
    const tombstonedAssociation = await prisma.identityDirectorySubject.create({
      data: {
        organizationId: organization.id,
        subject: 'tombstoned-subject',
        email: 'tombstoned-link@example.test',
        userId: associationUser.id,
        membershipId: associationMembership.id,
        deletedAt: NOW,
      },
    });

    const attempts = [
      memberUpsert(trusted.binding, {
        commandId: 'command-service-account',
        subject: 'service-account-subject',
        email: 'service-account@example.test',
      }),
      memberUpsert(trusted.binding, {
        commandId: 'command-deleted-account',
        subject: 'deleted-account-subject',
        email: 'deleted-account@example.test',
      }),
      memberUpsert(trusted.binding, {
        commandId: 'command-tombstoned-member',
        subject: 'tombstoned-member-subject',
        email: 'tombstoned-member@example.test',
      }),
      memberUpsert(trusted.binding, {
        commandId: 'command-tombstoned-association',
        subject: 'tombstoned-subject',
        email: 'tombstoned-link@example.test',
      }),
    ];
    for (const message of attempts) {
      const result = await receiveWith(transport, transaction, message);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.receipt.outcome).toBe('rejected');
        expect(result.receipt.retryable).toBe(false);
      }
    }

    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: serviceAccount.id },
      }),
    ).toBe(0);
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: deletedUser.id },
      }),
    ).toBe(0);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: deletedUser.id } })).deletedAt,
    ).toEqual(NOW);
    expect(
      (await prisma.orgMember.findUniqueOrThrow({ where: { id: tombstonedMembership.id } }))
        .deletedAt,
    ).toEqual(NOW);
    expect(
      (
        await prisma.identityDirectorySubject.findUniqueOrThrow({
          where: { id: tombstonedAssociation.id },
        })
      ).deletedAt,
    ).toEqual(NOW);
    expect(
      await prisma.identityDirectorySubject.count({
        where: {
          organizationId: organization.id,
          subject: {
            in: ['service-account-subject', 'deleted-account-subject', 'tombstoned-member-subject'],
          },
        },
      }),
    ).toBe(0);
  });

  it('preserves the first-link domain check, stable subject association, and refuses to rebind by email after linking', async () => {
    const { organization } = await seedOrganization('stable');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);

    const unverified = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-domain-denied',
        subject: 'unverified-subject',
        email: 'person@unverified.test',
      }),
    );
    expect(unverified.ok).toBe(true);
    if (unverified.ok) expect(unverified.receipt.outcome).toBe('rejected');
    expect(await prisma.user.count({ where: { email: 'person@unverified.test' } })).toBe(0);
    expect(
      await prisma.identityDirectorySubject.count({
        where: { subject: 'unverified-subject' },
      }),
    ).toBe(0);

    const first = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-stable-first',
        subject: 'stable-subject',
        email: 'stable@example.test',
        displayName: 'Stable User',
      }),
    );
    expect(first.ok).toBe(true);
    const stableUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'stable@example.test' },
    });
    const stableMembership = await prisma.orgMember.findUniqueOrThrow({
      where: {
        organizationId_userId: { organizationId: organization.id, userId: stableUser.id },
      },
    });
    const secondUser = await prisma.user.create({
      data: { email: 'second@example.test', name: 'Second User', emailVerified: true },
    });

    const emailChanged = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-stable-email-change',
        subject: 'stable-subject',
        email: 'second@example.test',
        displayName: 'Stable User Renamed',
      }),
    );
    expect(emailChanged.ok).toBe(true);
    if (emailChanged.ok) expect(emailChanged.receipt.outcome).toBe('applied');
    const afterEmailChange = await prisma.identityDirectorySubject.findUniqueOrThrow({
      where: {
        organizationId_subject: { organizationId: organization.id, subject: 'stable-subject' },
      },
    });
    expect(afterEmailChange).toMatchObject({
      userId: stableUser.id,
      membershipId: stableMembership.id,
      email: 'second@example.test',
    });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: stableUser.id } })).email).toBe(
      'stable@example.test',
    );
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: secondUser.id },
      }),
    ).toBe(0);

    const conflictingSubject = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-shared-email',
        subject: 'other-subject',
        email: 'second@example.test',
      }),
    );
    expect(conflictingSubject.ok).toBe(true);
    if (conflictingSubject.ok) expect(conflictingSubject.receipt.outcome).toBe('rejected');
    expect(
      await prisma.identityDirectorySubject.count({ where: { subject: 'other-subject' } }),
    ).toBe(0);
    expect(await prisma.user.count({ where: { email: 'second@example.test' } })).toBe(1);

    const firstLinked = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-domain-after-link-first',
        subject: 'domain-after-link',
        email: 'before@example.test',
      }),
    );
    expect(firstLinked.ok).toBe(true);
    const beforeUser = await prisma.user.findUniqueOrThrow({
      where: { email: 'before@example.test' },
    });
    const moved = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-domain-after-link-second',
        subject: 'domain-after-link',
        email: 'after@unverified.test',
      }),
    );
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(moved.receipt.outcome).toBe('applied');
    const movedLink = await prisma.identityDirectorySubject.findUniqueOrThrow({
      where: {
        organizationId_subject: { organizationId: organization.id, subject: 'domain-after-link' },
      },
    });
    expect(movedLink.userId).toBe(beforeUser.id);
    expect(movedLink.email).toBe('after@unverified.test');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: beforeUser.id } })).email).toBe(
      'before@example.test',
    );

    const permissive = makeTrusted(organization.id, { directoryDomains: { mode: 'none' } });
    const permissiveTransport = transportFor([permissive]);
    const permissiveTransaction = transactionFor([permissive]);
    const allowedWithoutList = await receiveWith(
      permissiveTransport,
      permissiveTransaction,
      memberUpsert(permissive.binding, {
        commandId: 'command-no-domain-list',
        subject: 'no-domain-list-subject',
        email: 'anyone@any-domain.test',
      }),
    );
    expect(allowedWithoutList.ok).toBe(true);
    if (allowedWithoutList.ok) expect(allowedWithoutList.receipt.outcome).toBe('applied');
    expect(await prisma.user.count({ where: { email: 'anyone@any-domain.test' } })).toBe(1);
  });

  it('rejects an unlinked subject adopting an email already linked to another subject and keeps the non-colliding link working', async () => {
    const { organization } = await seedOrganization('unlinked-collision');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);
    const collidingEmail = 'already-linked@example.test';
    const otherUser = await prisma.user.create({
      data: { email: collidingEmail, name: 'Already Linked User', emailVerified: true },
    });
    const otherMembership = await prisma.orgMember.create({
      data: {
        organizationId: organization.id,
        userId: otherUser.id,
        role: 'member',
        identityState: 'active',
      },
    });
    const linkedSubject = await prisma.identityDirectorySubject.create({
      data: {
        organizationId: organization.id,
        subject: 'already-linked-subject',
        email: collidingEmail,
        userId: otherUser.id,
        membershipId: otherMembership.id,
      },
    });
    const unlinkedSubject = await prisma.identityDirectorySubject.create({
      data: {
        organizationId: organization.id,
        subject: 'unlinked-subject',
        email: 'old-unlinked@example.test',
        userId: null,
        membershipId: null,
      },
    });

    const collision = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-unlinked-collision',
        subject: 'unlinked-subject',
        email: collidingEmail,
      }),
    );
    expect(collision.ok).toBe(true);
    if (collision.ok) expect(collision.receipt.outcome).toBe('rejected');
    expect(
      await prisma.identityDirectorySubject.findUniqueOrThrow({
        where: { id: unlinkedSubject.id },
      }),
    ).toMatchObject({
      email: 'old-unlinked@example.test',
      userId: null,
      membershipId: null,
    });
    expect(
      await prisma.identityDirectorySubject.findUniqueOrThrow({ where: { id: linkedSubject.id } }),
    ).toMatchObject({
      email: collidingEmail,
      userId: otherUser.id,
      membershipId: otherMembership.id,
    });
    expect(await prisma.user.count({ where: { email: collidingEmail } })).toBe(1);
    expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(1);
    expect(
      await prisma.identityDirectorySubject.count({ where: { organizationId: organization.id } }),
    ).toBe(2);

    const nonCollidingEmail = 'unique-link@example.test';
    const allowed = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-unlinked-non-colliding',
        subject: 'unlinked-subject',
        email: nonCollidingEmail,
      }),
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.receipt.outcome).toBe('applied');
    const linked = await prisma.identityDirectorySubject.findUniqueOrThrow({
      where: { id: unlinkedSubject.id },
    });
    expect(linked.email).toBe(nonCollidingEmail);
    expect(linked.userId).not.toBeNull();
    expect(linked.membershipId).not.toBeNull();
    const linkedUser = await prisma.user.findUniqueOrThrow({
      where: { id: linked.userId ?? 'missing-user' },
    });
    expect(linkedUser.email).toBe(nonCollidingEmail);
    expect(linkedUser.emailVerified).toBe(false);
    expect(
      await prisma.identityDirectorySubject.findUniqueOrThrow({ where: { id: linkedSubject.id } }),
    ).toMatchObject({
      email: collidingEmail,
      userId: otherUser.id,
      membershipId: otherMembership.id,
    });
    expect(
      (await prisma.orgMember.findUniqueOrThrow({ where: { id: otherMembership.id } })).role,
    ).toBe('member');
  });

  it('fails closed when the effect transaction has no trusted policy for the selected binding', async () => {
    const { organization } = await seedOrganization('policy-missing');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const unrelated = makeTrusted('org-unrelated', {
      binding: { organizationId: 'org-unrelated' },
    });
    const transaction = transactionFor([unrelated]);
    const message = memberUpsert(trusted.binding, {
      commandId: 'command-no-policy',
      subject: 'no-policy-subject',
      email: 'nopolicy@example.test',
    });

    const result = await receiveWith(transport, transaction, message);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.outcome).toBe('rejected');
      expect(result.receipt.retryable).toBe(false);
    }
    expect(await prisma.user.count({ where: { email: 'nopolicy@example.test' } })).toBe(0);
    expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(0);
    expect(await prisma.identityDirectorySubject.count()).toBe(0);

    const mismatched = makeTrusted(organization.id, {
      binding: { issuer: 'https://different-issuer.example.test' },
    });
    const mismatchedTransaction = transactionFor([mismatched]);
    const mismatchedResult = await receiveWith(transport, mismatchedTransaction, {
      ...message,
      commandId: 'command-policy-mismatch',
    });
    expect(mismatchedResult.ok).toBe(true);
    if (mismatchedResult.ok) expect(mismatchedResult.receipt.outcome).toBe('rejected');
    expect(await prisma.user.count({ where: { email: 'nopolicy@example.test' } })).toBe(0);
    expect(await prisma.identityDirectorySubject.count()).toBe(0);
  });

  it('enforces membership, organization, and user consistency instead of trusting a stored membership id', async () => {
    const { organization } = await seedOrganization('consistency');
    const { organization: otherOrganization } = await seedOrganization('consistency-other');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);

    const userWithOtherMembership = await prisma.user.create({
      data: { email: 'other-org-member@example.test', name: 'Other Org Member' },
    });
    const otherMembership = await prisma.orgMember.create({
      data: {
        organizationId: otherOrganization.id,
        userId: userWithOtherMembership.id,
        role: 'member',
        identityState: 'active',
      },
    });
    await prisma.identityDirectorySubject.create({
      data: {
        organizationId: organization.id,
        subject: 'consistency-other-org',
        email: 'other-org-member@example.test',
        userId: userWithOtherMembership.id,
        membershipId: otherMembership.id,
      },
    });
    const otherOrgResult = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-consistency-other-org',
        subject: 'consistency-other-org',
        email: 'other-org-member@example.test',
      }),
    );
    expect(otherOrgResult.ok).toBe(true);
    if (otherOrgResult.ok) expect(otherOrgResult.receipt.outcome).toBe('rejected');
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: userWithOtherMembership.id },
      }),
    ).toBe(0);

    const unlinkedUser = await prisma.user.create({
      data: { email: 'unlinked-member@example.test', name: 'Unlinked Member' },
    });
    await prisma.identityDirectorySubject.create({
      data: {
        organizationId: organization.id,
        subject: 'consistency-null-membership',
        email: 'unlinked-member@example.test',
        userId: unlinkedUser.id,
        membershipId: null,
      },
    });
    const nullMembershipResult = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-consistency-null-membership',
        subject: 'consistency-null-membership',
        email: 'unlinked-member@example.test',
      }),
    );
    expect(nullMembershipResult.ok).toBe(true);
    if (nullMembershipResult.ok) expect(nullMembershipResult.receipt.outcome).toBe('rejected');
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: unlinkedUser.id },
      }),
    ).toBe(0);

    const danglingUser = await prisma.user.create({
      data: { email: 'dangling-membership@example.test', name: 'Dangling Membership User' },
    });
    await prisma.identityDirectorySubject.create({
      data: {
        organizationId: organization.id,
        subject: 'consistency-dangling-membership',
        email: 'dangling-membership@example.test',
        userId: null,
        membershipId: otherMembership.id,
      },
    });
    const danglingResult = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-consistency-dangling-membership',
        subject: 'consistency-dangling-membership',
        email: 'dangling-membership@example.test',
      }),
    );
    expect(danglingResult.ok).toBe(true);
    if (danglingResult.ok) expect(danglingResult.receipt.outcome).toBe('rejected');
    expect(
      await prisma.orgMember.count({
        where: { organizationId: organization.id, userId: danglingUser.id },
      }),
    ).toBe(0);
  });

  it('denies missing, wrong-audience, wrong-sender, HTTP, default-disabled, tenant, audience, and disabled-binding trust paths without writes', async () => {
    const { organization } = await seedOrganization('trust');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);
    const message = memberUpsert(trusted.binding, {
      commandId: 'command-trust',
      subject: 'trust-subject',
      email: 'trust@example.test',
    });

    const missingBearer = await receiveWith(
      transport,
      transaction,
      buildRequest(message, { authorization: null }),
    );
    expect(missingBearer).toEqual({ ok: false, reason: 'transport_unavailable' });

    const wrongToken = await receiveWith(
      transport,
      transaction,
      buildRequest(message, { authorization: 'Bearer unknown-token' }),
    );
    expect(wrongToken).toEqual({ ok: false, reason: 'transport_unavailable' });

    const wrongAudienceTransport = transportFor([trusted], {
      tokens: {
        'wrong-audience-token': {
          subject: sender.subject,
          email: sender.email,
          aud: 'https://control-plane.example.test/provision',
        },
      },
    });
    const wrongAudience = await receiveWith(
      wrongAudienceTransport,
      transaction,
      buildRequest(message, { authorization: 'Bearer wrong-audience-token' }),
    );
    expect(wrongAudience).toEqual({ ok: false, reason: 'transport_unavailable' });

    const provisioningTransport = transportFor([trusted], {
      tokens: {
        'provisioning-token': {
          subject: 'control-plane-provisioner',
          email: 'control-plane@example.test',
        },
      },
    });
    const provisioningIdentity = await receiveWith(
      provisioningTransport,
      transaction,
      buildRequest(message, { authorization: 'Bearer provisioning-token' }),
    );
    expect(provisioningIdentity).toEqual({ ok: false, reason: 'transport_unavailable' });

    const http = await receiveWith(
      transport,
      transaction,
      buildRequest(message, { url: 'http://core.example.test/identity-adapter/receive' }),
    );
    expect(http).toEqual({ ok: false, reason: 'transport_unavailable' });

    const disabledTransport = transportFor([trusted], { enabled: false });
    const defaultDisabled = await receiveWith(
      disabledTransport,
      transaction,
      buildRequest(message),
    );
    expect(defaultDisabled).toEqual({ ok: false, reason: 'transport_unavailable' });

    const audienceMismatch = await receiveWith(transport, transaction, {
      ...message,
      commandId: 'command-audience',
      audience: 'https://wrong.example.test',
    });
    expect(audienceMismatch.ok).toBe(true);
    if (audienceMismatch.ok) {
      expect(audienceMismatch.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.audience_mismatch',
      });
    }

    const issuerMismatch = await receiveWith(transport, transaction, {
      ...message,
      commandId: 'command-issuer',
      issuer: 'https://wrong-issuer.example.test',
    });
    expect(issuerMismatch.ok).toBe(true);
    if (issuerMismatch.ok) {
      expect(issuerMismatch.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.issuer_mismatch',
      });
    }

    const tenantMismatch = await receiveWith(transport, transaction, {
      ...message,
      commandId: 'command-tenant',
      organizationId: 'org-somewhere-else',
    });
    expect(tenantMismatch.ok).toBe(true);
    if (tenantMismatch.ok) {
      expect(tenantMismatch.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.organization_mismatch',
      });
    }

    const disabledBinding = makeTrusted(organization.id, { binding: { status: 'disabled' } });
    const disabledBindingTransport = transportFor([disabledBinding]);
    const disabledBindingTransaction = transactionFor([disabledBinding]);
    const disabledResult = await receiveWith(disabledBindingTransport, disabledBindingTransaction, {
      ...message,
      commandId: 'command-disabled-binding',
    });
    expect(disabledResult.ok).toBe(true);
    if (disabledResult.ok) {
      expect(disabledResult.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.adapter_disabled',
      });
    }

    expect(await prisma.user.count({ where: { email: 'trust@example.test' } })).toBe(0);
    expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(0);
    expect(await prisma.identityDirectorySubject.count()).toBe(0);
    expect(await prisma.identityAdapterAudit.count()).toBe(0);
    expect(await prisma.identityAdapterReplay.count()).toBe(0);
  });

  it('refuses to create credentials or sessions from the identity adapter', async () => {
    const { organization } = await seedOrganization('no-credentials');
    const trusted = makeTrusted(organization.id);
    const transport = transportFor([trusted]);
    const transaction = transactionFor([trusted]);
    const result = await receiveWith(
      transport,
      transaction,
      memberUpsert(trusted.binding, {
        commandId: 'command-no-credentials',
        subject: 'credentialless-subject',
        email: 'credentialless@example.test',
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.receipt.outcome).toBe('applied');
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.account.count()).toBe(0);
    expect(await prisma.twoFactor.count()).toBe(0);
    expect(await prisma.passkey.count()).toBe(0);
    expect(await prisma.verification.count()).toBe(0);
  });

  const cloudEntry = process.env.CORE_HOSTED_IDENTITY_CLOUD_ENTRY;
  if (cloudEntry) {
    type CloudHostedIdentityModule = {
      createIdentityAdapter: (deps: {
        binding: IdentityAdapterBindingV1;
        verifiedDomains: readonly string[];
        delivery: { receive(request: IdentityAdapterRequestV1): Promise<IdentityAdapterReceiptV1> };
      }) => {
        translateDirectoryUserEvent(
          event: unknown,
          now: Date,
        ): Promise<{
          message: IdentityAdapterLifecycleCommandV1;
          receipt: IdentityAdapterReceiptV1;
        }>;
      };
      createIdentityAdapterHttpsDelivery: (config: {
        enabled?: boolean;
        receiverUrl: string;
        idToken: () => string;
        fetch: typeof fetch;
      }) => { receive(request: IdentityAdapterRequestV1): Promise<IdentityAdapterReceiptV1> };
    };

    describe('Cloud translator through exported HTTPS delivery into the Core receiver', () => {
      it('applies one directory event through the real exported translator and receiver, replays after reopen, and denies a tenant mismatch', async () => {
        const cloud = (await import(
          pathToFileURL(cloudEntry).href
        )) as unknown as CloudHostedIdentityModule;
        const { organization } = await seedOrganization('cross-repo');
        const trusted = makeTrusted(organization.id);
        const transport = transportFor([trusted]);
        const transaction = transactionFor([trusted]);
        const receiverUrl = 'https://core.example.test/identity-adapter/v1/receive';
        const fetchBridge: typeof fetch = async (url, init) => {
          const request = new Request(String(url), {
            method: init?.method ?? 'POST',
            headers: init?.headers,
            body: init?.body,
          });
          const result = await receiveWith(transport, transaction, request);
          if (!result.ok) return new Response('unavailable', { status: 503 });
          return new Response(JSON.stringify(result.receipt), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        };
        const delivery = cloud.createIdentityAdapterHttpsDelivery({
          enabled: true,
          receiverUrl,
          idToken: () => senderToken,
          fetch: fetchBridge,
        });
        const adapter = cloud.createIdentityAdapter({
          binding: trusted.binding,
          verifiedDomains: ['example.test'],
          delivery,
        });
        const event = {
          sourceEventId: 'evt-cross-repo-1',
          issuedAt,
          expiresAt,
          user: {
            subject: 'cross-repo-subject',
            email: 'Cross@Example.Test',
            displayName: 'Cross Repo Member',
          },
        };

        const translated = await adapter.translateDirectoryUserEvent(event, NOW);
        expect(translated.message).toMatchObject({
          kind: 'IdentityLifecycleCommandV1',
          commandId: 'evt-cross-repo-1',
          operation: {
            operation: 'membership.upsert',
            subject: 'cross-repo-subject',
            email: 'cross@example.test',
            role: 'member',
          },
        });
        expect(translated.receipt).toMatchObject({
          outcome: 'applied',
          replayed: false,
          requestId: 'evt-cross-repo-1',
        });
        const user = await prisma.user.findUniqueOrThrow({
          where: { email: 'cross@example.test' },
        });
        expect(user.emailVerified).toBe(false);
        const membership = await prisma.orgMember.findUniqueOrThrow({
          where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
        });
        expect(membership.role).toBe('member');
        expect(await prisma.identityDirectorySubject.count()).toBe(1);
        expect(await prisma.identityAdapterAudit.count()).toBe(1);
        expect(await prisma.identityAdapterReplay.count()).toBe(1);

        await prisma.$disconnect();
        prisma = new PrismaClient({ datasourceUrl: disposableUrl });
        await prisma.$connect();
        const reopenedTransport = transportFor([trusted]);
        const reopenedTransaction = transactionFor([trusted]);
        const reopenedBridge: typeof fetch = async (url, init) => {
          const request = new Request(String(url), {
            method: init?.method ?? 'POST',
            headers: init?.headers,
            body: init?.body,
          });
          const result = await receiveWith(reopenedTransport, reopenedTransaction, request);
          if (!result.ok) return new Response('unavailable', { status: 503 });
          return new Response(JSON.stringify(result.receipt), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        };
        const reopenedDelivery = cloud.createIdentityAdapterHttpsDelivery({
          enabled: true,
          receiverUrl,
          idToken: () => senderToken,
          fetch: reopenedBridge,
        });
        const reopenedAdapter = cloud.createIdentityAdapter({
          binding: trusted.binding,
          verifiedDomains: ['example.test'],
          delivery: reopenedDelivery,
        });
        const replayed = await reopenedAdapter.translateDirectoryUserEvent(event, NOW);
        expect(replayed.receipt).toEqual({ ...translated.receipt, replayed: true });
        expect(await prisma.user.count({ where: { email: 'cross@example.test' } })).toBe(1);
        expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(
          1,
        );
        expect(await prisma.identityAdapterAudit.count()).toBe(1);

        const attackerBinding = { ...trusted.binding, organizationId: 'org-other-tenant' };
        const attackerAdapter = cloud.createIdentityAdapter({
          binding: attackerBinding,
          verifiedDomains: ['example.test'],
          delivery: reopenedDelivery,
        });
        await expect(
          attackerAdapter.translateDirectoryUserEvent(
            { ...event, sourceEventId: 'evt-cross-repo-2' },
            NOW,
          ),
        ).rejects.toThrow();
        expect(await prisma.user.count({ where: { email: 'cross@example.test' } })).toBe(1);
        expect(await prisma.orgMember.count({ where: { organizationId: organization.id } })).toBe(
          1,
        );
      });
    });
  }
});
