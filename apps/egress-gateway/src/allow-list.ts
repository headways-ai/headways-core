/**
 * Remote-MCP egress allow-list (RM15). The CONNECT proxy may only tunnel to hosts
 * that are either (a) a `remote_mcp` connector's endpoint in the catalog, (b) a
 * fixed platform host the pod legitimately needs (the local/dev Anthropic OAuth
 * path + GCS blobs), or (c) a catalog remote-MCP endpoint.
 *
 * Fail-closed: an empty/failed lookup allows ONLY the static platform hosts, never
 * "*". Static host lookups are cached briefly so a per-CONNECT call isn't a DB
 * round-trip; org-provider gating also caches the sandbox→org mapping.
 *
 * The catalog source is an injected `AllowListStore` seam: with no store
 * configured the allow-list stays at the static hosts, so this module runs
 * standalone without the connector tables and is ready to wire to Prisma later.
 */

/**
 * Platform hosts the agent pod reaches directly (over the same proxy, once the
 * NetworkPolicy closes the open 443 — RM17): the Anthropic API and GCS signed-URL
 * blob storage. Keep in sync with the agent-runner's real egress needs.
 */
// Vertex AI host for the `web_search` tool derives from VERTEX_LOCATION so the
// allow-list can't drift from the runner's URL (a region change in the runner's env
// would otherwise silently 403 every search).
const vertexLocation = process.env.VERTEX_LOCATION?.trim() || 'global';
const vertexHost =
  vertexLocation === 'global'
    ? 'aiplatform.googleapis.com'
    : `${vertexLocation}-aiplatform.googleapis.com`;

export const STATIC_ALLOWED_HOSTS = [
  'api.anthropic.com',
  'storage.googleapis.com',
  vertexHost,
] as const;

/** Only TLS egress is tunneled; everything else is refused. */
export const EGRESS_ALLOWED_PORT = 443;

const TTL_MS = 60_000;
let cache: { hosts: Set<string>; at: number } | null = null;
const orgCache = new Map<string, { hosts: Set<string>; at: number }>();

/** Hosts only orgs whose agent runtime runs on that provider may reach. Derived
 *  from the same map packages/db resolves base URLs from — a sandbox gets a host
 *  only when its org has a live `OrgAgentModel` row + key for that provider, so a
 *  prompt-injected pod in a platform-default org still has no exfiltration sink
 *  among the LLM gateways. */
export type SandboxIdentity = { sandboxId: string; orgId?: string } | null;

/** One `remote_mcp` connector row as returned by an `AllowListStore`. */
export type AllowListConnectorRow = { configTemplate: unknown };

/**
 * Catalog source seam. Without `orgId` it returns the platform-wide `remote_mcp`
 * connectors; with `orgId` it returns only connectors the organization has a
 * connection to. A throwing/failing store fails closed.
 */
export type AllowListStore = {
  listRemoteMcpConnectors(orgId?: string): Promise<ReadonlyArray<AllowListConnectorRow>>;
};

let allowListStore: AllowListStore | null = null;

/** Install the catalog source; `null` restores the static-only fail-closed default. */
export function configureAllowListStore(store: AllowListStore | null): void {
  allowListStore = store;
  cache = null;
  orgCache.clear();
}

/** Hostname of a `remote_mcp` connector's configTemplate.url, or null. */
function hostOf(configTemplate: unknown): string | null {
  const url = (configTemplate as { url?: string } | null)?.url;
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** The set of allowed hostnames (static local/dev hosts ∪ catalog remote-MCP hosts). */
export async function getAllowedHosts(nowMs: number = Date.now()): Promise<Set<string>> {
  if (cache && nowMs - cache.at < TTL_MS) return cache.hosts;
  const hosts = new Set<string>(STATIC_ALLOWED_HOSTS);
  if (allowListStore) {
    try {
      // Remote-MCP connectors = `integrationType='remote_mcp'` with an https endpoint.
      const rows = await allowListStore.listRemoteMcpConnectors();
      for (const r of rows) {
        const h = hostOf(r.configTemplate);
        if (h) hosts.add(h);
      }
    } catch {
      // Fail-closed: keep only the static hosts; a store blip must not open egress.
    }
  }
  cache = { hosts, at: nowMs };
  return hosts;
}

/**
 * Org-scoped remote-MCP hosts: only connectors the organization actually has a
 * connection to. A global catalog let any tenant's pod reach every other
 * tenant's configured MCP endpoint.
 */
async function getOrgAllowedHosts(orgId: string, nowMs: number): Promise<Set<string>> {
  const cached = orgCache.get(orgId);
  if (cached && nowMs - cached.at < TTL_MS) return cached.hosts;
  const hosts = new Set<string>();
  if (allowListStore) {
    try {
      const rows = await allowListStore.listRemoteMcpConnectors(orgId);
      for (const r of rows) {
        const h = hostOf(r.configTemplate);
        if (h) hosts.add(h);
      }
    } catch {
      // Fail closed: static hosts remain available, catalog hosts do not.
    }
  }
  orgCache.set(orgId, { hosts, at: nowMs });
  return hosts;
}

/**
 * True iff `host` (a bare hostname, no port) is reachable for the caller. Static
 * platform hosts are always allowed; catalog remote-MCP hosts require the
 * caller's organization to have a connection to that connector. With no org
 * context (dev / NetworkPolicy-only mode) the global catalog is used.
 */
export async function isHostAllowed(
  host: string,
  sandbox: SandboxIdentity = null,
): Promise<boolean> {
  // Unbound warm-pool slots may reach only the static platform hosts (model
  // egress + GCS) before a current run assignment exists — never a catalog
  // remote-MCP endpoint under a synthetic human identity.
  const sandboxId = sandbox?.sandboxId ?? '';
  if (/-slot-\d+$/.test(sandboxId) && !(STATIC_ALLOWED_HOSTS as readonly string[]).includes(host)) {
    return false;
  }
  const staticSet = new Set<string>(STATIC_ALLOWED_HOSTS);
  if (staticSet.has(host)) return true;
  if (sandbox?.orgId) {
    return (await getOrgAllowedHosts(sandbox.orgId, Date.now())).has(host);
  }
  return (await getAllowedHosts()).has(host);
}

/**
 * True iff the CONNECT target is reachable: TLS port 443 only, and the host must
 * pass `isHostAllowed` for the caller's sandbox/org context.
 */
export async function isTargetAllowed(
  host: string,
  port: number,
  sandbox: SandboxIdentity = null,
): Promise<boolean> {
  return port === EGRESS_ALLOWED_PORT && (await isHostAllowed(host, sandbox));
}

/** Test-only: drop the caches so a fresh lookup runs. Keeps the configured store. */
export function __resetAllowListCache(): void {
  cache = null;
  orgCache.clear();
}
