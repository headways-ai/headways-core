/**
 * Provider-neutral binding and verification state machine.
 *
 * A binding authorizes a channel; verification only proves the channel works.
 * The two are deliberately separate: `verified` can be read by an
 * administrator, and only an explicit enable consumes the evidence into the
 * next version. Nothing here knows a transport.
 */

import {
  TEAMS_VERIFICATION_TTL_MS,
  TEAMS_VERIFICATION_TERMINAL,
  type TeamsVerificationStatus,
} from './contracts.js';

export type TeamsVerificationObserved = {
  rootMentionAt: string | null;
  /** The exact channel activity the administrator posted to start the probe. */
  rootActivityId: string | null;
  rootReplyActivityId: string | null;
  followUpObservedAt: string | null;
  followUpActivityId: string | null;
  followUpReplyActivityId: string | null;
};

export type TeamsVerification = {
  verificationId: string;
  bindingId: string;
  /** Version the probe was started against; evidence is pinned to it. */
  bindingVersion: number;
  status: TeamsVerificationStatus;
  /** Only the POST that starts verification returns this; GET never does. */
  challenge: string;
  instruction: string;
  startedAt: string;
  expiresAt: string;
  observed: TeamsVerificationObserved;
  failureReason: string | null;
};

export type TeamsVerificationEvent =
  | { type: 'root_observed'; at: string; activityId: string }
  | { type: 'reply_posted'; at: string; activityId: string }
  | { type: 'reply_failed'; at: string; reason: string }
  | { type: 'follow_up_observed'; at: string; activityId: string }
  | { type: 'follow_up_reply_posted'; at: string; activityId: string }
  | { type: 'invalidate'; at: string; reason: string }
  | { type: 'expire'; at: string };

export type TeamsVerificationDecision =
  | { ok: true; verification: TeamsVerification }
  | { ok: false; reason: VerificationRejection; verification: TeamsVerification };

export type VerificationRejection = 'terminal' | 'wrong_state' | 'expired' | 'version_mismatch';

const NEXT_STATUS: Record<
  TeamsVerificationStatus,
  Partial<Record<TeamsVerificationEvent['type'], TeamsVerificationStatus>>
> = {
  awaiting_root: { root_observed: 'root_reply_pending' },
  root_reply_pending: { reply_posted: 'awaiting_follow_up', reply_failed: 'failed' },
  awaiting_follow_up: { follow_up_observed: 'follow_up_reply_pending' },
  follow_up_reply_pending: { follow_up_reply_posted: 'verified', reply_failed: 'failed' },
  verified: {},
  expired: {},
  invalidated: {},
  failed: {},
};

export function isVerificationTerminal(status: TeamsVerificationStatus): boolean {
  return TEAMS_VERIFICATION_TERMINAL.includes(status);
}

export function startVerification(input: {
  bindingId: string;
  bindingVersion: number;
  verificationId: string;
  challenge: string;
  instruction: string;
  now: Date;
  ttlMs?: number;
}): TeamsVerification {
  const ttl = input.ttlMs ?? TEAMS_VERIFICATION_TTL_MS;
  return {
    verificationId: input.verificationId,
    bindingId: input.bindingId,
    bindingVersion: input.bindingVersion,
    status: 'awaiting_root',
    challenge: input.challenge,
    instruction: input.instruction,
    startedAt: input.now.toISOString(),
    expiresAt: new Date(input.now.getTime() + ttl).toISOString(),
    observed: {
      rootMentionAt: null,
      rootActivityId: null,
      rootReplyActivityId: null,
      followUpObservedAt: null,
      followUpActivityId: null,
      followUpReplyActivityId: null,
    },
    failureReason: null,
  };
}

/**
 * Apply one provider-observed event. A transition is refused — never silently
 * dropped — when the probe is terminal, expired, or at a different version.
 */
export function applyVerificationEvent(
  verification: TeamsVerification,
  event: TeamsVerificationEvent,
  options: { bindingVersion?: number } = {},
): TeamsVerificationDecision {
  if (
    options.bindingVersion !== undefined &&
    options.bindingVersion !== verification.bindingVersion
  ) {
    return { ok: false, reason: 'version_mismatch', verification };
  }
  // Verified evidence can still be withdrawn by a route change; a probe that
  // already expired or failed cannot be revived.
  if (event.type === 'invalidate') {
    if (
      verification.status === 'invalidated' ||
      verification.status === 'expired' ||
      verification.status === 'failed'
    ) {
      return { ok: false, reason: 'terminal', verification };
    }
    return {
      ok: true,
      verification: {
        ...verification,
        status: 'invalidated',
        failureReason: event.reason,
      },
    };
  }
  if (isVerificationTerminal(verification.status)) {
    return { ok: false, reason: 'terminal', verification };
  }
  if (event.type === 'expire') {
    return {
      ok: true,
      verification: { ...verification, status: 'expired' },
    };
  }
  if (verificationIsExpired(verification, new Date(event.at))) {
    return { ok: false, reason: 'expired', verification };
  }

  const next = NEXT_STATUS[verification.status][event.type];
  if (!next) return { ok: false, reason: 'wrong_state', verification };

  return {
    ok: true,
    verification: {
      ...verification,
      status: next,
      failureReason: event.type === 'reply_failed' ? event.reason : verification.failureReason,
      observed: {
        rootMentionAt:
          event.type === 'root_observed' ? event.at : verification.observed.rootMentionAt,
        rootActivityId:
          event.type === 'root_observed' ? event.activityId : verification.observed.rootActivityId,
        rootReplyActivityId:
          event.type === 'reply_posted'
            ? event.activityId
            : verification.observed.rootReplyActivityId,
        followUpObservedAt:
          event.type === 'follow_up_observed' ? event.at : verification.observed.followUpObservedAt,
        followUpActivityId:
          event.type === 'follow_up_observed'
            ? event.activityId
            : verification.observed.followUpActivityId,
        followUpReplyActivityId:
          event.type === 'follow_up_reply_posted'
            ? event.activityId
            : verification.observed.followUpReplyActivityId,
      },
    },
  };
}

export function verificationIsExpired(verification: TeamsVerification, now: Date): boolean {
  return now.getTime() > new Date(verification.expiresAt).getTime();
}

// ── Verified channel evidence ────────────────────────────────────────────────

/** The only keys a binding may persist as verified channel evidence. */
export const TEAMS_EVIDENCE_KEYS = [
  'botAppId',
  'tenantId',
  'teamId',
  'channelId',
  'conversationId',
  'rootActivityId',
  'rootReplyActivityId',
  'followUpReplyActivityId',
  'verifiedVersion',
  'verificationId',
] as const;

export type TeamsBindingEvidence = {
  botAppId: string;
  tenantId: string;
  teamId: string;
  channelId: string;
  conversationId: string;
  rootActivityId: string;
  rootReplyActivityId: string;
  followUpReplyActivityId: string;
  verifiedVersion: number;
  verificationId: string;
};

export type EvidenceResult =
  | { ok: true; evidence: TeamsBindingEvidence }
  | { ok: false; rejectedKeys: string[]; missingKeys: string[] };

/**
 * Capture evidence from verified probe observations. Unknown or extra keys are
 * rejected rather than dropped: a silent drop hides a caller trying to smuggle
 * a URL or credential into providerConfig.
 */
export function sanitizeTeamsEvidence(raw: Record<string, unknown>): EvidenceResult {
  const allowed = new Set<string>(TEAMS_EVIDENCE_KEYS);
  const rejectedKeys = Object.keys(raw).filter((key) => !allowed.has(key));
  const missingKeys = TEAMS_EVIDENCE_KEYS.filter((key) => {
    if (key === 'verifiedVersion') return typeof raw[key] !== 'number';
    return typeof raw[key] !== 'string' || (raw[key] as string).trim().length === 0;
  });
  if (rejectedKeys.length > 0 || missingKeys.length > 0) {
    return { ok: false, rejectedKeys, missingKeys };
  }
  return {
    ok: true,
    evidence: {
      botAppId: raw.botAppId as string,
      tenantId: raw.tenantId as string,
      teamId: raw.teamId as string,
      channelId: raw.channelId as string,
      conversationId: raw.conversationId as string,
      rootActivityId: raw.rootActivityId as string,
      rootReplyActivityId: raw.rootReplyActivityId as string,
      followUpReplyActivityId: raw.followUpReplyActivityId as string,
      verifiedVersion: raw.verifiedVersion as number,
      verificationId: raw.verificationId as string,
    },
  };
}

export type EnableDecision =
  | { ok: true; providerConfig: Record<string, unknown> }
  | { ok: false; reason: EnableRejection };

export type EnableRejection =
  | 'verification_required'
  | 'stale_verification'
  | 'binding_retired'
  | 'evidence_incomplete';

/**
 * Enabling consumes the evidence: the new version carries the same verified
 * facts, and the probe cannot be replayed against a later version.
 */
export function consumeEvidenceForEnable(input: {
  evidence: Record<string, unknown> | null;
  verification: TeamsVerification | null;
  bindingVersion: number;
  nextVersion: number;
  retiredAt: string | null;
}): EnableDecision {
  if (input.retiredAt) return { ok: false, reason: 'binding_retired' };
  const sanitized = sanitizeTeamsEvidence(input.evidence ?? {});
  if (!sanitized.ok) {
    return {
      ok: false,
      reason: input.evidence ? 'evidence_incomplete' : 'verification_required',
    };
  }
  if (
    sanitized.evidence.verifiedVersion !== input.bindingVersion ||
    (input.verification !== null && input.verification.bindingVersion !== input.bindingVersion)
  ) {
    return { ok: false, reason: 'stale_verification' };
  }
  // Evidence only counts when the probe that produced it finished verified, so
  // an in-flight probe cannot be consumed as proof.
  if (input.verification !== null && input.verification.status !== 'verified') {
    return { ok: false, reason: 'verification_required' };
  }
  return {
    ok: true,
    providerConfig: {
      ...sanitized.evidence,
      verifiedVersion: input.nextVersion,
      verificationId: input.verification?.verificationId ?? sanitized.evidence.verificationId,
    },
  };
}

/**
 * Any change to the channel, installation or target invalidates evidence; the
 * administrator must prove the channel again against the new version.
 */
export function evidenceStillApplies(input: {
  evidence: Record<string, unknown> | null;
  bindingVersion: number;
  channel: { tenantId: string; channelId: string; teamId: string };
  installation: { botAppId: string; tenantId: string } | null;
}): boolean {
  const sanitized = sanitizeTeamsEvidence(input.evidence ?? {});
  if (!sanitized.ok) return false;
  const evidence = sanitized.evidence;
  if (evidence.verifiedVersion !== input.bindingVersion) return false;
  if (
    evidence.tenantId !== input.channel.tenantId ||
    evidence.channelId !== input.channel.channelId ||
    evidence.teamId !== input.channel.teamId
  ) {
    return false;
  }
  if (!input.installation) return false;
  return (
    evidence.botAppId === input.installation.botAppId &&
    evidence.tenantId === input.installation.tenantId
  );
}

/** Administrator-facing reason a binding cannot accept work, if any. */
export function bindingUnavailableReason(input: {
  retiredAt: string | null;
  enabled: boolean;
  verificationStatus: TeamsVerificationStatus | null;
  installationStatus: string;
}): 'retired' | 'disabled' | 'unverified' | 'installation_unavailable' | null {
  if (input.retiredAt) return 'retired';
  if (input.installationStatus !== 'active') return 'installation_unavailable';
  if (!input.enabled) return 'disabled';
  if (input.verificationStatus !== 'verified') return 'unverified';
  return null;
}

// ── Slack verified channel evidence ───────────────────────────────

/** The only keys a Slack binding may persist as verified channel evidence. */
export const SLACK_EVIDENCE_KEYS = [
  'appId',
  'workspaceId',
  'channelId',
  'rootTs',
  'rootReplyTs',
  'followUpTs',
  'followUpReplyTs',
  'verifiedVersion',
  'verificationId',
] as const;

export type SlackBindingEvidence = {
  appId: string;
  workspaceId: string;
  channelId: string;
  rootTs: string;
  rootReplyTs: string;
  followUpTs: string;
  followUpReplyTs: string;
  verifiedVersion: number;
  verificationId: string;
};

export type SlackEvidenceResult =
  | { ok: true; evidence: SlackBindingEvidence }
  | { ok: false; rejectedKeys: string[]; missingKeys: string[] };

/** Unknown keys are rejected, not dropped: smuggling a URL must fail loudly. */
export function sanitizeSlackEvidence(raw: Record<string, unknown>): SlackEvidenceResult {
  const allowed = new Set<string>(SLACK_EVIDENCE_KEYS);
  const rejectedKeys = Object.keys(raw).filter((key) => !allowed.has(key));
  const missingKeys = SLACK_EVIDENCE_KEYS.filter((key) => {
    if (key === 'verifiedVersion') return typeof raw[key] !== 'number';
    return typeof raw[key] !== 'string' || (raw[key] as string).trim().length === 0;
  });
  if (rejectedKeys.length > 0 || missingKeys.length > 0) {
    return { ok: false, rejectedKeys, missingKeys };
  }
  return {
    ok: true,
    evidence: {
      appId: raw.appId as string,
      workspaceId: raw.workspaceId as string,
      channelId: raw.channelId as string,
      rootTs: raw.rootTs as string,
      rootReplyTs: raw.rootReplyTs as string,
      followUpTs: raw.followUpTs as string,
      followUpReplyTs: raw.followUpReplyTs as string,
      verifiedVersion: raw.verifiedVersion as number,
      verificationId: raw.verificationId as string,
    },
  };
}

/**
 * Enabling consumes Slack evidence into the next version. The probe must be
 * verified at the version being enabled, and the evidence must name the same
 * channel and workspace the binding authorizes.
 */
export function consumeSlackEvidenceForEnable(input: {
  evidence: Record<string, unknown> | null;
  verification: TeamsVerification | null;
  bindingVersion: number;
  nextVersion: number;
  retiredAt: string | null;
  channel: { workspaceId: string; channelId: string };
}): EnableDecision {
  if (input.retiredAt) return { ok: false, reason: 'binding_retired' };
  const sanitized = sanitizeSlackEvidence(input.evidence ?? {});
  if (!sanitized.ok) {
    return {
      ok: false,
      reason: input.evidence ? 'evidence_incomplete' : 'verification_required',
    };
  }
  if (
    sanitized.evidence.verifiedVersion !== input.bindingVersion ||
    (input.verification !== null && input.verification.bindingVersion !== input.bindingVersion)
  ) {
    return { ok: false, reason: 'stale_verification' };
  }
  if (input.verification !== null && input.verification.status !== 'verified') {
    return { ok: false, reason: 'verification_required' };
  }
  if (
    sanitized.evidence.workspaceId !== input.channel.workspaceId ||
    sanitized.evidence.channelId !== input.channel.channelId
  ) {
    return { ok: false, reason: 'stale_verification' };
  }
  return {
    ok: true,
    providerConfig: {
      ...sanitized.evidence,
      verifiedVersion: input.nextVersion,
      verificationId: input.verification?.verificationId ?? sanitized.evidence.verificationId,
    },
  };
}
