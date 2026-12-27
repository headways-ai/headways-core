/**
 * Shared Slack app installation contracts (this feature).
 *
 * One Slack app per organization, shared by the `slack` (personal) and
 * `slack-org` (bot) variants, with independent tokens, enabled states and
 * authority. These schemas are the single source of truth for the installation
 * API, the gateway verification RPC and the two DBOS workflows, so the three
 * surfaces cannot drift on what a valid flow, proof or scope list is.
 */
import { z } from 'zod';

export const SLACK_APP_SOURCES = ['headways', 'byo'] as const;
export type SlackAppSource = (typeof SLACK_APP_SOURCES)[number];

export const SLACK_VARIANT_KEYS = ['slack', 'slack-org'] as const;
export type SlackVariantKey = (typeof SLACK_VARIANT_KEYS)[number];

const uuid = z.string().uuid();
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** Slack app ids are public; shape-check only, never a secret. */
const slackAppId = z.string().regex(/^A[A-Z0-9]{1,40}$/);

const slackClientId = z.string().min(1).max(256);

/** A provider permission name (`app_mentions:read`, `groups:read`, …). */
export const SLACK_SCOPE_PATTERN = /^[A-Za-z][A-Za-z0-9._:-]{0,254}$/;
export const SLACK_MAX_REQUESTED_SCOPES = 200;
export const slackScopeSchema = z.string().regex(SLACK_SCOPE_PATTERN);

/** `null` means "use the catalog defaults"; `[]` means "request nothing". */
export const slackRequestedScopesSchema = z
  .array(slackScopeSchema)
  .max(SLACK_MAX_REQUESTED_SCOPES)
  .nullable();

export const slackScopeCeilingSchema = z
  .object({ scopes: z.array(slackScopeSchema).max(SLACK_MAX_REQUESTED_SCOPES) })
  .nullable();

export type SlackRequestedScopes = z.infer<typeof slackRequestedScopesSchema>;

/**
 * Tagged proof context returned by the gateway. `receiverFingerprint` is the
 * SHA-256 of the trusted canonical absolute event URL, so a deployment-only
 * origin/mount change staleness-invalidates BYO proof without an org write.
 */
export const slackProofContextSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('headways'),
    deploymentRevision: uuid,
    receiverFingerprint: sha256Hex,
  }),
  z.object({
    source: z.literal('byo'),
    appRevision: uuid,
    receiverFingerprint: sha256Hex,
  }),
]);
export type SlackProofContext = z.infer<typeof slackProofContextSchema>;

export const slackEventVerificationSchema = z.object({
  revision: uuid,
  receiverFingerprint: sha256Hex,
  verifiedAt: z.string().min(1),
});
export type SlackEventVerification = z.infer<typeof slackEventVerificationSchema>;

/** True only when proof matches the *current* revision and receiver URL. */
export function slackEventProofIsCurrent(
  proof: SlackEventVerification | null | undefined,
  current: { revision: string | null | undefined; receiverFingerprint: string | null | undefined },
): boolean {
  if (!proof || !current.revision || !current.receiverFingerprint) return false;
  return (
    proof.revision === current.revision && proof.receiverFingerprint === current.receiverFingerprint
  );
}

export const SLACK_APP_ERRORS = [
  'INVALID_REQUEST',
  'INCOMPLETE_CLIENT_PAIR',
  'FORBIDDEN',
  'STALE_CONFIGURATION',
  'APP_REPLACEMENT_CONFIRMATION_REQUIRED',
  'CONFIGURATION_CONFLICT',
  'DEFAULT_APP_UNCONFIGURED',
  'SHARED_SLACK_APP_MANAGED',
  'MESSAGING_INSTALLATION_MANAGED',
  'NOT_FOUND',
] as const;
export type SlackAppErrorCode = (typeof SLACK_APP_ERRORS)[number];

/** Safe, allowlisted terminal/stage diagnostics shared by API and worker. */
export const SLACK_INSTALLATION_DIAGNOSTICS = [
  'INVALID_BOT_TOKEN',
  'APP_MISMATCH',
  'WORKSPACE_MISMATCH',
  'MISSING_SCOPES',
  'APP_IDENTITY_UNVERIFIABLE',
  'EVENT_ROUTE_UNVERIFIED',
  'UNSUPPORTED_TOKEN_ROTATION',
  'UNSUPPORTED_INSTALLATION_CONTEXT',
  'RESTART_REQUIRED',
  'STALE_CONFIGURATION',
  'ADMIN_AUTHORITY_LOST',
  'OAUTH_ACCESS_DENIED',
  'OAUTH_CALLBACK_FAILED',
  'OAUTH_EXPIRED',
  'IDENTITY_UNVERIFIABLE',
  'MEMBERSHIP_LOST',
  'CONNECTION_SUPERSEDED',
  'PROVIDER_UNAVAILABLE',
] as const;
export type SlackInstallationDiagnostic = (typeof SLACK_INSTALLATION_DIAGNOSTICS)[number];

export const slackDiagnosticSchema = z.enum(SLACK_INSTALLATION_DIAGNOSTICS);

export const slackAppPublicSchema = z.object({
  source: z.enum(SLACK_APP_SOURCES),
  revision: uuid,
  appId: z.string().nullable(),
  clientId: z.string().nullable(),
  hasClientSecret: z.boolean(),
  hasSigningSecret: z.boolean(),
  eventRequestUrl: z.string().nullable(),
  eventVerification: z.enum(['pending', 'verified', 'stale']),
});
export type SlackAppPublic = z.infer<typeof slackAppPublicSchema>;

export const slackVariantPublicSchema = z.object({
  connectorKey: z.enum(SLACK_VARIANT_KEYS),
  enabled: z.boolean(),
  revision: z.string().nullable(),
  requestedScopes: z.array(z.string()).nullable(),
  effectiveScopes: z.array(z.string()),
  grantedScopes: z.array(z.string()),
  runtimeAllowedScopes: z.array(z.string()),
  scopeCeiling: z.array(z.string()).nullable(),
  missingCapabilities: z.array(z.string()),
  needsConsent: z.array(z.string()),
});
export type SlackVariantPublic = z.infer<typeof slackVariantPublicSchema>;

export const SLACK_BOT_FLOW_STATUSES = [
  'issued',
  'pending_exchange',
  'exchanging',
  'validated',
  'awaiting_events',
  'restart_required',
  'failed',
  'expired',
] as const;
export type SlackBotFlowStatus = (typeof SLACK_BOT_FLOW_STATUSES)[number];

/**
 * Bot installation flow stored in `Connection.oauthFlow`. A generation is
 * serialized as a decimal string: JSON has no bigint and Prisma's Decimal
 * round-trip would silently lose precision.
 */
export const slackBotFlowSchema = z.object({
  version: z.literal(1),
  kind: z.literal('slack_bot_install'),
  flowId: uuid,
  clientRequestId: uuid,
  mode: z.enum(['oauth', 'manual']),
  flowStatus: z.enum(SLACK_BOT_FLOW_STATUSES),
  organizationId: z.string().min(1),
  connectionId: z.string().min(1),
  connectorKey: z.literal('slack-org'),
  identity: z.literal('org'),
  appSource: z.enum(SLACK_APP_SOURCES),
  // Absent for a deployment-managed app that has no per-organization revision.
  appRevision: uuid.nullable(),
  appId: z.string().nullable(),
  clientId: z.string().nullable(),
  appClientSecretRef: z.string().nullable(),
  defaultDeploymentRevision: uuid.nullable(),
  requestedScopes: z.array(slackScopeSchema).max(SLACK_MAX_REQUESTED_SCOPES),
  expectedWorkspaceId: z.string().nullable(),
  replaceConnectionId: z.string().nullable(),
  exchangeSecretRef: z.string().nullable(),
  candidateSecretRef: z.string().nullable(),
  initiatingAdminId: z.string().min(1),
  admissionGeneration: z.string().regex(/^\d+$/),
  issuedAt: z.string().min(1),
  expiresAt: z.string().min(1),
  diagnostic: slackDiagnosticSchema.nullable(),
});
export type SlackBotFlow = z.infer<typeof slackBotFlowSchema>;

export const SLACK_PERSONAL_FLOW_STATUSES = [
  'issued',
  'pending_exchange',
  'exchanging',
  'validated',
  'finalizing',
  'completed',
  'restart_required',
  'failed',
  'expired',
  'cancelled',
] as const;
export type SlackPersonalFlowStatus = (typeof SLACK_PERSONAL_FLOW_STATUSES)[number];

export const slackPersonalFlowSchema = z.object({
  version: z.literal(1),
  kind: z.literal('slack_personal_oauth'),
  flowId: uuid,
  clientRequestId: uuid,
  organizationId: z.string().min(1),
  userId: z.string().min(1),
  connectionId: z.string().min(1),
  connectorKey: z.literal('slack'),
  identity: z.literal('personal'),
  flowStatus: z.enum(SLACK_PERSONAL_FLOW_STATUSES),
  issuedAt: z.string().min(1),
  expiresAt: z.string().min(1),
  appSource: z.enum(SLACK_APP_SOURCES),
  appRevision: uuid,
  clientId: z.string().nullable(),
  expectedAppId: z.string().nullable(),
  appClientSecretRef: z.string().nullable(),
  defaultDeploymentRevision: uuid.nullable(),
  redirectUri: z.string().min(1),
  requestedScopes: z.array(slackScopeSchema).max(SLACK_MAX_REQUESTED_SCOPES),
  returnTo: z.string().nullable(),
  returnPath: z.string().nullable(),
  orgSlug: z.string().nullable(),
  bindNonce: z.string().nullable(),
  exchangeSecretRef: z.string().nullable(),
  candidateSecretRef: z.string().nullable(),
  exchangeClaimedAt: z.string().nullable(),
  exchangeDeadlineAt: z.string().nullable(),
  validatedIdentity: z
    .object({
      appId: z.string().nullable(),
      clientId: z.string().nullable(),
      workspaceId: z.string().min(1),
      externalUserId: z.string().min(1),
      grantedScopes: z.array(z.string()),
      refreshable: z.boolean(),
      expiresAt: z.string().nullable(),
    })
    .nullable(),
  diagnostic: slackDiagnosticSchema.nullable(),
  completedAt: z.string().nullable(),
});
export type SlackPersonalFlow = z.infer<typeof slackPersonalFlowSchema>;

/** Parses a stored flow, tolerating the legacy untyped value as "absent". */
export function parseSlackBotFlow(raw: unknown): SlackBotFlow | null {
  const parsed = slackBotFlowSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function parseSlackPersonalFlow(raw: unknown): SlackPersonalFlow | null {
  const parsed = slackPersonalFlowSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** The only durable workflow input either installer may carry: three ids. */
export const slackInstallationWorkflowRequestSchema = z.object({
  version: z.literal(1),
  organizationId: z.string().min(1),
  connectionId: z.string().min(1),
  flowId: uuid,
});
export type SlackInstallationWorkflowRequest = z.infer<
  typeof slackInstallationWorkflowRequestSchema
>;

export const SLACK_PERSONAL_OUTCOMES = [
  'validated',
  'completed',
  'restart_required',
  'failed',
  'expired',
  'cancelled',
] as const;
export type SlackPersonalOutcome = (typeof SLACK_PERSONAL_OUTCOMES)[number];

export const slackPersonalOAuthResultSchema = z.object({
  version: z.literal(1),
  organizationId: z.string().min(1),
  connectionId: z.string().min(1),
  flowId: uuid,
  outcome: z.enum(SLACK_PERSONAL_OUTCOMES),
  diagnostic: slackDiagnosticSchema.optional(),
});
export type SlackPersonalOAuthResult = z.infer<typeof slackPersonalOAuthResultSchema>;

export const slackPersonalFlowStatusSchema = z.object({
  version: z.literal(1),
  connectionId: z.string().min(1),
  flowId: uuid,
  status: z.enum(['pending', 'completed', 'restart_required', 'failed', 'expired', 'cancelled']),
  stage: z.enum(['exchange', 'finalize', 'done']),
  expiresAt: z.string().min(1),
  diagnostic: slackDiagnosticSchema.optional(),
  grantedScopes: z.array(z.string()).optional(),
  redirectPath: z.string().optional(),
});
export type SlackPersonalFlowStatusDto = z.infer<typeof slackPersonalFlowStatusSchema>;

/** Bounded gateway verification RPC. Body cap is on raw decoded bytes. */
export const SLACK_VERIFY_MAX_BODY_BYTES = 1024 * 1024;
export const SLACK_VERIFY_MAX_TIMESTAMP_CHARS = 12;
export const SLACK_VERIFY_SUPPORTED_BODY_BASE64_CHARS =
  Math.ceil(SLACK_VERIFY_MAX_BODY_BYTES / 3) * 4;

export const slackVerifyRequestSchema = z.object({
  routeSelector: z.string().min(1).max(200),
  rawBodyBase64: z.string().min(1).max(SLACK_VERIFY_SUPPORTED_BODY_BASE64_CHARS),
  timestamp: z.string().regex(/^\d{1,12}$/),
  signature: z.string().regex(/^v0=[0-9a-f]{64}$/),
  requestId: z.string().min(1).max(200),
});
export type SlackVerifyRequest = z.infer<typeof slackVerifyRequestSchema>;

export const slackVerifyResponseSchema = z.object({
  verified: z.literal(true),
  bodySha256: sha256Hex,
  configurationRevision: z.string().min(1),
  proofContext: slackProofContextSchema,
  ownerOrganizationId: z.string().optional(),
  type: z.string().min(1),
  appId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  challenge: z.string().max(1024).optional(),
});
export type SlackVerifyResponse = z.infer<typeof slackVerifyResponseSchema>;

/** Five-minute Slack replay window, expressed for both receiver and gateway. */
export const SLACK_SIGNATURE_TOLERANCE_SECONDS = 300;

export function slackSignatureWithinTolerance(
  timestamp: string,
  nowMs: number = Date.now(),
): boolean {
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  const skew = Math.abs(Math.floor(nowMs / 1000) - seconds);
  return skew <= SLACK_SIGNATURE_TOLERANCE_SECONDS;
}

export { slackAppId, slackClientId, sha256Hex, uuid };
