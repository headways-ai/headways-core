import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '../generated/prisma/index.js';
import {
  createPrismaAllowListStore,
  isOrgConnectorEnabled,
  type AllowListConnectorRow,
} from './egress-allow-list-store.js';

type FindManyArgs = {
  where?: Record<string, unknown>;
  select?: Record<string, unknown>;
  orderBy?: unknown;
};

type FakeRow = {
  configTemplate?: unknown;
  orgConnectors?: Array<{ enabled?: boolean; configOverride?: unknown }>;
};

function fakePrisma(rows: FakeRow[] | (() => Promise<FakeRow[]>)) {
  const calls: FindManyArgs[] = [];
  const connector = {
    findMany: async (args: FindManyArgs): Promise<FakeRow[]> => {
      calls.push(args);
      return typeof rows === 'function' ? rows() : rows;
    },
  };
  return { calls, client: { connector } as unknown as PrismaClient };
}

function hosts(rows: ReadonlyArray<AllowListConnectorRow>): string[] {
  return rows.map((row) => new URL((row.configTemplate as { url: string }).url).hostname);
}

describe('isOrgConnectorEnabled (FR-014a)', () => {
  it('treats a missing or disabled row as disabled', () => {
    expect(isOrgConnectorEnabled(null)).toBe(false);
    expect(isOrgConnectorEnabled(undefined)).toBe(false);
    expect(isOrgConnectorEnabled({ enabled: false })).toBe(false);
    expect(isOrgConnectorEnabled({ enabled: true })).toBe(true);
  });
});

describe('createPrismaAllowListStore', () => {
  it('lists the platform-wide remote_mcp catalog without org filters', async () => {
    const { calls, client } = fakePrisma([
      { configTemplate: { type: 'http', url: 'https://mcp.linear.app/sse' } },
      { configTemplate: { type: 'http', url: 'https://mcp.asana.com/v2/mcp' } },
      { configTemplate: { type: 'stdio' } },
      { configTemplate: { url: 'not a url' } },
      { configTemplate: null },
      { configTemplate: { url: 'https://mcp.example.com:8443/path' } },
    ]);
    const { listRemoteMcpConnectors } = createPrismaAllowListStore(client);

    const rows = await listRemoteMcpConnectors();

    expect(hosts(rows)).toEqual(['mcp.linear.app', 'mcp.asana.com', 'mcp.example.com']);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.where).toEqual({ integrationType: 'remote_mcp' });
    expect(call?.select).toEqual({ configTemplate: true });
    expect(call?.orderBy).toEqual({ key: 'asc' });
  });

  it('normalizes endpoints and never returns wildcard or non-HTTPS hosts', async () => {
    const { client } = fakePrisma([
      { configTemplate: { url: 'https://*/sse' } },
      { configTemplate: { url: 'https://*.evil.example/sse' } },
      { configTemplate: { url: 'https://evil.example*/sse' } },
      { configTemplate: { url: 'https://./sse' } },
      { configTemplate: { url: 'https://mcp.example.com./sse' } },
      { configTemplate: { url: 'http://mcp.plain.example/sse' } },
      { configTemplate: { url: 'mock://mcp.mock.example/sse' } },
      { configTemplate: { url: 'https://user:pass@mcp.creds.example/sse' } },
      { configTemplate: { url: '  HTTPS://MCP.Upper.Example/SSE  ' } },
      { configTemplate: { url: '' } },
      { configTemplate: { url: 42 } },
    ]);
    const store = createPrismaAllowListStore(client);

    const rows = await store.listRemoteMcpConnectors();

    expect(hosts(rows)).toEqual(['mcp.upper.example']);
    expect(
      rows.every((row) => typeof (row.configTemplate as { url?: unknown }).url === 'string'),
    ).toBe(true);
    expect(rows.some((row) => JSON.stringify(row).includes('*'))).toBe(false);
  });

  it('returns an empty catalog when every row is unusable', async () => {
    const { client } = fakePrisma([
      { configTemplate: { url: 'https://*/sse' } },
      { configTemplate: { url: 'http://plain.example/sse' } },
    ]);
    const store = createPrismaAllowListStore(client);

    expect(await store.listRemoteMcpConnectors()).toEqual([]);
  });

  it('scopes org lookups to enabled org connectors and live tenant connections', async () => {
    const { calls, client } = fakePrisma([
      {
        configTemplate: { url: 'https://mcp.linear.app/sse' },
        orgConnectors: [{ enabled: true, configOverride: null }],
      },
      {
        configTemplate: { url: 'https://mcp.asana.com/v2/mcp' },
        orgConnectors: [
          { enabled: true, configOverride: { url: 'https://mcp.asana-org.example/mcp' } },
        ],
      },
      {
        configTemplate: { url: 'https://mcp.disabled.example/sse' },
        orgConnectors: [{ enabled: false, configOverride: null }],
      },
      {
        configTemplate: { url: 'https://mcp.missing-row.example/sse' },
        orgConnectors: [],
      },
      {
        configTemplate: { url: 'https://mcp.null-override.example/sse' },
        orgConnectors: [{ enabled: true, configOverride: { clientId: 'client-id' } }],
      },
      {
        configTemplate: { url: 'https://mcp.bad-override.example/sse' },
        orgConnectors: [{ enabled: true, configOverride: { url: 'http://not-https.example/sse' } }],
      },
    ]);
    const store = createPrismaAllowListStore(client);

    const rows = await store.listRemoteMcpConnectors('org-a');

    expect(hosts(rows)).toEqual([
      'mcp.linear.app',
      'mcp.asana-org.example',
      'mcp.null-override.example',
    ]);
    expect(rows.some((row) => JSON.stringify(row).includes('mcp.asana.com'))).toBe(false);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.where).toEqual({
      integrationType: 'remote_mcp',
      orgConnectors: { some: { organizationId: 'org-a', enabled: true } },
      connections: {
        some: {
          organizationId: 'org-a',
          status: { notIn: ['revoked', 'disabled'] },
          revokedAt: null,
        },
      },
    });
    expect(call?.select).toMatchObject({
      configTemplate: true,
      orgConnectors: {
        where: { organizationId: 'org-a' },
        select: { enabled: true, configOverride: true },
        take: 1,
      },
    });
  });

  it('drops an org connector whose selected row is disabled or absent', async () => {
    const { client } = fakePrisma([
      {
        configTemplate: { url: 'https://mcp.disabled.example/sse' },
        orgConnectors: [{ enabled: false, configOverride: null }],
      },
      { configTemplate: { url: 'https://mcp.absent.example/sse' } },
      {
        configTemplate: { url: 'https://mcp.wildcard-override.example/sse' },
        orgConnectors: [{ enabled: true, configOverride: { url: 'https://*/sse' } }],
      },
    ]);
    const store = createPrismaAllowListStore(client);

    expect(await store.listRemoteMcpConnectors('org-a')).toEqual([]);
  });

  it('never falls back to the global catalog for a blank organization id', async () => {
    const { calls, client } = fakePrisma([
      { configTemplate: { url: 'https://mcp.linear.app/sse' } },
    ]);
    const store = createPrismaAllowListStore(client);

    expect(await store.listRemoteMcpConnectors('')).toEqual([]);
    expect(await store.listRemoteMcpConnectors('   ')).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('fails closed to an empty catalog when the catalog query throws', async () => {
    const failing = fakePrisma(async () => {
      throw new Error('database unavailable');
    });
    const store = createPrismaAllowListStore(failing.client);

    expect(await store.listRemoteMcpConnectors()).toEqual([]);
    expect(await store.listRemoteMcpConnectors('org-a')).toEqual([]);
    expect(failing.calls).toHaveLength(2);
  });

  it('exposes only the allow-list store method on the returned object', () => {
    const { client } = fakePrisma([]);
    const store = createPrismaAllowListStore(client);

    expect(Object.keys(store)).toEqual(['listRemoteMcpConnectors']);
    expect(typeof store.listRemoteMcpConnectors).toBe('function');
  });
});
