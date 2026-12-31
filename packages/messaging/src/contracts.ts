/**
 * Provider-neutral contracts for workstream messaging. These types are the
 * seam between native intake (API), acceptance, the thin outbox and the workers'
 * senders. They deliberately contain no transport SDK and no credential field:
 * provider tokens never cross this boundary.
 */

export type MessagingProvider = 'slack' | 'teams';

/** Trusted business consumers of a connection; never caller-selected. */
export type MessagingConsumer = 'data_sync' | 'agent' | 'messaging';

/** Finite states of one external post. Not an execution scheduler. */
export type DeliveryStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'suppressed';

/** Deterministic outbox workflow ID: one delivery, one idempotency key. */
export const MESSAGE_OUT_WORKFLOW_ID = (deliveryId: string): string => `message-out:${deliveryId}`;

/** Fixed notices carry route/dedupe facts only — never prompt text or author. */
export type FixedNoticeKind =
  | 'slack_unbound_channel'
  | 'slack_empty_mention'
  | 'slack_link_required'
  | 'slack_link_expired'
  | 'slack_join_required'
  | 'slack_invite_required'
  | 'slack_private_required'
  | 'slack_check_dm'
  | 'teams_empty_mention'
  | 'teams_join_required'
  | 'teams_link_required'
  | 'teams_link_expired'
  | 'teams_invite_required'
  | 'teams_check_dm'
  | 'teams_identity_linked'
  | 'slack_workstream_access_required'
  | 'teams_workstream_access_required'
  | 'web_approval_handoff';

export type ActorProof = {
  proofId: string;
  audience: string;
  binding: string;
  capturedAt: string;
  expiresAt: string | null;
  /** BigInt membership/policy generations, serialized so JSON/DBOS stay lossless. */
  membershipGeneration: string;
  policyGeneration: string;
};

export type VerifiedActor = {
  organizationId: string;
  userId: string;
  proof: ActorProof;
};

/**
 * Exact native route of an external post. `serviceUrl`/`botAppId` appear only
 * for provider-native Teams traffic and must come from authenticated input or
 * setup — never from an arbitrary request URL.
 */
export type ChannelRoute = {
  provider: MessagingProvider;
  /** Slack workspace ID / Teams tenant ID. */
  workspaceId: string;
  channelId: string;
  /** Slack root ts / Teams root activity ID: the exact thread replies go to. */
  externalThreadId: string;
  botAppId?: string;
  /** Slack app and installation the route was captured from. */
  appId?: string;
  connectionId?: string;
  admissionGeneration?: string;
  /** Teams team (workspace-of-channels) ID; part of the native route. */
  teamId?: string;
  /** Display name from the provider, used for the bound-channel label. */
  channelName?: string;
  serviceUrl?: string;
  /** Teams 1:1 conversation: the captured conversation is its own address. */
  personal?: boolean;
  /**
   * A membership notice must open a 1:1 conversation with the sender instead of
   * posting its link into a shared channel.
   */
  deliverTo?: 'dm';
  dmTenantId?: string;
  dmMemberObjectId?: string;
  /** Slack user id a membership notice is delivered to privately. */
  dmSlackUserId?: string;
  /** Control link a membership notice points at; never inbound message text. */
  noticeUrl?: string;
};

export type NativeMessageIdentity = {
  provider: MessagingProvider;
  workspaceId: string;
  channelId: string;
  externalMessageId: string;
};

/** Canonical `provider|workspace|channel` channel identity (renames excluded). */
export function providerChannelKey(input: {
  provider: MessagingProvider;
  workspaceId: string;
  channelId: string;
}): string {
  return [input.provider, input.workspaceId, input.channelId].join('|');
}

/** Ingress workflow identity is the logical message identity, not a queue slot. */
export function inboundWorkflowId(input: {
  provider: MessagingProvider;
  appId: string;
  workspaceId: string;
  /** Teams only: the team containing the channel. */
  teamId?: string;
  channelId: string;
  externalMessageId: string;
}): string {
  if (input.provider === 'teams') {
    return [
      'teams-in',
      input.appId,
      input.workspaceId,
      input.teamId ?? '',
      input.channelId,
      input.externalMessageId,
    ].join(':');
  }
  return [
    'slack-in',
    input.appId,
    input.workspaceId,
    input.channelId,
    input.externalMessageId,
  ].join(':');
}

export type RenderedPost = {
  text: string;
  /** Deterministic part index/count; outbox rows persist one part each. */
  partIndex: number;
  partCount: number;
  /** Slack Block Kit layout; `text` stays as the notification fallback. */
  blocks?: Array<Record<string, unknown>>;
};

export type CanonicalAuthor =
  | { kind: 'human'; userId: string; displayName?: string }
  | { kind: 'assistant' };

export type CanonicalMessage = {
  author: CanonicalAuthor;
  body: unknown;
};

/**
 * A verified source message admitted for business processing. Produced only
 * after signature/JWT validation, every-turn mention, current enabled binding,
 * messaging consumer and original-human proof have passed.
 */
export type AdmittedMessage = {
  organizationId: string;
  provider: MessagingProvider;
  connectionId: string;
  bindingId: string;
  bindingVersion: number;
  /** Connection admission generation captured at the linearization point. */
  admissionGeneration: string;
  route: ChannelRoute;
  externalMessageId: string;
  actor: VerifiedActor;
  prompt: { text: string; receivedAt: string };
  receivedAt: string;
};

export type AcceptedMessageResult = {
  status: 'accepted';
  threadId: string;
  messageId: string;
  runId: string;
  /** True when the accepted prompt landed in an already-linked thread. */
  continuedThread: boolean;
  /** True when this call replayed a committed operation and created nothing. */
  replayed: boolean;
  /**
   * Set when acceptance also made the sender a collaborator on the target
   * workstream: a bound channel's membership is its access boundary.
   */
  grantedAccess?: { workstreamId: string };
};

export type RejectedMessageResult = {
  status: 'rejected' | 'ignored';
  reason: string;
};

export type NoticeQueuedResult = {
  status: 'notice_queued';
  deliveryId: string;
  notice: FixedNoticeKind;
};

export type AcceptanceResult = AcceptedMessageResult | RejectedMessageResult | NoticeQueuedResult;

// ── 021 Teams native messaging ──────────────────────────────────────────────

/** A bound channel needs a mention every turn; a private conversation never does. */
export const TEAMS_SURFACES = ['channel', 'personal'] as const;
export type TeamsSurface = (typeof TEAMS_SURFACES)[number];

export function teamsMentionRequired(surface: TeamsSurface): boolean {
  return surface === 'channel';
}

/** A bound channel requires a mention every turn; a private conversation never does. */
export function mentionRequiredForSurface(input: {
  provider: MessagingProvider;
  surface: TeamsSurface;
}): boolean {
  return input.surface === 'channel';
}

/** Verification evidence lifecycle; `verified` is not enablement. */
export const TEAMS_VERIFICATION_STATUSES = [
  'awaiting_root',
  'root_reply_pending',
  'awaiting_follow_up',
  'follow_up_reply_pending',
  'verified',
  'expired',
  'invalidated',
  'failed',
] as const;
export type TeamsVerificationStatus = (typeof TEAMS_VERIFICATION_STATUSES)[number];

export const TEAMS_VERIFICATION_TERMINAL: readonly TeamsVerificationStatus[] = [
  'verified',
  'expired',
  'invalidated',
  'failed',
];

/** A channel probe the administrator cannot finish inside this window expires. */
export const TEAMS_VERIFICATION_TTL_MS = 10 * 60 * 1000;

/** One outbound obligation is either an answer to a thread or a notification. */
export const MESSAGE_DELIVERY_KINDS = ['answer', 'notification'] as const;
export type MessageDeliveryKind = (typeof MESSAGE_DELIVERY_KINDS)[number];

/**
 * Documented proactive defaults. Administrators may lower them; no
 * caller may raise them.
 */
/** Built-in assistant identity (decision O-P1). */
export const TEAMS_ASSISTANT_ROUTINE_NAME = 'Headways Assistant';
export const TEAMS_ASSISTANT_ROUTINE_DESCRIPTION =
  'Built-in assistant for Microsoft Teams private conversations.';
export const TEAMS_ASSISTANT_SYSTEM_INSTRUCTION =
  'You are Headways in a private Microsoft Teams conversation. Answer the member using the workstreams they can already access. Never reveal another organization, another member, or a credential. If a document is needed and the member has not connected their own Microsoft account, say so and offer the connect step instead of guessing.';

export const TEAMS_RATE_LIMITS = {
  channelPerHour: 20,
  personPerHour: 5,
} as const;

export const TEAMS_BOT_ISSUER = 'https://api.botframework.com';
export const TEAMS_BOT_TOKEN_URL =
  'https://login.microsoftonline.com/botframework.com/oauth2/v2.0/token';
export const TEAMS_BOT_TOKEN_SCOPE = 'https://api.botframework.com/.default';
export const TEAMS_BOT_OPENID_METADATA_URL =
  'https://login.botframework.com/v1/.well-known/openid-configuration';
export const TEAMS_ACTIVITY_MAX_CLOCK_SKEW_SECONDS = 300;
export const TEAMS_ACTIVITY_RECEIVER_PATH = '/v1/connectors/teams/activities';
export const TEAMS_MESSAGING_PROOF_AUDIENCE = 'teams_messaging';

/** Canonical channel identity: the tenant is the container, the team is evidence. */
export function teamsChannelKey(input: { tenantId: string; channelId: string }): string {
  return ['teams', input.tenantId, input.channelId].join('|');
}

export function teamsConversationKey(input: {
  tenantId: string;
  teamId: string | null;
  channelId: string;
}): string {
  return ['teams', input.tenantId, input.teamId ?? 'personal', input.channelId].join('|');
}

/** Exactly one notification per (type, triggering event, target). */
export function teamsNotificationKey(input: {
  kind: string;
  eventId: string;
  targetKey: string;
}): string {
  return ['teams-notify', input.kind, input.eventId, input.targetKey].join(':');
}

/** Rate-limit window shared by the proactive path and the operator view. */
export function rateWindowStart(now: Date): Date {
  return new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
}
