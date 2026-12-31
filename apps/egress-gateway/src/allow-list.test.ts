import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetAllowListCache,
  configureAllowListStore,
  EGRESS_ALLOWED_PORT,
  getAllowedHosts,
  isHostAllowed,
  isTargetAllowed,
  STATIC_ALLOWED_HOSTS,
  type AllowListConnectorRow,
  type AllowListStore,
} from './allow-list.js';

// Pin the module-load default so ambient VERTEX_LOCATION cannot change the static list.
const ORIGINAL_VERTEX_LOCATION = vi.hoisted(() => {
  const previous = process.env.VERTEX_LOCATION;
  delete process.env.VERTEX_LOCATION;
  return previous;
});

const STATIC_HOSTS = new Set<string>(STATIC_ALLOWED_HOSTS);

function createStore(impl: (orgId?: string) => Promise<ReadonlyArray<AllowListConnectorRow>>): {
  store: AllowListStore;
  calls: Array<string | undefined>;
} {
  const calls: Array<string | undefined> = [];
  const store: AllowListStore = {
    listRemoteMcpConnectors: async (orgId) => {
      calls.push(orgId);
      return impl(orgId);
    },
  };
  return { store, calls };
}

beforeEach(() => {
  configureAllowListStore(null);
  __resetAllowListCache();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  if (ORIGINAL_VERTEX_LOCATION === undefined) delete process.env.VERTEX_LOCATION;
  else process.env.VERTEX_LOCATION = ORIGINAL_VERTEX_LOCATION;
});

describe('allow-list (RM15)', () => {
  it('defaults to the pinned static platform hosts when no store is configured', async () => {
    expect(STATIC_ALLOWED_HOSTS).toEqual([
      'api.anthropic.com',
      'storage.googleapis.com',
      'aiplatform.googleapis.com',
    ]);
    const hosts = await getAllowedHosts();
    expect(hosts).toEqual(STATIC_HOSTS);
    expect(hosts.has('*')).toBe(false);
    expect(hosts.has('attacker.com')).toBe(false);
    expect(await isHostAllowed('api.anthropic.com')).toBe(true);
    expect(await isHostAllowed('mcp.linear.app')).toBe(false);
    expect(await isHostAllowed('attacker.com')).toBe(false);
  });

  it('unions the static hosts with remote-MCP catalog endpoints', async () => {
    const { store } = createStore(async () => [
      { configTemplate: { type: 'http', url: 'https://mcp.linear.app/sse' } },
      { configTemplate: { type: 'http', url: 'https://mcp.asana.com/v2/mcp' } },
      { configTemplate: { type: 'stdio' } }, // local/stdio MCP — no url
      { configTemplate: { url: 'not a url' } },
      { configTemplate: null },
      { configTemplate: { url: 'https://mcp.example.com:8443/path' } },
    ]);
    configureAllowListStore(store);

    const hosts = await getAllowedHosts(0);
    expect(hosts.has('mcp.linear.app')).toBe(true);
    expect(hosts.has('mcp.asana.com')).toBe(true);
    expect(hosts.has('mcp.example.com')).toBe(true);
    for (const h of STATIC_ALLOWED_HOSTS) expect(hosts.has(h)).toBe(true);
    expect(hosts.has('attacker.com')).toBe(false);
    expect(hosts.size).toBe(STATIC_ALLOWED_HOSTS.length + 3);
  });

  it('allows only the static hosts when the catalog is empty', async () => {
    const { store, calls } = createStore(async () => []);
    configureAllowListStore(store);

    const hosts = await getAllowedHosts(0);
    expect(hosts).toEqual(STATIC_HOSTS);
    expect(hosts.has('*')).toBe(false);
    expect(calls).toEqual([undefined]);
  });

  it('fails closed to the static hosts when the catalog lookup throws', async () => {
    const { store } = createStore(async () => {
      throw new Error('db down');
    });
    configureAllowListStore(store);

    const hosts = await getAllowedHosts();
    expect(hosts).toEqual(STATIC_HOSTS);
    expect(hosts.has('mcp.linear.app')).toBe(false);
    expect(hosts.has('api.anthropic.com')).toBe(true); // never opens to "*"
    expect(hosts.has('openrouter.ai')).toBe(false); // not a static host anymore
    expect(await isHostAllowed('mcp.linear.app')).toBe(false);
  });

  it('fails closed when the store returns a malformed result', async () => {
    const { store } = createStore(async () => null as unknown as AllowListConnectorRow[]);
    configureAllowListStore(store);

    expect(await getAllowedHosts()).toEqual(STATIC_HOSTS);
  });

  it('caches catalog hosts for 60 seconds and re-reads after the TTL', async () => {
    let rows: AllowListConnectorRow[] = [{ configTemplate: { url: 'https://mcp.linear.app/sse' } }];
    const { store, calls } = createStore(async () => rows);
    configureAllowListStore(store);

    expect((await getAllowedHosts(0)).has('mcp.linear.app')).toBe(true);
    rows = [];
    expect((await getAllowedHosts(59_999)).has('mcp.linear.app')).toBe(true);
    expect(calls).toHaveLength(1);
    expect((await getAllowedHosts(60_000)).has('mcp.linear.app')).toBe(false);
    expect(calls).toHaveLength(2);
    expect((await getAllowedHosts(60_001)).has('mcp.linear.app')).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('caches a failed lookup as static-only for the TTL and recovers after it expires', async () => {
    let fail = true;
    const { store, calls } = createStore(async () => {
      if (fail) throw new Error('db blip');
      return [{ configTemplate: { url: 'https://mcp.linear.app/sse' } }];
    });
    configureAllowListStore(store);

    expect((await getAllowedHosts(0)).has('mcp.linear.app')).toBe(false);
    fail = false;
    expect((await getAllowedHosts(59_999)).has('mcp.linear.app')).toBe(false);
    expect(calls).toHaveLength(1);
    expect((await getAllowedHosts(60_000)).has('mcp.linear.app')).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('allows only static hosts when no catalog cache entry is valid and the store is absent', async () => {
    const { store } = createStore(async () => [
      { configTemplate: { url: 'https://mcp.linear.app/sse' } },
    ]);
    configureAllowListStore(store);
    expect((await getAllowedHosts(0)).has('mcp.linear.app')).toBe(true);
    configureAllowListStore(null);
    expect((await getAllowedHosts(1)).has('mcp.linear.app')).toBe(false);
  });

  it('platform-catalog hosts are allowed without any org context', async () => {
    expect(await isHostAllowed('api.anthropic.com')).toBe(true);
    const { store, calls } = createStore(async (orgId) =>
      orgId === undefined ? [{ configTemplate: { url: 'https://mcp.linear.app/sse' } }] : [],
    );
    configureAllowListStore(store);
    expect(await isHostAllowed('mcp.linear.app')).toBe(true);
    expect(await isHostAllowed('mcp.linear.app', { sandboxId: 'sandbox-x' })).toBe(true);
    expect(calls).toEqual([undefined]);
  });

  it('scopes catalog hosts to the caller organization when org context is present', async () => {
    const { store, calls } = createStore(async (orgId) =>
      orgId === 'org-a' ? [{ configTemplate: { url: 'https://mcp.linear.app/sse' } }] : [],
    );
    configureAllowListStore(store);

    expect(await isHostAllowed('mcp.linear.app', { sandboxId: 'sandbox-x', orgId: 'org-a' })).toBe(
      true,
    );
    expect(calls).toEqual(['org-a']);
    expect(await isHostAllowed('mcp.linear.app', { sandboxId: 'sandbox-x', orgId: 'org-b' })).toBe(
      false,
    );
    expect(calls).toEqual(['org-a', 'org-b']);
    // Static platform hosts never need the catalog.
    expect(
      await isHostAllowed('api.anthropic.com', { sandboxId: 'sandbox-x', orgId: 'org-a' }),
    ).toBe(true);
    expect(calls).toEqual(['org-a', 'org-b']);
  });

  it('caches org-scoped catalog hosts per organization for the TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    let rows: AllowListConnectorRow[] = [{ configTemplate: { url: 'https://mcp.linear.app/sse' } }];
    const { store, calls } = createStore(async (orgId) => (orgId === 'org-a' ? rows : []));
    configureAllowListStore(store);

    const sandbox = { sandboxId: 'sandbox-x', orgId: 'org-a' };
    expect(await isHostAllowed('mcp.linear.app', sandbox)).toBe(true);
    rows = [];
    vi.setSystemTime(1_000_000 + 59_999);
    expect(await isHostAllowed('mcp.linear.app', sandbox)).toBe(true);
    expect(calls).toHaveLength(1);
    vi.setSystemTime(1_000_000 + 60_000);
    expect(await isHostAllowed('mcp.linear.app', sandbox)).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('fails closed for org-scoped catalog hosts when the store throws', async () => {
    const { store } = createStore(async () => {
      throw new Error('db down');
    });
    configureAllowListStore(store);

    expect(await isHostAllowed('mcp.linear.app', { sandboxId: 'sandbox-x', orgId: 'org-a' })).toBe(
      false,
    );
    expect(
      await isHostAllowed('api.anthropic.com', { sandboxId: 'sandbox-x', orgId: 'org-a' }),
    ).toBe(true);
  });

  it('restricts unbound warm-pool slot sandboxes to static platform hosts', async () => {
    const { store, calls } = createStore(async () => [
      { configTemplate: { url: 'https://mcp.linear.app/sse' } },
    ]);
    configureAllowListStore(store);

    expect(
      await isHostAllowed('mcp.linear.app', { sandboxId: 'pool-abc-slot-3', orgId: 'org-a' }),
    ).toBe(false);
    expect(await isHostAllowed('mcp.linear.app', { sandboxId: 'pool-abc-slot-0' })).toBe(false);
    expect(await isHostAllowed('api.anthropic.com', { sandboxId: 'pool-abc-slot-3' })).toBe(true);
    expect(calls).toHaveLength(0);
    // A sandbox whose id merely contains "slot" is not a warm-pool slot.
    expect(await isHostAllowed('mcp.linear.app', { sandboxId: 'slot-3-extra' })).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('keeps provider hosts closed because model traffic uses the API gateway', async () => {
    expect(await isHostAllowed('openrouter.ai')).toBe(false);
    expect(await isHostAllowed('ollama.com', { sandboxId: 'sandbox-x' })).toBe(false);
    expect(await isHostAllowed('inference.baseten.co', { sandboxId: 'sandbox-x' })).toBe(false);
  });

  it('clears cached catalog hosts when the store is reconfigured and restores static-only on null', async () => {
    const first = createStore(async () => [
      { configTemplate: { url: 'https://mcp.linear.app/sse' } },
    ]);
    configureAllowListStore(first.store);
    expect((await getAllowedHosts(0)).has('mcp.linear.app')).toBe(true);

    const second = createStore(async () => [
      { configTemplate: { url: 'https://mcp.asana.com/v2/mcp' } },
    ]);
    configureAllowListStore(second.store);
    const hosts = await getAllowedHosts(0);
    expect(hosts.has('mcp.linear.app')).toBe(false);
    expect(hosts.has('mcp.asana.com')).toBe(true);

    configureAllowListStore(null);
    expect(await getAllowedHosts(0)).toEqual(STATIC_HOSTS);
  });

  it('drops cached host sets on __resetAllowListCache without unconfiguring the store', async () => {
    let rows: AllowListConnectorRow[] = [{ configTemplate: { url: 'https://mcp.linear.app/sse' } }];
    const { store, calls } = createStore(async () => rows);
    configureAllowListStore(store);

    expect((await getAllowedHosts(0)).has('mcp.linear.app')).toBe(true);
    rows = [];
    expect((await getAllowedHosts(1)).has('mcp.linear.app')).toBe(true);
    __resetAllowListCache();
    expect((await getAllowedHosts(2)).has('mcp.linear.app')).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('pins the TLS-only tunnel port and rejects other ports before any catalog lookup', async () => {
    const { store, calls } = createStore(async () => [
      { configTemplate: { url: 'https://mcp.linear.app/sse' } },
    ]);
    configureAllowListStore(store);

    expect(EGRESS_ALLOWED_PORT).toBe(443);
    for (const port of [80, 8080, 8443, 0, -1, NaN, 443.5]) {
      expect(await isTargetAllowed('mcp.linear.app', port), String(port)).toBe(false);
    }
    expect(calls).toHaveLength(0);
    expect(await isTargetAllowed('mcp.linear.app', 443)).toBe(true);
    expect(calls).toEqual([undefined]);
    expect(await isTargetAllowed('api.anthropic.com', 443)).toBe(true);
    expect(await isTargetAllowed('evil.test', 443)).toBe(false);
  });

  it('derives the Vertex AI host from VERTEX_LOCATION at module load', async () => {
    vi.resetModules();
    process.env.VERTEX_LOCATION = '  us-central1  ';
    try {
      const regional = await import('./allow-list.js');
      expect(regional.STATIC_ALLOWED_HOSTS).toEqual([
        'api.anthropic.com',
        'storage.googleapis.com',
        'us-central1-aiplatform.googleapis.com',
      ]);
    } finally {
      delete process.env.VERTEX_LOCATION;
      vi.resetModules();
    }

    process.env.VERTEX_LOCATION = '   ';
    try {
      const blank = await import('./allow-list.js');
      expect(blank.STATIC_ALLOWED_HOSTS).toEqual([
        'api.anthropic.com',
        'storage.googleapis.com',
        'aiplatform.googleapis.com',
      ]);
    } finally {
      delete process.env.VERTEX_LOCATION;
      vi.resetModules();
    }
  });
});
