import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashBootstrapToken } from '../../packages/deployment-mode/src/index.js';
import {
  claimBootstrapOwner,
  PrismaClient,
  type PrismaClient as CorePrismaClient,
} from '../../packages/db/src/index.js';

const databaseUrl = process.env.CORE_DATABASE_BASELINE_URL;
const strictDatabaseRun = process.env.CORE_DATABASE_BASELINE_ACCEPTANCE === '1';

if (strictDatabaseRun && !databaseUrl) {
  throw new Error(
    'CORE_DATABASE_BASELINE_URL is required when CORE_DATABASE_BASELINE_ACCEPTANCE=1',
  );
}

const prismaRoot = new URL('../../packages/db/prisma/', import.meta.url);
const schema = readFileSync(new URL('schema.prisma', prismaRoot), 'utf8');
const migrationsRoot = new URL('migrations/', prismaRoot);

function prismaModel(name: string): string {
  const block = schema.match(new RegExp(`^model ${name} \\{[\\s\\S]*?^\\}`, 'm'));
  if (!block) throw new Error(`missing Prisma model ${name}`);
  return block[0];
}

describe('Core database shipping baseline', () => {
  it('contains local identity, organization, membership, and bootstrap models only', () => {
    for (const model of [
      'User',
      'Account',
      'Session',
      'Verification',
      'TwoFactor',
      'Passkey',
      'Organization',
      'OrgMember',
      'Invitation',
      'Installation',
      'BootstrapClaim',
    ]) {
      expect(() => prismaModel(model)).not.toThrow();
    }
    for (const excluded of [
      'isSuper',
      'viaSuper',
      'impersonatedBy',
      'planKey',
      'identitySource',
      'directoryUserId',
      'authorizationGeneration',
      'privilegeCleanupRequiredGeneration',
      'corporateReauthorizationRequired',
      'fundingPool',
      'providerCostUsd',
      'usageCreditChargeUsd',
    ]) {
      expect(schema).not.toMatch(new RegExp(`\\b${excluded}\\b`));
    }
    for (const model of [
      'Feedback',
      'FeedbackMetadataOutbox',
      'OrgSecret',
      'LlmBatchJob',
      'OrgAgentModel',
      'BillingSubscription',
      'EnterpriseIdentity',
      'HumanOrgProof',
      'ModelUsageEvent',
      'OrganizationFeatureConfiguration',
      'SessionOrgAuthorization',
    ]) {
      expect(schema).not.toMatch(new RegExp(`^model ${model} \\{`, 'm'));
    }
    expect(prismaModel('User')).not.toMatch(/\brole\b/);
    expect(prismaModel('Session')).not.toMatch(/\b(?:mfaState|mfaProvider|registrationMethod)\b/);
    expect(prismaModel('Session')).toContain('activeOrganizationId');
    expect(prismaModel('TwoFactor')).toContain('backupCodes');
    expect(prismaModel('Passkey')).toContain('credentialID');
    expect(prismaModel('Organization')).toContain('singleModeSlot');
    expect(prismaModel('OrgMember')).toMatch(
      /identityState\s+MembershipIdentityState\s+@default\(inactive\)/,
    );
    expect(schema).toContain('enum OrgRole {\n  owner\n  admin\n  member\n  viewer\n}');
  });

  it('ships a fresh-only explicit-mode chain with database-enforced cardinality', () => {
    const migrations = readdirSync(migrationsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(migrations).toEqual([
      '20261225000000_core_database_baseline',
      '20261226090000_installation_bootstrap_claims',
      '20261226140000_organization_cardinality_guard',
      '20261228120000_hosted_identity_adapter',
      '20261229090000_webhook_endpoint_deliveries',
      '20261231000000_core_connector_egress_catalog',
      '20261231060000_core_otel_export_config',
    ]);

    const installation = readFileSync(
      new URL('20261226090000_installation_bootstrap_claims/migration.sql', migrationsRoot),
      'utf8',
    );
    expect(installation).toContain('CREATE TABLE "installations"');
    expect(installation).not.toContain('INSERT INTO "installations"');
    expect(installation).not.toContain('WHERE EXISTS (SELECT 1 FROM "organizations")');
    expect(installation).toContain(
      'ADD CONSTRAINT "installations_singleton_true" CHECK ("singleton" = true)',
    );

    const cardinality = readFileSync(
      new URL('20261226140000_organization_cardinality_guard/migration.sql', migrationsRoot),
      'utf8',
    );
    expect(cardinality).toContain('CREATE UNIQUE INDEX "organizations_single_mode_slot_key"');
    expect(cardinality).toContain('NEW.single_mode_slot := true');
    expect(cardinality).toContain(
      'organization creation requires exactly one initialized installation',
    );
    expect(cardinality).toContain('IF installation_count <> 1 THEN');
    expect(cardinality).not.toContain('pg_advisory_xact_lock');

    const baseline = readFileSync(
      new URL('20261225000000_core_database_baseline/migration.sql', migrationsRoot),
      'utf8',
    );
    expect(baseline).toContain('CREATE TABLE "org_members"');
    expect(baseline).toContain(
      '"identity_state" "MembershipIdentityState" NOT NULL DEFAULT \'inactive\'',
    );
    for (const table of [
      'feedback',
      'feedback_notes',
      'org_secrets',
      'llm_batch_jobs',
      'org_agent_models',
      'billing_subscriptions',
      'enterprise_identities',
      'human_org_proofs',
      'model_usage_events',
      'organization_feature_configurations',
      'session_org_authorizations',
    ]) {
      expect(baseline).not.toContain(`CREATE TABLE "${table}"`);
    }
  });
});

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_baseline')
  ) {
    throw new Error(
      'CORE_DATABASE_BASELINE_URL must name an isolated loopback headways_core_baseline database',
    );
  }
  return value;
}

const runtimeDescribe = databaseUrl ? describe : describe.skip;
const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;

runtimeDescribe('fresh Core database bootstrap baseline', () => {
  let prisma: CorePrismaClient;

  async function clean() {
    await prisma.$transaction([
      prisma.bootstrapClaim.deleteMany(),
      prisma.orgMember.deleteMany(),
      prisma.invitation.deleteMany(),
      prisma.organization.deleteMany(),
      prisma.installation.deleteMany(),
      prisma.user.deleteMany(),
    ]);
  }

  async function createInstallation(mode: 'self_hosted' | 'managed_dedicated' | 'managed_shared') {
    return prisma.installation.create({
      data: {
        mode,
        releaseVersion: '0.0.0',
        schemaVersion: '2026.12.0',
        deploymentContractVersion: '1.0.0',
        controlPlaneContractVersion: mode === 'managed_shared' ? '1.0.0' : null,
        archiveFormatVersion: '1.0.0',
      },
    });
  }

  async function createProvisionedOrganization(ownerId: string, name: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId, slug: `${name.toLowerCase()}-${randomUUID()}`, name },
      });
    });
  }

  async function seedBootstrap(
    mode: 'self_hosted' | 'managed_dedicated' | 'managed_shared' = 'self_hosted',
  ) {
    const installation = await createInstallation(mode);
    const owner = await prisma.user.create({
      data: { email: `owner-${randomUUID()}@test.local`, name: 'Bootstrap Owner' },
    });
    const organization = await prisma.organization.create({
      data: { ownerId: owner.id, slug: `baseline-${randomUUID()}`, name: 'Bootstrap Org' },
    });
    const token = `bootstrap-${randomUUID()}`;
    const claim = await prisma.bootstrapClaim.create({
      data: {
        id: randomUUID(),
        installationId: installation.id,
        organizationId: organization.id,
        tokenHash: Buffer.from(hashBootstrapToken(token).slice('sha256:'.length), 'hex'),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        authorizedBy: 'operator',
      },
    });
    return { installation, owner, organization, token, claim };
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(clean);
  afterEach(clean);

  it('lets the owner redeem the first claim and creates one active owner membership', async () => {
    const { owner, organization, token, claim } = await seedBootstrap();

    const result = await claimBootstrapOwner(prisma, {
      claimId: claim.id,
      token,
      userId: owner.id,
    });

    expect(result).toEqual({
      ok: true,
      claimId: claim.id,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: false,
    });
    await expect(
      prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } }),
    ).resolves.toMatchObject({
      status: 'claimed',
      organizationId: organization.id,
      claimedByUserId: owner.id,
    });
    await expect(
      prisma.orgMember.findMany({ where: { organizationId: organization.id } }),
    ).resolves.toEqual([
      expect.objectContaining({
        organizationId: organization.id,
        userId: owner.id,
        role: 'owner',
        identityState: 'active',
        deletedAt: null,
      }),
    ]);
  });

  it('retries the same redeemed claim token for the same owner without duplicating authority', async () => {
    const { owner, organization, token, claim } = await seedBootstrap();
    const request = () =>
      claimBootstrapOwner(prisma, { claimId: claim.id, token, userId: owner.id });

    await expect(request()).resolves.toMatchObject({
      ok: true,
      claimId: claim.id,
      organizationId: organization.id,
      alreadyClaimed: false,
    });
    await expect(request()).resolves.toEqual({
      ok: true,
      claimId: claim.id,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: true,
    });

    await expect(
      prisma.bootstrapClaim.findMany({ where: { organizationId: organization.id } }),
    ).resolves.toHaveLength(1);
    await expect(
      prisma.orgMember.findMany({ where: { organizationId: organization.id } }),
    ).resolves.toHaveLength(1);
  });

  it('returns the same-owner receipt without restoring a demoted or inactivated membership', async () => {
    const { owner, organization, token, claim } = await seedBootstrap();
    const request = (userId = owner.id) =>
      claimBootstrapOwner(prisma, { claimId: claim.id, token, userId });

    await expect(request()).resolves.toMatchObject({ ok: true, alreadyClaimed: false });
    const claimed = await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } });
    const membership = await prisma.orgMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
    });
    const changed = await prisma.orgMember.update({
      where: { id: membership.id },
      data: { role: 'viewer', identityState: 'inactive' },
    });
    const other = await prisma.user.create({
      data: { email: `receipt-other-${randomUUID()}@test.local`, name: 'Receipt Other' },
    });

    await expect(request(other.id)).resolves.toEqual({
      ok: false,
      code: 'CLAIMED_BY_OTHER_USER',
    });
    await expect(request()).resolves.toEqual({
      ok: true,
      claimId: claim.id,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: true,
    });

    await expect(
      prisma.orgMember.findUniqueOrThrow({ where: { id: changed.id } }),
    ).resolves.toEqual(changed);
    await expect(
      prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } }),
    ).resolves.toEqual(claimed);
    await expect(
      prisma.orgMember.count({ where: { organizationId: organization.id } }),
    ).resolves.toBe(1);
  });

  it('returns the same-owner receipt without reviving a soft-deleted membership', async () => {
    const { owner, organization, token, claim } = await seedBootstrap();
    const request = () =>
      claimBootstrapOwner(prisma, { claimId: claim.id, token, userId: owner.id });

    await expect(request()).resolves.toMatchObject({ ok: true, alreadyClaimed: false });
    const claimed = await prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } });
    const membership = await prisma.orgMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
    });
    const changed = await prisma.orgMember.update({
      where: { id: membership.id },
      data: { deletedAt: new Date('2026-12-28T12:00:00.000Z') },
    });

    await expect(request()).resolves.toEqual({
      ok: true,
      claimId: claim.id,
      organizationId: organization.id,
      status: 'claimed',
      alreadyClaimed: true,
    });

    await expect(
      prisma.orgMember.findUniqueOrThrow({ where: { id: changed.id } }),
    ).resolves.toEqual(changed);
    await expect(
      prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } }),
    ).resolves.toEqual(claimed);
    await expect(
      prisma.orgMember.count({ where: { organizationId: organization.id } }),
    ).resolves.toBe(1);
  });

  it('rejects a wrong token and a different user without granting membership', async () => {
    const { owner, organization, token, claim } = await seedBootstrap();
    const other = await prisma.user.create({
      data: { email: `other-${randomUUID()}@test.local`, name: 'Other User' },
    });

    await expect(
      claimBootstrapOwner(prisma, { claimId: claim.id, token: 'wrong-token', userId: owner.id }),
    ).resolves.toEqual({ ok: false, code: 'INVALID_TOKEN' });
    await expect(
      prisma.orgMember.count({ where: { organizationId: organization.id } }),
    ).resolves.toBe(0);
    await expect(
      prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } }),
    ).resolves.toMatchObject({ status: 'pending', claimedByUserId: null });

    await expect(
      claimBootstrapOwner(prisma, { claimId: claim.id, token, userId: owner.id }),
    ).resolves.toMatchObject({ ok: true, alreadyClaimed: false });
    await expect(
      claimBootstrapOwner(prisma, { claimId: claim.id, token, userId: other.id }),
    ).resolves.toEqual({ ok: false, code: 'CLAIMED_BY_OTHER_USER' });

    await expect(
      prisma.orgMember.count({ where: { organizationId: organization.id, userId: other.id } }),
    ).resolves.toBe(0);
    await expect(
      prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } }),
    ).resolves.toMatchObject({ status: 'claimed', claimedByUserId: owner.id });
  });

  it('rejects a second organization in single-organization modes at the database boundary', async () => {
    for (const mode of ['self_hosted', 'managed_dedicated'] as const) {
      await clean();
      const { owner, organization } = await seedBootstrap(mode);

      await expect(
        prisma.organization.create({
          data: { ownerId: owner.id, slug: `second-${randomUUID()}`, name: 'Second Org' },
        }),
      ).rejects.toThrow(/single-organization mode/);
      await expect(prisma.organization.count()).resolves.toBe(1);
      await expect(
        prisma.organization.findUniqueOrThrow({ where: { id: organization.id } }),
      ).resolves.toMatchObject({ deletedAt: null });
    }
  });

  it('rejects a non-true singleton Installation at the database boundary', async () => {
    await expect(
      prisma.installation.create({
        data: {
          singleton: false,
          mode: 'self_hosted',
          releaseVersion: '0.0.0',
          schemaVersion: '2026.12.0',
          deploymentContractVersion: '1.0.0',
          controlPlaneContractVersion: null,
          archiveFormatVersion: '1.0.0',
        },
      }),
    ).rejects.toThrow(/installations_singleton_true|check constraint/i);
    await expect(prisma.installation.count()).resolves.toBe(0);
  });

  it('rejects a duplicate singleton Installation at the database boundary', async () => {
    await createInstallation('self_hosted');

    await expect(createInstallation('self_hosted')).rejects.toThrow(/unique constraint/i);
    await expect(prisma.installation.count()).resolves.toBe(1);
  });

  it('rejects organization creation before an installation is initialized', async () => {
    const owner = await prisma.user.create({
      data: { email: `uninitialized-${randomUUID()}@test.local`, name: 'Uninitialized Owner' },
    });

    await expect(
      prisma.organization.create({
        data: {
          ownerId: owner.id,
          slug: `uninitialized-${randomUUID()}`,
          name: 'Uninitialized Org',
        },
      }),
    ).rejects.toThrow(/install/i);
    await expect(prisma.organization.count()).resolves.toBe(0);
  });

  it('serializes concurrent direct organization creation in single-organization mode', async () => {
    await createInstallation('self_hosted');
    const owner = await prisma.user.create({
      data: { email: `concurrent-${randomUUID()}@test.local`, name: 'Concurrent Owner' },
    });
    let markCreated: () => void = () => {};
    const created = new Promise<void>((resolve) => {
      markCreated = resolve;
    });
    let release: () => void = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = prisma.$transaction(async (tx) => {
      await tx.organization.create({
        data: { ownerId: owner.id, slug: `concurrent-a-${randomUUID()}`, name: 'Concurrent A' },
      });
      markCreated();
      await hold;
    });
    await created;

    const second = prisma.organization
      .create({
        data: { ownerId: owner.id, slug: `concurrent-b-${randomUUID()}`, name: 'Concurrent B' },
      })
      .then(
        () => true,
        () => false,
      );
    await new Promise((resolve) => setTimeout(resolve, 250));
    release();
    await first;

    await expect(second).resolves.toBe(false);
    await expect(prisma.organization.count()).resolves.toBe(1);
  });

  it('requires the transaction-local provisioning capability for shared organizations', async () => {
    await createInstallation('managed_shared');
    const owner = await prisma.user.create({
      data: { email: `shared-${randomUUID()}@test.local`, name: 'Shared Owner' },
    });

    await expect(
      prisma.organization.create({
        data: { ownerId: owner.id, slug: `unprovisioned-${randomUUID()}`, name: 'Unprovisioned' },
      }),
    ).rejects.toThrow(/provisioning capability/);
    await expect(createProvisionedOrganization(owner.id, 'Provisioned')).resolves.toMatchObject({
      ownerId: owner.id,
      name: 'Provisioned',
    });
  });

  it('denies one organization owner redeeming another tenant claim in shared mode', async () => {
    const installation = await createInstallation('managed_shared');
    const ownerA = await prisma.user.create({
      data: { email: `owner-a-${randomUUID()}@test.local`, name: 'Owner A' },
    });
    const ownerB = await prisma.user.create({
      data: { email: `owner-b-${randomUUID()}@test.local`, name: 'Owner B' },
    });
    await createProvisionedOrganization(ownerA.id, 'Tenant A');
    const organizationB = await createProvisionedOrganization(ownerB.id, 'Tenant B');
    const token = `bootstrap-${randomUUID()}`;
    const claim = await prisma.bootstrapClaim.create({
      data: {
        installationId: installation.id,
        organizationId: organizationB.id,
        tokenHash: Buffer.from(hashBootstrapToken(token).slice('sha256:'.length), 'hex'),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        authorizedBy: 'operator',
      },
    });

    await expect(
      claimBootstrapOwner(prisma, { claimId: claim.id, token, userId: ownerA.id }),
    ).resolves.toEqual({ ok: false, code: 'NOT_AUTHORIZED_OWNER' });
    await expect(
      prisma.bootstrapClaim.findUniqueOrThrow({ where: { id: claim.id } }),
    ).resolves.toMatchObject({ status: 'pending', claimedByUserId: null });
    await expect(
      prisma.orgMember.count({ where: { organizationId: organizationB.id } }),
    ).resolves.toBe(0);

    await expect(
      claimBootstrapOwner(prisma, { claimId: claim.id, token, userId: ownerB.id }),
    ).resolves.toMatchObject({ ok: true, organizationId: organizationB.id });
    await expect(
      prisma.orgMember.findMany({ where: { organizationId: organizationB.id } }),
    ).resolves.toEqual([
      expect.objectContaining({
        userId: ownerB.id,
        role: 'owner',
        identityState: 'active',
      }),
    ]);
  });

  it('rejects unknown membership identity and role states instead of defaulting them', async () => {
    const { owner, organization, token, claim } = await seedBootstrap();
    await claimBootstrapOwner(prisma, { claimId: claim.id, token, userId: owner.id });
    const membership = await prisma.orgMember.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
    });

    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "org_members" SET "identity_state" = 'pending' WHERE "id" = '${membership.id}'`,
      ),
    ).rejects.toThrow(/invalid input value for enum/i);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE "org_members" SET "role" = 'superadmin' WHERE "id" = '${membership.id}'`,
      ),
    ).rejects.toThrow(/invalid input value for enum/i);
    await expect(
      prisma.orgMember.findUniqueOrThrow({ where: { id: membership.id } }),
    ).resolves.toMatchObject({ role: 'owner', identityState: 'active' });
  });
});
