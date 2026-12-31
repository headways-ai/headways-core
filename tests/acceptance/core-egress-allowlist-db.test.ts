import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PrismaClient,
  createPrismaAllowListStore,
  isOrgConnectorEnabled,
  type PrismaClient as CorePrismaClient,
} from '../../packages/db/src/index.js';
import {
  __resetAllowListCache,
  configureAllowListStore,
  getAllowedHosts,
  isHostAllowed,
  isTargetAllowed,
  STATIC_ALLOWED_HOSTS,
  type AllowListStore,
} from '../../apps/egress-gateway/src/allow-list.js';

const databaseUrl = process.env.CORE_EGRESS_ALLOWLIST_URL;
const strictDatabaseRun = process.env.CORE_EGRESS_ALLOWLIST_ACCEPTANCE === '1';

if (strictDatabaseRun && !databaseUrl) {
  throw new Error('CORE_EGRESS_ALLOWLIST_URL is required when CORE_EGRESS_ALLOWLIST_ACCEPTANCE=1');
}

const schema = readFileSync(
  new URL('../../packages/db/prisma/schema.prisma', import.meta.url),
  'utf8',
);
const migrationsRoot = new URL('../../packages/db/prisma/migrations/', import.meta.url);
const migrationName = '20261231000000_core_connector_egress_catalog';
const migrationSql = readFileSync(
  new URL(`${migrationName}/migration.sql`, migrationsRoot),
  'utf8',
);
const expectedMigrations = [
  '20261225000000_core_database_baseline',
  '20261226090000_installation_bootstrap_claims',
  '20261226140000_organization_cardinality_guard',
  '20261228120000_hosted_identity_adapter',
  '20261229090000_webhook_endpoint_deliveries',
  migrationName,
  '20261231060000_core_otel_export_config',
];
const EXCLUDED_TABLES = [
  'billing_subscriptions',
  'enterprise_identities',
  'feedback',
  'feedback_metadata_outbox',
  'feedback_notes',
  'human_org_proofs',
  'llm_batch_jobs',
  'model_usage_events',
  'org_agent_models',
  'org_secrets',
  'organization_feature_configurations',
  'session_org_authorizations',
];

function assertDisposableLocalTarget(value: string): string {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');
  if (
    url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !database.startsWith('headways_core_egress_allowlist')
  ) {
    throw new Error(
      'CORE_EGRESS_ALLOWLIST_URL must name an isolated loopback headways_core_egress_allowlist database',
    );
  }
  return value;
}

function prismaModel(name: string): string {
  const block = schema.match(new RegExp(`^model ${name} \\{[\\s\\S]*?^\\}`, 'm'));
  if (!block) throw new Error(`missing Prisma model ${name}`);
  return block[0];
}

const runtimeDescribe = databaseUrl ? describe : describe.skip;
const disposableUrl = databaseUrl ? assertDisposableLocalTarget(databaseUrl) : undefined;
const runtimeSuite = 'Core egress allow-list over disposable PostgreSQL';

describe('Core connector/egress catalog shipping schema', () => {
  it('ships additive Core Connector, OrgConnector and Connection models only', () => {
    const connector = prismaModel('Connector');
    expect(connector).toContain('@@map("connectors")');
    expect(connector).toContain('key String @unique');
    expect(connector).toContain('integrationType String @default("first_party")');
    expect(connector).toContain('configTemplate Json @default("{}")');
    expect(connector).toContain('orgConnectors OrgConnector[]');
    expect(connector).toContain('connections   Connection[]');

    const orgConnector = prismaModel('OrgConnector');
    expect(orgConnector).toContain('@@map("org_connectors")');
    expect(orgConnector).toContain('@@unique([organizationId, connectorKey])');
    expect(orgConnector).toContain('enabled Boolean @default(true)');
    expect(orgConnector).toContain('references: [id], onDelete: Cascade');
    expect(orgConnector).toContain('references: [key], onDelete: Cascade');
    expect(orgConnector).toContain('configOverride Json?');

    const connection = prismaModel('Connection');
    expect(connection).toContain('@@map("connections")');
    expect(connection).toContain(
      '@@unique([organizationId, connectorKey, identity, userId, instanceKey])',
    );
    expect(connection).toMatch(/organization\s+Organization\s+@relation/);
    expect(connection).toMatch(/connector\s+Connector\s+@relation/);
    expect(connection).toMatch(/user\s+User\?\s+@relation/);
    expect(connection).toContain('revokedAt DateTime?');

    const organization = prismaModel('Organization');
    expect(organization).toMatch(/orgConnectors\s+OrgConnector\[\]/);
    expect(organization).toMatch(/connections\s+Connection\[\]/);
    expect(prismaModel('User')).toMatch(/connections\s+Connection\[\]/);

    for (const model of [
      'BillingSubscription',
      'EnterpriseIdentity',
      'Feedback',
      'FeedbackMetadataOutbox',
      'HumanOrgProof',
      'LlmBatchJob',
      'ModelUsageEvent',
      'OrgAgentModel',
      'OrgSecret',
      'OrganizationFeatureConfiguration',
      'SessionOrgAuthorization',
    ]) {
      expect(schema).not.toMatch(new RegExp(`^model ${model} \\{`, 'm'));
    }
  });

  it('ships the exact sixth migration with tenant-scoped FKs and no excluded tables', () => {
    const migrations = readdirSync(migrationsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(migrations).toEqual(expectedMigrations);

    expect(migrationSql).toContain('CREATE TABLE "connectors"');
    expect(migrationSql).toContain('CREATE TABLE "org_connectors"');
    expect(migrationSql).toContain('CREATE TABLE "connections"');
    expect(migrationSql).toContain('"enabled" BOOLEAN NOT NULL DEFAULT true');
    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX "org_connectors_organization_id_connector_key_key"',
    );
    expect(migrationSql).toContain(
      'CREATE UNIQUE INDEX "connections_organization_id_connector_key_identity_user_id__key"',
    );
    expect(migrationSql).toContain('org_connectors_organization_id_fkey');
    expect(migrationSql).toContain('connections_organization_id_fkey');
    expect(migrationSql).toContain('REFERENCES "organizations"("id") ON DELETE CASCADE');
    expect(migrationSql).toContain('REFERENCES "connectors"("key") ON DELETE CASCADE');
    for (const table of EXCLUDED_TABLES) {
      expect(migrationSql).not.toContain(`CREATE TABLE "${table}"`);
    }
    expect(migrationSql).not.toContain('CREATE TABLE "connector_sources"');
  });

  it('pins missing OrgConnector rows as denied (FR-014a)', () => {
    expect(isOrgConnectorEnabled(null)).toBe(false);
    expect(isOrgConnectorEnabled(undefined)).toBe(false);
    expect(isOrgConnectorEnabled({ enabled: false })).toBe(false);
    expect(isOrgConnectorEnabled({ enabled: true })).toBe(true);
  });
});

runtimeDescribe(runtimeSuite, () => {
  let prisma: CorePrismaClient;

  async function clean() {
    await prisma.connection.deleteMany();
    await prisma.orgConnector.deleteMany();
    await prisma.connector.deleteMany();
    await prisma.webhookDelivery.deleteMany();
    await prisma.webhookEndpoint.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.orgMember.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.bootstrapClaim.deleteMany();
    await prisma.installation.deleteMany();
    await prisma.user.deleteMany();
  }

  async function createInstallation() {
    return prisma.installation.create({
      data: {
        mode: 'managed_shared',
        releaseVersion: '0.0.0',
        schemaVersion: '2026.12.0',
        deploymentContractVersion: '1.0.0',
        controlPlaneContractVersion: '1.0.0',
        archiveFormatVersion: '1.0.0',
      },
    });
  }

  async function createOrganization(label: string) {
    const owner = await prisma.user.create({
      data: { email: `egress-allowlist-${randomUUID()}@test.local`, name: 'Egress Owner' },
    });
    const organization = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('headways.organization_provisioning', 'on', true)`;
      return tx.organization.create({
        data: { ownerId: owner.id, slug: `egress-allowlist-${label}-${randomUUID()}`, name: label },
      });
    });
    return { organization, owner };
  }

  async function seedConnector(input: {
    key: string;
    integrationType?: 'remote_mcp' | 'local_mcp' | 'first_party';
    url?: string | null;
    status?: 'active' | 'mock_only' | 'deprecated';
  }) {
    return prisma.connector.create({
      data: {
        key: input.key,
        displayName: input.key,
        integrationType: input.integrationType ?? 'remote_mcp',
        configTemplate:
          input.url === undefined || input.url === null ? {} : { type: 'http', url: input.url },
        ...(input.status ? { status: input.status } : {}),
      },
    });
  }

  async function enableConnector(
    organizationId: string,
    connectorKey: string,
    options: { enabled?: boolean; configOverride?: unknown } = {},
  ) {
    return prisma.orgConnector.create({
      data: {
        organizationId,
        connectorKey,
        ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
        ...(options.configOverride === undefined ? {} : { configOverride: options.configOverride }),
      },
    });
  }

  async function connect(
    organizationId: string,
    connectorKey: string,
    options: { status?: string; revokedAt?: Date | null; userId?: string | null } = {},
  ) {
    return prisma.connection.create({
      data: {
        organizationId,
        connectorKey,
        ...(options.status === undefined ? {} : { status: options.status }),
        ...(options.revokedAt === undefined ? {} : { revokedAt: options.revokedAt }),
        ...(options.userId === undefined ? {} : { userId: options.userId }),
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: disposableUrl });
    await prisma.$connect();
  });

  afterAll(async () => {
    configureAllowListStore(null);
    __resetAllowListCache();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await clean();
    await createInstallation();
    __resetAllowListCache();
    configureAllowListStore(createPrismaAllowListStore(prisma));
  });

  afterEach(async () => {
    configureAllowListStore(null);
    __resetAllowListCache();
    await clean();
  });

  it('applies all six migrations and materializes the tenant-scoped catalog constraints', async () => {
    const applied = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL
      ORDER BY migration_name
    `;
    expect(applied.map((row) => row.migration_name)).toEqual(expectedMigrations);

    const foreignKeys = await prisma.$queryRaw<
      Array<{ conname: string; ref: string; deltype: string }>
    >`
      SELECT conname, confrelid::regclass::text AS ref, confdeltype::text AS deltype
      FROM pg_constraint
      WHERE contype = 'f' AND conrelid IN ('org_connectors'::regclass, 'connections'::regclass)
      ORDER BY conname
    `;
    expect(foreignKeys).toEqual([
      { conname: 'connections_connector_key_fkey', ref: 'connectors', deltype: 'c' },
      { conname: 'connections_organization_id_fkey', ref: 'organizations', deltype: 'c' },
      { conname: 'connections_user_id_fkey', ref: 'users', deltype: 'c' },
      { conname: 'org_connectors_connector_key_fkey', ref: 'connectors', deltype: 'c' },
      { conname: 'org_connectors_organization_id_fkey', ref: 'organizations', deltype: 'c' },
    ]);

    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename IN ('connectors', 'org_connectors', 'connections')
      ORDER BY indexname
    `;
    expect(indexes.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'connectors_key_key',
        'org_connectors_organization_id_connector_key_key',
        'connections_organization_id_connector_key_identity_user_id__key',
        'connections_organization_id_connector_key_identity_idx',
        'connections_organization_id_idx',
        'connections_user_id_organization_id_idx',
      ]),
    );

    const forbidden = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename IN (
        'billing_subscriptions', 'enterprise_identities', 'feedback', 'feedback_metadata_outbox',
        'feedback_notes', 'human_org_proofs', 'llm_batch_jobs', 'model_usage_events',
        'org_agent_models', 'org_secrets', 'organization_feature_configurations',
        'session_org_authorizations', 'connector_sources'
      )
      ORDER BY tablename
    `;
    expect(forbidden).toEqual([]);
  });

  it('allows seeded remote_mcp HTTPS hosts and denies disabled, unseeded and non-HTTPS hosts per organization', async () => {
    const { organization: orgA } = await createOrganization('catalog-a');
    const { organization: orgB } = await createOrganization('catalog-b');
    const { organization: orgC } = await createOrganization('catalog-c');

    await seedConnector({ key: 'linear', url: 'https://mcp.linear.app/sse' });
    await seedConnector({ key: 'asana', url: 'https://mcp.asana.com/v2/mcp' });
    await seedConnector({ key: 'notion', url: 'https://mcp.notion.example/sse' });
    await seedConnector({ key: 'disabled-mcp', url: 'https://mcp.disabled.example/sse' });
    await seedConnector({ key: 'revoked-conn', url: 'https://mcp.revoked.example/sse' });
    await seedConnector({ key: 'revoked-at-only', url: 'https://mcp.revoked-at.example/sse' });
    await seedConnector({ key: 'disabled-conn', url: 'https://mcp.disabled-conn.example/sse' });
    await seedConnector({
      key: 'first-party',
      integrationType: 'first_party',
      url: 'https://api.firstparty.example/v1',
    });
    await seedConnector({ key: 'local-mcp', integrationType: 'local_mcp', url: null });
    await seedConnector({ key: 'wildcard-star', url: 'https://*/sse' });
    await seedConnector({ key: 'wildcard-sub', url: 'https://*.evil.example/sse' });
    await seedConnector({ key: 'plain-http', url: 'http://mcp.plain.example/sse' });
    await seedConnector({ key: 'mock-only', url: 'mock://mcp.mock.example/sse' });

    // Organization A: linear is enabled (row default enabled=true); asana is
    // explicitly disabled even though a connection row exists.
    await enableConnector(orgA.id, 'linear');
    await enableConnector(orgA.id, 'asana', { enabled: false });
    await enableConnector(orgA.id, 'disabled-mcp', { enabled: false });
    await enableConnector(orgA.id, 'revoked-conn');
    await enableConnector(orgA.id, 'revoked-at-only');
    await enableConnector(orgA.id, 'disabled-conn');
    await enableConnector(orgA.id, 'first-party');
    await enableConnector(orgA.id, 'local-mcp');
    await enableConnector(orgA.id, 'wildcard-star');
    await enableConnector(orgA.id, 'wildcard-sub');
    await enableConnector(orgA.id, 'plain-http');
    await enableConnector(orgA.id, 'mock-only');

    await connect(orgA.id, 'linear');
    await connect(orgA.id, 'asana');
    await connect(orgA.id, 'disabled-mcp');
    await connect(orgA.id, 'revoked-conn', { status: 'revoked', revokedAt: new Date() });
    await connect(orgA.id, 'revoked-at-only', { revokedAt: new Date() });
    await connect(orgA.id, 'disabled-conn', { status: 'disabled' });
    await connect(orgA.id, 'first-party');
    await connect(orgA.id, 'local-mcp');
    await connect(orgA.id, 'wildcard-star');
    await connect(orgA.id, 'wildcard-sub');
    await connect(orgA.id, 'plain-http');
    await connect(orgA.id, 'mock-only');

    // Organization B: only asana is enabled + connected; linear belongs to A.
    await enableConnector(orgB.id, 'asana');
    await connect(orgB.id, 'asana');

    // Organization C: has a linear connection but no OrgConnector row at all.
    await connect(orgC.id, 'linear');

    const sandboxA = { sandboxId: 'sandbox-a', orgId: orgA.id };
    const sandboxB = { sandboxId: 'sandbox-b', orgId: orgB.id };
    const sandboxC = { sandboxId: 'sandbox-c', orgId: orgC.id };

    expect(await isHostAllowed('mcp.linear.app', sandboxA)).toBe(true);
    expect(await isTargetAllowed('mcp.linear.app', 443, sandboxA)).toBe(true);
    expect(await isTargetAllowed('mcp.linear.app', 8443, sandboxA)).toBe(false);
    expect(await isTargetAllowed('mcp.linear.app', 80, sandboxA)).toBe(false);

    // Disabled OrgConnector, revoked/disabled connections, unseeded connectors,
    // non-remote_mcp connectors and non-HTTPS endpoints all deny for org A.
    expect(await isHostAllowed('mcp.asana.com', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.disabled.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.notion.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.revoked.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.revoked-at.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.disabled-conn.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('api.firstparty.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.plain.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.mock.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('*', sandboxA)).toBe(false);
    expect(await isHostAllowed('*.evil.example', sandboxA)).toBe(false);

    // Tenant isolation: B reaches its enabled asana host, not A's linear host;
    // C has a connection but no OrgConnector row, so missing-row denial holds.
    expect(await isHostAllowed('mcp.asana.com', sandboxB)).toBe(true);
    expect(await isHostAllowed('mcp.linear.app', sandboxB)).toBe(false);
    expect(await isHostAllowed('mcp.notion.example', sandboxB)).toBe(false);
    expect(await isHostAllowed('mcp.linear.app', sandboxC)).toBe(false);

    // Static platform hosts remain reachable for every tenant.
    for (const host of STATIC_ALLOWED_HOSTS) {
      expect(await isHostAllowed(host, sandboxA), host).toBe(true);
      expect(await isTargetAllowed(host, 443, sandboxB), host).toBe(true);
    }

    // Without org context the store serves the platform-wide remote_mcp catalog.
    const globalHosts = await getAllowedHosts();
    expect(globalHosts.has('mcp.linear.app')).toBe(true);
    expect(globalHosts.has('mcp.asana.com')).toBe(true);
    expect(globalHosts.has('mcp.notion.example')).toBe(true);
    expect(globalHosts.has('mcp.disabled.example')).toBe(true);
    expect(globalHosts.has('mcp.plain.example')).toBe(false);
    expect(globalHosts.has('api.firstparty.example')).toBe(false);
    expect(globalHosts.has('mcp.mock.example')).toBe(false);
    expect(globalHosts.has('*')).toBe(false);
    expect(globalHosts.has('*.evil.example')).toBe(false);
    for (const host of STATIC_ALLOWED_HOSTS) expect(globalHosts.has(host)).toBe(true);
    expect(await isHostAllowed('mcp.linear.app')).toBe(true);
    expect(await isHostAllowed('*')).toBe(false);

    // The store itself never returns a wildcard endpoint row.
    const store = createPrismaAllowListStore(prisma);
    for (const rows of [
      await store.listRemoteMcpConnectors(),
      await store.listRemoteMcpConnectors(orgA.id),
      await store.listRemoteMcpConnectors(orgB.id),
    ]) {
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.some((row) => JSON.stringify(row).includes('*'))).toBe(false);
    }
    expect(await store.listRemoteMcpConnectors(orgA.id)).toEqual([
      { configTemplate: { url: 'https://mcp.linear.app/sse' } },
    ]);
  });

  it('honors org-level endpoint overrides without leaking the base host or falling back on invalid overrides', async () => {
    const { organization: orgA } = await createOrganization('override-a');
    const { organization: orgB } = await createOrganization('override-b');
    const { organization: orgC } = await createOrganization('override-c');

    await seedConnector({ key: 'override-mcp', url: 'https://mcp.base.example/sse' });
    await seedConnector({ key: 'bad-override', url: 'https://mcp.bad-base.example/sse' });

    await enableConnector(orgA.id, 'override-mcp', {
      configOverride: { url: 'https://mcp.override.example/sse' },
    });
    await connect(orgA.id, 'override-mcp');
    await enableConnector(orgB.id, 'override-mcp');
    await connect(orgB.id, 'override-mcp');
    await enableConnector(orgC.id, 'bad-override', {
      configOverride: { url: 'http://insecure.example/sse' },
    });
    await connect(orgC.id, 'bad-override');

    const sandboxA = { sandboxId: 'sandbox-a', orgId: orgA.id };
    const sandboxB = { sandboxId: 'sandbox-b', orgId: orgB.id };
    const sandboxC = { sandboxId: 'sandbox-c', orgId: orgC.id };

    expect(await isHostAllowed('mcp.override.example', sandboxA)).toBe(true);
    expect(await isHostAllowed('mcp.base.example', sandboxA)).toBe(false);
    expect(await isHostAllowed('mcp.base.example', sandboxB)).toBe(true);
    expect(await isHostAllowed('mcp.override.example', sandboxB)).toBe(false);
    // Invalid override drops the endpoint instead of falling back to the base URL.
    expect(await isHostAllowed('mcp.bad-base.example', sandboxC)).toBe(false);
    expect(await isHostAllowed('insecure.example', sandboxC)).toBe(false);

    const store = createPrismaAllowListStore(prisma);
    expect(await store.listRemoteMcpConnectors(orgA.id)).toEqual([
      { configTemplate: { url: 'https://mcp.override.example/sse' } },
    ]);
    expect(await store.listRemoteMcpConnectors(orgB.id)).toEqual([
      { configTemplate: { url: 'https://mcp.base.example/sse' } },
    ]);
    expect(await store.listRemoteMcpConnectors(orgC.id)).toEqual([]);
  });

  it('fails closed to static-only hosts when the catalog database errors', async () => {
    const { organization: orgA } = await createOrganization('fail-closed');
    await seedConnector({ key: 'linear', url: 'https://mcp.linear.app/sse' });
    await seedConnector({ key: 'notion', url: 'https://mcp.notion.example/sse' });
    await enableConnector(orgA.id, 'linear');
    await connect(orgA.id, 'linear');
    const sandboxA = { sandboxId: 'sandbox-a', orgId: orgA.id };

    expect(await isHostAllowed('mcp.linear.app', sandboxA)).toBe(true);
    expect(await isHostAllowed('mcp.notion.example')).toBe(true);

    __resetAllowListCache();
    await prisma.$executeRawUnsafe('ALTER TABLE "connectors" RENAME TO "connectors_offline"');
    try {
      await expect(prisma.connector.findMany()).rejects.toThrow();
      expect(await isHostAllowed('mcp.linear.app', sandboxA)).toBe(false);
      expect(await isHostAllowed('mcp.notion.example')).toBe(false);
      expect(await isTargetAllowed('mcp.linear.app', 443, sandboxA)).toBe(false);
      expect(await isHostAllowed('*', sandboxA)).toBe(false);
      expect(await getAllowedHosts()).toEqual(new Set(STATIC_ALLOWED_HOSTS));
      expect(await isHostAllowed('api.anthropic.com', sandboxA)).toBe(true);
      expect(await isTargetAllowed('api.anthropic.com', 443, sandboxA)).toBe(true);
      expect(await isHostAllowed('storage.googleapis.com', sandboxA)).toBe(true);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "connectors_offline" RENAME TO "connectors"');
      __resetAllowListCache();
    }

    // Recovery: once PostgreSQL is reachable again, catalog hosts return.
    expect(await isHostAllowed('mcp.linear.app', sandboxA)).toBe(true);
    expect(await isHostAllowed('mcp.notion.example')).toBe(true);
  });
});
