/**
 * Prisma-backed catalog source for the remote-MCP egress allow-list seam
 * (`AllowListStore` in `apps/egress-gateway/src/allow-list.ts`).
 *
 * The store is deliberately narrow: it returns only usable HTTPS endpoint rows
 * so the allow-list never learns a wildcard or non-TLS host, and every database
 * failure yields an empty catalog (fail closed). Organization-scoped lookups
 * require both an enabled `OrgConnector` row and a live `Connection`; a missing
 * `OrgConnector` row denies use (FR-014a).
 */
import type { PrismaClient } from '../generated/prisma/index.js';

/** One `remote_mcp` connector endpoint row, structurally matching the allow-list. */
export type AllowListConnectorRow = { configTemplate: unknown };

/** Structural mirror of the gateway's `AllowListStore` seam. */
export type EgressAllowListStore = {
  listRemoteMcpConnectors(orgId?: string): Promise<ReadonlyArray<AllowListConnectorRow>>;
};

const REMOTE_MCP_INTEGRATION = 'remote_mcp';
const DEAD_CONNECTION_STATUSES = ['revoked', 'disabled'];

/** Mirrors pinned `isOrgConnectorEnabled`: a missing row denies use (FR-014a). */
export function isOrgConnectorEnabled(
  row: { enabled: boolean } | null | undefined,
): row is { enabled: true } {
  return row?.enabled === true;
}

/** Normalizes a connector's `configTemplate.url` to an HTTPS URL, or null. */
function remoteMcpEndpointUrl(configTemplate: unknown): string | null {
  const url = (configTemplate as { url?: unknown } | null | undefined)?.url;
  if (typeof url !== 'string' || url.trim() === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  // Embedded credentials are never part of the catalog contract; drop the row
  // instead of propagating them to the allow-list.
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname;
  if (!host || host === '.' || host.startsWith('.') || host.endsWith('.') || host.includes('*')) {
    return null;
  }
  return parsed.href;
}

/** Org-level `configOverride.url` replaces the connector endpoint when present. */
function orgOverride(configOverride: unknown): { hasUrl: boolean; url: unknown } {
  if (
    configOverride === null ||
    typeof configOverride !== 'object' ||
    Array.isArray(configOverride) ||
    !Object.prototype.hasOwnProperty.call(configOverride, 'url')
  ) {
    return { hasUrl: false, url: undefined };
  }
  return { hasUrl: true, url: (configOverride as { url?: unknown }).url };
}

function endpointRow(url: string | null): ReadonlyArray<AllowListConnectorRow> {
  return url === null ? [] : [{ configTemplate: { url } }];
}

export function createPrismaAllowListStore(prisma: PrismaClient): EgressAllowListStore {
  async function listRemoteMcpConnectors(
    orgId?: string,
  ): Promise<ReadonlyArray<AllowListConnectorRow>> {
    // An explicit but blank org id must never fall back to the global catalog.
    if (orgId !== undefined && (typeof orgId !== 'string' || orgId.trim() === '')) return [];
    try {
      if (orgId === undefined) {
        const rows = await prisma.connector.findMany({
          where: { integrationType: REMOTE_MCP_INTEGRATION },
          select: { configTemplate: true },
          orderBy: { key: 'asc' },
        });
        return rows.flatMap((row) => endpointRow(remoteMcpEndpointUrl(row.configTemplate)));
      }

      const rows = await prisma.connector.findMany({
        where: {
          integrationType: REMOTE_MCP_INTEGRATION,
          orgConnectors: { some: { organizationId: orgId, enabled: true } },
          connections: {
            some: {
              organizationId: orgId,
              status: { notIn: DEAD_CONNECTION_STATUSES },
              revokedAt: null,
            },
          },
        },
        select: {
          configTemplate: true,
          orgConnectors: {
            where: { organizationId: orgId },
            select: { enabled: true, configOverride: true },
            take: 1,
          },
        },
        orderBy: { key: 'asc' },
      });
      return rows.flatMap((row) => {
        const orgConnector = row.orgConnectors?.find((entry) => isOrgConnectorEnabled(entry));
        if (!orgConnector) return [];
        const override = orgOverride(orgConnector.configOverride);
        // A present override is authoritative: an invalid override URL drops the
        // connector instead of silently falling back to the platform endpoint.
        const source = override.hasUrl ? { url: override.url } : row.configTemplate;
        return endpointRow(remoteMcpEndpointUrl(source));
      });
    } catch {
      return [];
    }
  }

  return { listRemoteMcpConnectors };
}
