export type OwnershipDisposition = 'portable' | 'excluded' | 'rebuild';

export type ArchiveRecordSetCategory =
  | 'identities'
  | 'memberships'
  | 'content'
  | 'configuration'
  | 'runtime-history'
  | 'audit'
  | 'authorization';

export type PlatformRecordDisposition = 'exclude' | 'transform-to-org' | 'move-to-control-plane';

export type TenantModelOwnershipEntry = {
  readonly model: string;
  readonly table: string;
  readonly disposition: OwnershipDisposition;
  readonly category: ArchiveRecordSetCategory | null;
  readonly platformDisposition: PlatformRecordDisposition | null;
  readonly orgScopedField: string | null;
  readonly strippedFields: readonly string[];
  readonly reason: string;
};

/**
 * Authoritative ownership disposition registry for tenant and platform models.
 * Matches contracts/archive/v1/manifest.schema.json and the portable-archive contract.
 *
 * - portable: exported in records/<category>.jsonl (with strippedFields converted to secret refs)
 * - excluded: never exported or restored (live credentials, billing/debits, assignments, queued external actions)
 * - rebuild: derived views recomputed under the target installation's authority after restore
 */
export const ORG_OWNERSHIP_INVENTORY: readonly TenantModelOwnershipEntry[] = [
  // Core identity & membership models (schema.prisma)
  {
    model: 'User',
    table: 'users',
    disposition: 'portable',
    category: 'identities',
    platformDisposition: null,
    orgScopedField: null,
    strippedFields: [],
    reason: 'Users required by organization memberships are exported without credentials.',
  },
  {
    model: 'Account',
    table: 'accounts',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: null,
    strippedFields: ['accessToken', 'refreshToken', 'idToken', 'password'],
    reason: 'Contains OAuth tokens, provider secrets, and password hashes.',
  },
  {
    model: 'Session',
    table: 'sessions',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'activeOrganizationId',
    strippedFields: ['token'],
    reason: 'Live sessions and session tokens are never portable.',
  },
  {
    model: 'Verification',
    table: 'verifications',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: null,
    strippedFields: ['value'],
    reason: 'Ephemeral verification tokens are installation-local.',
  },
  {
    model: 'TwoFactor',
    table: 'two_factor',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: null,
    strippedFields: ['secret', 'backupCodes'],
    reason: 'Contains MFA secrets and recovery backup codes.',
  },
  {
    model: 'Passkey',
    table: 'passkeys',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: null,
    strippedFields: ['publicKey'],
    reason: 'Device-bound WebAuthn credentials belong to the source origin.',
  },
  {
    model: 'Organization',
    table: 'organizations',
    disposition: 'portable',
    category: 'identities',
    platformDisposition: null,
    orgScopedField: 'id',
    strippedFields: [],
    reason: 'Primary organization identity record.',
  },
  {
    model: 'OrgMember',
    table: 'org_members',
    disposition: 'portable',
    category: 'memberships',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Organization membership roster and roles.',
  },
  {
    model: 'Invitation',
    table: 'invitations',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'organizationId',
    strippedFields: ['tokenHash'],
    reason: 'Pending invitation tokens are live bearer links and must not be restored.',
  },
  {
    model: 'Installation',
    table: 'installations',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'move-to-control-plane',
    orgScopedField: null,
    strippedFields: [],
    reason: 'Installation singleton metadata is owned by the target installation.',
  },
  {
    model: 'BootstrapClaim',
    table: 'bootstrap_claims',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'organizationId',
    strippedFields: ['tokenHash'],
    reason: 'One-time bootstrap claim tokens are never portable.',
  },
  {
    model: 'IdentityDirectorySubject',
    table: 'identity_directory_subjects',
    disposition: 'portable',
    category: 'identities',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Organization-scoped directory subject mappings for identity reconciliation.',
  },
  {
    model: 'IdentityAdapterReplay',
    table: 'identity_adapter_replays',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Short-lived replay cache is installation-local.',
  },
  {
    model: 'IdentityAdapterAudit',
    table: 'identity_adapter_audits',
    disposition: 'portable',
    category: 'audit',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Organization-scoped identity adapter audit trail.',
  },
  {
    model: 'WebhookEndpoint',
    table: 'webhook_endpoints',
    disposition: 'portable',
    category: 'configuration',
    platformDisposition: null,
    orgScopedField: 'orgId',
    strippedFields: ['secretEncrypted'],
    reason: 'Webhook endpoint configuration is portable; signing secrets become secret references.',
  },
  {
    model: 'WebhookDelivery',
    table: 'webhook_deliveries',
    disposition: 'portable',
    category: 'runtime-history',
    platformDisposition: null,
    orgScopedField: 'orgId',
    strippedFields: ['claimToken'],
    reason: 'Historical webhook delivery records are retained without live claim tokens or queued retries.',
  },
  {
    model: 'Connector',
    table: 'connectors',
    disposition: 'portable',
    category: 'configuration',
    platformDisposition: 'transform-to-org',
    orgScopedField: null,
    strippedFields: [],
    reason: 'Connector catalog metadata referenced by org enablement is transformed to org-scoped descriptors.',
  },
  {
    model: 'OrgConnector',
    table: 'org_connectors',
    disposition: 'portable',
    category: 'configuration',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: ['clientSecret', 'apiKey', 'accessToken', 'refreshToken'],
    reason: 'Per-organization connector enablement (FR-014a) is portable without secret values.',
  },
  {
    model: 'Connection',
    table: 'connections',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Live authenticated connector links must be explicitly re-linked after restore.',
  },
  {
    model: 'OtelExportConfig',
    table: 'otel_export_configs',
    disposition: 'portable',
    category: 'configuration',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: ['headersEncrypted'],
    reason: 'OTEL export endpoint settings are portable; authentication headers become secret references.',
  },

  // Extended domain models governed by the portable archive contract
  {
    model: 'PolicyVersion',
    table: 'policy_versions',
    disposition: 'portable',
    category: 'configuration',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Versioned policy definitions must round-trip with stable IDs and versions.',
  },
  {
    model: 'PolicyPin',
    table: 'policy_pins',
    disposition: 'portable',
    category: 'configuration',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Policy pin records preserve approved policy bindings.',
  },
  {
    model: 'Team',
    table: 'teams',
    disposition: 'portable',
    category: 'memberships',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Organization teams and roster bindings.',
  },
  {
    model: 'Thread',
    table: 'threads',
    disposition: 'portable',
    category: 'content',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Customer-owned discussion threads.',
  },
  {
    model: 'Card',
    table: 'cards',
    disposition: 'portable',
    category: 'content',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Customer-owned workstream cards.',
  },
  {
    model: 'KnowledgeBase',
    table: 'knowledge_bases',
    disposition: 'portable',
    category: 'content',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Knowledge base metadata and structure.',
  },
  {
    model: 'SourceDocument',
    table: 'source_documents',
    disposition: 'portable',
    category: 'content',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Source document metadata and blob references.',
  },
  {
    model: 'FileBlob',
    table: 'file_blobs',
    disposition: 'portable',
    category: 'content',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Content-addressed file metadata pointing at blobs/sha256/<digest>.',
  },
  {
    model: 'ScheduleCursor',
    table: 'schedule_cursors',
    disposition: 'portable',
    category: 'runtime-history',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Schedule cursors are exported disarmed to prevent duplicate execution on restore.',
  },
  {
    model: 'WatchCursor',
    table: 'watch_cursors',
    disposition: 'portable',
    category: 'runtime-history',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Watch cursors are exported disarmed to prevent replay on restore.',
  },
  {
    model: 'OccurrenceReceipt',
    table: 'occurrence_receipts',
    disposition: 'portable',
    category: 'runtime-history',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Consumed occurrence receipts prevent repeating historical runs upon explicit re-arm.',
  },
  {
    model: 'EffectReceipt',
    table: 'effect_receipts',
    disposition: 'portable',
    category: 'runtime-history',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'External effect receipts prevent duplicate side effects upon restore.',
  },
  {
    model: 'AuditEvent',
    table: 'audit_events',
    disposition: 'portable',
    category: 'audit',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Immutable organization audit history.',
  },
  {
    model: 'AuthzRelationship',
    table: 'authz_relationships',
    disposition: 'portable',
    category: 'authorization',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Organization-scoped authorization relationships (SpiceDB tuples).',
  },
  {
    model: 'RevokedGrant',
    table: 'revoked_grants',
    disposition: 'portable',
    category: 'authorization',
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Revoked grant records are retained as read-only history so stale access cannot be re-enabled.',
  },

  // Explicitly excluded live authority, billing, and execution records
  {
    model: 'ShareLink',
    table: 'share_links',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'organizationId',
    strippedFields: ['token', 'tokenHash'],
    reason: 'Live share-link tokens grant unauthenticated access and must never be restored.',
  },
  {
    model: 'HostedBillingState',
    table: 'hosted_billing_state',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'move-to-control-plane',
    orgScopedField: 'organizationId',
    strippedFields: ['stripeCustomerId', 'stripeSubscriptionId'],
    reason: 'Hosted billing state and payment references are excluded from portable archives.',
  },
  {
    model: 'HostedCreditLedger',
    table: 'hosted_credit_ledger',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'move-to-control-plane',
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Hosted credit balances and debits are excluded so targets cannot silently debit another pool.',
  },
  {
    model: 'RunAssignment',
    table: 'run_assignments',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'organizationId',
    strippedFields: ['leaseToken'],
    reason: 'Live runner assignments and execution generations must not be restored.',
  },
  {
    model: 'QueuedExternalAction',
    table: 'queued_external_actions',
    disposition: 'excluded',
    category: null,
    platformDisposition: 'exclude',
    orgScopedField: 'organizationId',
    strippedFields: ['idempotencySecret'],
    reason: 'Queued external actions must be drained or terminalized before cutover and never restored.',
  },

  // Derived views rebuilt under target authority
  {
    model: 'DerivedKnowledgeGraph',
    table: 'derived_knowledge_graph',
    disposition: 'rebuild',
    category: null,
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Derived knowledge graph projections are rebuilt under the target installation authority.',
  },
  {
    model: 'DerivedInboxView',
    table: 'derived_inbox_views',
    disposition: 'rebuild',
    category: null,
    platformDisposition: null,
    orgScopedField: 'organizationId',
    strippedFields: [],
    reason: 'Derived inbox projections are rebuilt under the target installation authority.',
  },
];

const INVENTORY_BY_MODEL = new Map<string, TenantModelOwnershipEntry>();
for (const entry of ORG_OWNERSHIP_INVENTORY) {
  INVENTORY_BY_MODEL.set(entry.model, entry);
}

export function getOwnershipEntry(model: string): TenantModelOwnershipEntry | undefined {
  return INVENTORY_BY_MODEL.get(model);
}

export function classifyModelOwnership(model: string): OwnershipDisposition | 'unknown' {
  return INVENTORY_BY_MODEL.get(model)?.disposition ?? 'unknown';
}

export function listPortableModels(): readonly TenantModelOwnershipEntry[] {
  return ORG_OWNERSHIP_INVENTORY.filter((entry) => entry.disposition === 'portable');
}

export function listExcludedModels(): readonly TenantModelOwnershipEntry[] {
  return ORG_OWNERSHIP_INVENTORY.filter((entry) => entry.disposition === 'excluded');
}

export function listRebuildModels(): readonly TenantModelOwnershipEntry[] {
  return ORG_OWNERSHIP_INVENTORY.filter((entry) => entry.disposition === 'rebuild');
}

export type OwnershipCoverageReport = {
  readonly covered: readonly string[];
  readonly portable: readonly string[];
  readonly excluded: readonly string[];
  readonly rebuild: readonly string[];
  readonly unknown: readonly string[];
  readonly ambiguous: readonly string[];
};

export function reconcileOwnershipCoverage(
  models: readonly string[],
  ambiguousOverrides: readonly string[] = [],
): OwnershipCoverageReport {
  const ambiguousSet = new Set(ambiguousOverrides);
  const covered: string[] = [];
  const portable: string[] = [];
  const excluded: string[] = [];
  const rebuild: string[] = [];
  const unknown: string[] = [];
  const ambiguous: string[] = [];

  for (const model of [...new Set(models)].sort()) {
    if (ambiguousSet.has(model)) {
      ambiguous.push(model);
      continue;
    }
    const entry = INVENTORY_BY_MODEL.get(model);
    if (!entry) {
      unknown.push(model);
      continue;
    }
    covered.push(model);
    if (entry.disposition === 'portable') portable.push(model);
    else if (entry.disposition === 'excluded') excluded.push(model);
    else rebuild.push(model);
  }

  return { covered, portable, excluded, rebuild, unknown, ambiguous };
}
