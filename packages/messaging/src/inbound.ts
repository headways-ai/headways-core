/**
 * Trusted inbound acceptance input.
 *
 * The worker persists the normalized provider event in DBOS, then asks the API
 * to accept it. The API must never trust a caller-supplied prompt, actor or
 * target: it re-reads the durable workflow input and re-derives all three here,
 * checking that the workflow identity, provider, organization, binding and
 * source human agree before anything becomes a canonical prompt.
 */

import type { ActorProof, AdmittedMessage, MessagingProvider, TeamsSurface } from './contracts.js';
import { inboundWorkflowId, mentionRequiredForSurface } from './contracts.js';

export type NormalizedInbound = {
  provider: MessagingProvider;
  /** Slack app ID or Teams bot application ID. */
  appId: string;
  workspaceId: string;
  /** Teams only: the team containing the channel. */
  teamId?: string;
  channelId: string;
  /** Provider message ID: Slack ts or Teams activity ID. */
  externalMessageId: string;
  /** Native thread root; a fresh root uses its own message ID. */
  externalThreadId: string;
  organizationId: string;
  connectionId: string;
  bindingId: string;
  bindingVersion: number;
  admissionGeneration: string;
  author: { userId: string; externalUserId: string };
  proof: ActorProof;
  text: string;
  receivedAt: string;
  mentionsApp: boolean;
  /** Teams: channel turns need a mention every turn, personal ones never do. */
  surface: TeamsSurface;
  /** Teams: Bot Connector origin captured from the authenticated activity. */
  serviceUrl?: string;
  /** Teams: channel display name captured from the authenticated activity. */
  channelName?: string;
  /** Personal turns carry their resolved owner home instead of a binding. */
  personal: { workstreamId: string; routineId: string } | null;
};

export type InboundRejection =
  | 'wrong_workflow_name'
  | 'malformed_input'
  | 'workflow_identity_mismatch'
  | 'organization_mismatch'
  | 'provider_mismatch'
  | 'author_is_bot'
  | 'app_author'
  | 'missing_mention'
  | 'empty_text'
  | 'invalid_proof'
  | 'invalid_binding';

export type InboundValidation =
  | { ok: true; input: NormalizedInbound }
  | { ok: false; reason: InboundRejection };

export const INBOUND_WORKFLOW_NAMES = {
  slack: 'processSlackInbound',
  teams: 'processTeamsInbound',
} as const;

export const PERSONAL_INBOUND_WORKFLOW_NAMES = {
  slack: 'processSlackPersonalInbound',
  teams: 'processTeamsPersonalInbound',
} as const;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseActorProof(value: unknown): ActorProof | null {
  if (!value || typeof value !== 'object') return null;
  const proof = value as Record<string, unknown>;
  if (
    !isNonEmptyString(proof.proofId) ||
    !isNonEmptyString(proof.audience) ||
    !isNonEmptyString(proof.binding) ||
    !isNonEmptyString(proof.capturedAt) ||
    !isNonEmptyString(proof.membershipGeneration) ||
    !isNonEmptyString(proof.policyGeneration)
  ) {
    return null;
  }
  return {
    proofId: proof.proofId,
    audience: proof.audience,
    binding: proof.binding,
    capturedAt: proof.capturedAt,
    expiresAt: typeof proof.expiresAt === 'string' ? proof.expiresAt : null,
    membershipGeneration: proof.membershipGeneration,
    policyGeneration: proof.policyGeneration,
  };
}

/**
 * Validate a durable inbound workflow input for acceptance.
 *
 * `expectedOrganizationId` comes from the trusted internal caller, never from a
 * provider payload. A bot/app author, an unmentioned turn and any identity
 * disagreement are rejected before any content is read as a prompt.
 */
export function validateInboundAcceptance(args: {
  workflowId: string;
  workflowName: string;
  raw: unknown;
  expectedOrganizationId: string;
}): InboundValidation {
  const { raw } = args;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'malformed_input' };
  }
  const input = raw as Record<string, unknown>;
  const provider = input.provider;
  if (provider !== 'slack' && provider !== 'teams') {
    return { ok: false, reason: 'malformed_input' };
  }
  const surfaceValue = input.surface;
  if (surfaceValue !== undefined && surfaceValue !== 'channel' && surfaceValue !== 'personal') {
    return { ok: false, reason: 'malformed_input' };
  }
  const surface: TeamsSurface = surfaceValue === 'personal' ? 'personal' : 'channel';
  const expectedName =
    surface === 'personal'
      ? PERSONAL_INBOUND_WORKFLOW_NAMES[provider]
      : INBOUND_WORKFLOW_NAMES[provider];
  if (args.workflowName !== expectedName) {
    return { ok: false, reason: 'wrong_workflow_name' };
  }

  const appId = input.appId;
  const workspaceId = input.workspaceId;
  const teamId = input.teamId;
  const channelId = input.channelId;
  const externalMessageId = input.externalMessageId;
  if (
    !isNonEmptyString(appId) ||
    !isNonEmptyString(workspaceId) ||
    !isNonEmptyString(channelId) ||
    !isNonEmptyString(externalMessageId) ||
    // A private Teams conversation has no team; only channel turns carry one.
    (provider === 'teams' && surface === 'channel' && !isNonEmptyString(teamId))
  ) {
    return { ok: false, reason: 'malformed_input' };
  }

  const expectedWorkflowId = inboundWorkflowId({
    provider,
    appId,
    workspaceId,
    ...(provider === 'teams' ? { teamId: teamId as string } : {}),
    channelId,
    externalMessageId,
  });
  if (args.workflowId !== expectedWorkflowId) {
    return { ok: false, reason: 'workflow_identity_mismatch' };
  }

  if (input.organizationId !== args.expectedOrganizationId) {
    return { ok: false, reason: 'organization_mismatch' };
  }

  const isPersonal = surface === 'personal';

  if (!isNonEmptyString(input.connectionId)) {
    return { ok: false, reason: 'invalid_binding' };
  }

  // A private turn's target is re-derived from persisted configuration at
  // admission; any workstream/routine the worker names is ignored, not trusted.
  const personal: { workstreamId: string; routineId: string } | null = null;
  if (!isPersonal) {
    if (!isNonEmptyString(input.bindingId)) return { ok: false, reason: 'invalid_binding' };
    const bindingVersion = input.bindingVersion;
    if (
      typeof bindingVersion !== 'number' ||
      !Number.isInteger(bindingVersion) ||
      bindingVersion < 1
    ) {
      return { ok: false, reason: 'invalid_binding' };
    }
  }
  if (!isNonEmptyString(input.admissionGeneration)) {
    return { ok: false, reason: 'invalid_binding' };
  }

  const author = input.author;
  if (
    !author ||
    typeof author !== 'object' ||
    !isNonEmptyString((author as Record<string, unknown>).userId) ||
    !isNonEmptyString((author as Record<string, unknown>).externalUserId)
  ) {
    return { ok: false, reason: 'malformed_input' };
  }
  if (input.authorIsBot === true) return { ok: false, reason: 'author_is_bot' };
  if (input.authorIsApp === true) return { ok: false, reason: 'app_author' };

  if (mentionRequiredForSurface({ provider, surface }) && input.mentionsApp !== true) {
    return { ok: false, reason: 'missing_mention' };
  }
  if (!isNonEmptyString(input.text)) return { ok: false, reason: 'empty_text' };

  const proof = parseActorProof(input.proof);
  if (!proof) return { ok: false, reason: 'invalid_proof' };
  const audience = provider === 'teams' ? 'teams_messaging' : 'slack_messaging';
  if (proof.audience !== audience || !proof.binding.startsWith(`${provider}:`)) {
    return { ok: false, reason: 'invalid_proof' };
  }

  const threadId = isNonEmptyString(input.externalThreadId)
    ? input.externalThreadId
    : externalMessageId;

  return {
    ok: true,
    input: {
      provider,
      appId,
      workspaceId,
      ...(provider === 'teams' ? { teamId: teamId as string } : {}),
      channelId,
      externalMessageId,
      externalThreadId: threadId,
      organizationId: input.organizationId,
      connectionId: input.connectionId,
      bindingId: isPersonal ? '' : (input.bindingId as string),
      bindingVersion: isPersonal ? 1 : (input.bindingVersion as number),
      admissionGeneration: input.admissionGeneration,
      author: {
        userId: (author as { userId: string }).userId,
        externalUserId: (author as { externalUserId: string }).externalUserId,
      },
      proof,
      text: input.text,
      receivedAt: isNonEmptyString(input.receivedAt) ? input.receivedAt : new Date(0).toISOString(),
      mentionsApp: surface === 'personal' ? input.mentionsApp === true : true,
      surface,
      ...(typeof input.serviceUrl === 'string' && input.serviceUrl.startsWith('https://')
        ? { serviceUrl: input.serviceUrl }
        : {}),
      ...(typeof input.channelName === 'string' && input.channelName.trim()
        ? { channelName: input.channelName.trim() }
        : {}),
      personal,
    },
  };
}

/** Convert a validated durable input into the accepted-message command shape. */
export function toAdmittedMessage(input: NormalizedInbound): AdmittedMessage {
  return {
    organizationId: input.organizationId,
    provider: input.provider,
    connectionId: input.connectionId,
    bindingId: input.bindingId,
    bindingVersion: input.bindingVersion,
    admissionGeneration: input.admissionGeneration,
    route: {
      provider: input.provider,
      workspaceId: input.workspaceId,
      channelId: input.channelId,
      externalThreadId: input.externalThreadId,
      // A delivery cannot be sent without the captured installation identity.
      ...(input.provider === 'slack'
        ? {
            appId: input.appId,
            connectionId: input.connectionId,
            admissionGeneration: String(input.admissionGeneration),
          }
        : {}),
      ...(input.provider === 'teams'
        ? {
            botAppId: input.appId,
            teamId: input.teamId as string,
            ...(input.serviceUrl ? { serviceUrl: input.serviceUrl } : {}),
            ...(input.channelName ? { channelName: input.channelName } : {}),
          }
        : {}),
    },
    externalMessageId: input.externalMessageId,
    actor: {
      organizationId: input.organizationId,
      userId: input.author.userId,
      proof: input.proof,
    },
    prompt: { text: input.text, receivedAt: input.receivedAt },
    receivedAt: input.receivedAt,
  };
}

// ── Teams inbound allow-list ──────────────────────────────────────

/**
 * The only fields a Teams activity may contribute to a durable inbound record.
 * Everything else — raw entities, attachments, tokens, profile fields — is
 * discarded before persistence, not merely ignored downstream.
 */
export const TEAMS_INBOUND_ALLOWED_FIELDS = [
  'provider',
  'appId',
  'workspaceId',
  'teamId',
  'channelId',
  'externalMessageId',
  'externalThreadId',
  'organizationId',
  'connectionId',
  'bindingId',
  'bindingVersion',
  'admissionGeneration',
  'author',
  'proof',
  'text',
  'receivedAt',
  'mentionsApp',
  'surface',
  'serviceUrl',
  'channelName',
] as const;

const REQUIRED_TEAMS_INBOUND_FIELDS = [
  'provider',
  'appId',
  'workspaceId',
  'teamId',
  'channelId',
  'externalMessageId',
  'organizationId',
  'connectionId',
  'bindingId',
  'bindingVersion',
  'author',
  'proof',
  'text',
] as const;

export type TeamsInboundNormalization =
  | {
      ok: true;
      retained: Record<string, unknown>;
      /** Names only — never the discarded values. */
      discarded: string[];
    }
  | { ok: false; reason: 'malformed_input' | 'missing_field'; fields: string[] };

/** Strip markup and collapse whitespace, never re-order or reinterpret. */
export function normalizeInboundText(raw: string): string {
  return raw
    .replace(/<at[^>]*>[\s\S]*?<\/at>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8_000);
}

/**
 * Reduce a candidate inbound record to the allow-listed fields. A caller that
 * smuggles a raw provider payload cannot get it persisted by adding a key.
 */
export function normalizeTeamsInbound(raw: unknown): TeamsInboundNormalization {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'malformed_input', fields: [] };
  }
  const input = raw as Record<string, unknown>;
  const missing = REQUIRED_TEAMS_INBOUND_FIELDS.filter((field) => {
    const value = input[field];
    return typeof value === 'string'
      ? value.trim().length === 0
      : value === undefined || value === null;
  });
  if (missing.length > 0) {
    return { ok: false, reason: 'missing_field', fields: [...missing] };
  }
  if (typeof input.text !== 'string' || !normalizeInboundText(input.text)) {
    return { ok: false, reason: 'missing_field', fields: ['text'] };
  }

  const allowed = new Set<string>(TEAMS_INBOUND_ALLOWED_FIELDS);
  const discarded = Object.keys(input).filter((key) => !allowed.has(key));

  const author = input.author as Record<string, unknown>;
  const proof = input.proof as Record<string, unknown>;
  const retained: Record<string, unknown> = {
    provider: 'teams',
    appId: input.appId,
    workspaceId: input.workspaceId,
    teamId: input.teamId,
    channelId: input.channelId,
    externalMessageId: input.externalMessageId,
    externalThreadId: input.externalThreadId ?? input.externalMessageId,
    organizationId: input.organizationId,
    connectionId: input.connectionId,
    bindingId: input.bindingId,
    bindingVersion: input.bindingVersion,
    admissionGeneration: String(input.admissionGeneration ?? ''),
    // A proof is re-validated from the durable record; only its declared shape
    // survives, never a raw provider token.
    author: {
      userId: typeof author.userId === 'string' ? author.userId : '',
      externalUserId: typeof author.externalUserId === 'string' ? author.externalUserId : '',
    },
    proof: {
      proofId: typeof proof.proofId === 'string' ? proof.proofId : '',
      audience: typeof proof.audience === 'string' ? proof.audience : '',
      binding: typeof proof.binding === 'string' ? proof.binding : '',
      capturedAt: typeof proof.capturedAt === 'string' ? proof.capturedAt : '',
      expiresAt: typeof proof.expiresAt === 'string' ? proof.expiresAt : null,
      membershipGeneration: String(proof.membershipGeneration ?? ''),
      policyGeneration: String(proof.policyGeneration ?? ''),
    },
    text: normalizeInboundText(input.text),
    receivedAt: typeof input.receivedAt === 'string' ? input.receivedAt : new Date(0).toISOString(),
    mentionsApp: input.mentionsApp === true,
    surface: input.surface === 'personal' ? 'personal' : 'channel',
    ...(typeof input.serviceUrl === 'string' && input.serviceUrl.startsWith('https://')
      ? { serviceUrl: input.serviceUrl }
      : {}),
    ...(typeof input.channelName === 'string' && input.channelName.trim()
      ? { channelName: input.channelName.trim() }
      : {}),
  };
  return { ok: true, retained, discarded };
}

// ── Route re-derivation at acceptance ────────────────────────────

export type BindingIdentity = {
  provider: MessagingProvider;
  externalWorkspaceId: string;
  externalChannelId: string;
  enabled: boolean;
  version: number;
  retiredAt: string | null;
};

export type BindingIdentityRejection =
  | 'binding_missing'
  | 'binding_disabled'
  | 'provider_mismatch'
  | 'route_mismatch'
  | 'binding_version_ahead'
  | 'binding_version_stale';

/**
 * The durable input never authorizes a route by itself. The binding row is
 * re-read and must describe exactly the channel the input claims; a follow-up
 * admitted against an older version is allowed only when its thread already
 * exists.
 */
export function bindingMatchesInbound(
  input: NormalizedInbound,
  binding: BindingIdentity | null,
  context: { hasExistingThread: boolean },
): { ok: true } | { ok: false; reason: BindingIdentityRejection } {
  if (!binding) return { ok: false, reason: 'binding_missing' };
  if (binding.retiredAt !== null || !binding.enabled) {
    return { ok: false, reason: 'binding_disabled' };
  }
  if (binding.provider !== input.provider) return { ok: false, reason: 'provider_mismatch' };
  if (
    binding.externalWorkspaceId !== input.workspaceId ||
    binding.externalChannelId !== input.channelId
  ) {
    return { ok: false, reason: 'route_mismatch' };
  }
  if (input.bindingVersion > binding.version) {
    return { ok: false, reason: 'binding_version_ahead' };
  }
  if (input.bindingVersion < binding.version && !context.hasExistingThread) {
    return { ok: false, reason: 'binding_version_stale' };
  }
  return { ok: true };
}

// ── Personal-surface admission ────────────────────────────────────

export type PersonalAdmission =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'not_personal_surface'
        | 'organization_required'
        | 'unverified_identity'
        | 'member_left';
    };

/**
 * A private conversation is addressed to the bot by definition, so no mention is
 * required. What is required: the personal surface, an organization resolved from
 * the installation (not the member's first org), a verified identity link, and
 * current membership.
 */
export function admitPersonalTurn(input: {
  surface: TeamsSurface;
  mentionsApp: boolean;
  hasVerifiedLink: boolean;
  isMember: boolean;
  organizationId: string | null | undefined;
}): PersonalAdmission {
  if (input.surface !== 'personal') return { ok: false, reason: 'not_personal_surface' };
  if (!input.organizationId) return { ok: false, reason: 'organization_required' };
  if (!input.hasVerifiedLink) return { ok: false, reason: 'unverified_identity' };
  if (!input.isMember) return { ok: false, reason: 'member_left' };
  return { ok: true };
}
