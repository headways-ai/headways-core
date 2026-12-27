import { z } from 'zod';

/**
 * Per-run **capability manifest** (007 / research D21 / FR-044/FR-045) — the
 * description plane handed to a dispatched run so it knows which connector
 * operations it may invoke. Carries **no credential** (no `secret_ref`, no
 * token, no `connection_handle`) — purely descriptive. Filtered at dispatch by
 * enabled × `use`-grant × health (scope-ceiling filtering is a later refinement).
 *
 * Operation schemas are NOT inlined (`schemaRef` only): they're pulled on demand
 * via Tool Search so context stays ~constant as the catalog grows (FR-045).
 */

export const connectorOpClassSchema = z.enum([
  'read',
  'send',
  'create',
  'update',
  'delete',
  'upload',
  'generic',
]);
export type ConnectorOpClass = z.infer<typeof connectorOpClassSchema>;

/** Manifest health — the subset of `Connection.status` a run cares about. */
export const manifestConnectionStatusSchema = z.enum([
  'active',
  'enabled',
  'needs_relink',
  'error',
]);
export type ManifestConnectionStatus = z.infer<typeof manifestConnectionStatusSchema>;

export const manifestOperationSchema = z.object({
  providerAction: z.string(),
  actionClass: connectorOpClassSchema,
  description: z.string(),
  requiresApproval: z.boolean(),
  /** Opaque ref the run resolves on demand for the full I/O schema (FR-045). */
  schemaRef: z.string(),
});
export type ManifestOperation = z.infer<typeof manifestOperationSchema>;

/**
 * Remote-MCP descriptor (D22). Present for `kind=mcp` connectors whose tools
 * come from a vendor-hosted MCP server. The runner configures the SDK with this
 * endpoint and fetches the bearer token out of band; the token is NEVER in the
 * manifest (this stays credential-free).
 */
export const manifestRemoteMcpSchema = z.object({
  url: z.string(),
  transport: z.enum(['http', 'sse']).default('http'),
});
export type ManifestRemoteMcp = z.infer<typeof manifestRemoteMcpSchema>;

export const manifestConnectionSchema = z.object({
  connectorKey: z.string(),
  connectionId: z.string(),
  identity: z.enum(['personal', 'org']),
  status: manifestConnectionStatusSchema,
  /** Presentation only — never a secret. */
  inSourceIdentity: z.string().nullable().optional(),
  /**
   * Upstream instance host for multi-instance connectors (Salesforce's
   * `instance_url` host). Non-secret — the runner composes the request base from
   * it; the gateway checks the host allow-list.
   */
  instanceKey: z.string().optional(),
  /** Set for remote-MCP connectors; never set when `isMock` is true. */
  remoteMcp: manifestRemoteMcpSchema.optional(),
  /** Empty unless the connection is healthy (`active`); drives the JIT branch. */
  operations: z.array(manifestOperationSchema),
  /** True for a connection synthesized by connector mock mode. */
  isMock: z.boolean().optional(),
});
export type ManifestConnection = z.infer<typeof manifestConnectionSchema>;

/**
 * Something the run was asked to do that it will not do, and why.
 *
 * Organization runs continue with the connectors that are still usable by
 * decision, so an omission must be named here rather than inferred from a
 * missing tool.
 */
export const manifestNoticeSchema = z.object({
  kind: z.enum([
    'connection_unavailable',
    'connector_unconfigured',
    'duplicate_connector',
    'vendor_connector_unavailable',
  ]),
  connectionId: z.string().nullable().default(null),
  connectorKey: z.string().nullable().default(null),
  message: z.string(),
});
export type ManifestNotice = z.infer<typeof manifestNoticeSchema>;

export const capabilityManifestSchema = z.object({
  agentRunId: z.string(),
  connections: z.array(manifestConnectionSchema),
  notices: z.array(manifestNoticeSchema).optional(),
});
export type CapabilityManifest = z.infer<typeof capabilityManifestSchema>;
