/**
 * Thin-outbox business transitions. DBOS owns retries, waits and recovery; this
 * module owns only the meaning of each persisted status and the re-entry rules
 * that keep an interrupted send from being blindly repeated.
 */

import type { DeliveryStatus } from './contracts.js';

/** Bounded reason codes the sender returns or persists; persisted ones have web copy. */
export const DELIVERY_REASONS = {
  predecessorPartNotSent: 'predecessor_part_not_sent',
  predecessorPartPending: 'predecessor_part_pending',
  predecessorPartMissing: 'predecessor_part_missing',
  interruptedSend: 'interrupted_send',
} as const;

export type DeliveryRow = {
  id: string;
  status: DeliveryStatus;
  partIndex: number;
  partCount: number;
  providerMessageId: string | null;
  sendStartedAt: string | null;
  errorReason: string | null;
};

export type SendStartDecision =
  | { action: 'send' }
  | { action: 'already_sent'; providerMessageId: string }
  | { action: 'unknown'; reason: string }
  | { action: 'skip'; reason: string; status: DeliveryStatus };

/**
 * Decide whether this workflow step may issue a provider request. A confirmed
 * provider ID always wins (the step replayed after success). An unresolved
 * `sending` marker means the earlier request may have reached the provider, so
 * the only safe outcome is `unknown` — never a second request.
 */
export function decideSendStart(
  row: DeliveryRow,
  context: { predecessorStatus?: DeliveryStatus } = {},
): SendStartDecision {
  if (row.status === 'sent') {
    return row.providerMessageId
      ? { action: 'already_sent', providerMessageId: row.providerMessageId }
      : { action: 'unknown', reason: 'sent_without_provider_id' };
  }
  if (row.status === 'unknown')
    return { action: 'skip', reason: 'already_unknown', status: row.status };
  if (row.status === 'failed')
    return { action: 'skip', reason: 'already_failed', status: row.status };
  if (row.status === 'suppressed') {
    return { action: 'skip', reason: 'suppressed', status: row.status };
  }
  if (row.status === 'sending') {
    return row.providerMessageId
      ? { action: 'already_sent', providerMessageId: row.providerMessageId }
      : { action: 'unknown', reason: DELIVERY_REASONS.interruptedSend };
  }
  if (row.partIndex > 0 && context.predecessorStatus !== 'sent') {
    return {
      action: 'skip',
      reason: DELIVERY_REASONS.predecessorPartNotSent,
      status: row.status,
    };
  }
  return { action: 'send' };
}

export type SendOutcome =
  | { kind: 'accepted'; providerMessageId: string }
  | { kind: 'rate_limited'; reason: string }
  | { kind: 'retryable'; reason: string }
  | { kind: 'rejected'; reason: string }
  | { kind: 'ambiguous'; reason: string };

export type DeliveryUpdate = {
  status: DeliveryStatus;
  providerMessageId?: string | null;
  errorReason?: string | null;
  rateWait?: boolean;
  /** Set when this transition starts a provider request. */
  sendStartedAt?: Date;
  sentAt?: Date;
};

/**
 * Map an actual send attempt to its persisted business transition. Only an
 * accepted provider response means `sent`; a transport ambiguity is `unknown`
 * because a second attempt could duplicate the post.
 */
export function recordOutcome(outcome: SendOutcome): DeliveryUpdate {
  switch (outcome.kind) {
    case 'accepted':
      return {
        status: 'sent',
        providerMessageId: outcome.providerMessageId,
        errorReason: null,
        rateWait: false,
        sentAt: new Date(),
      };
    case 'rate_limited':
      return { status: 'pending', errorReason: outcome.reason || 'rate_limited', rateWait: true };
    case 'retryable':
      return { status: 'pending', errorReason: outcome.reason, rateWait: false };
    case 'rejected':
      return { status: 'failed', errorReason: outcome.reason, rateWait: false };
    case 'ambiguous':
      return { status: 'unknown', errorReason: outcome.reason, rateWait: false };
  }
}

export function markSendStarted(now = new Date()): DeliveryUpdate {
  return { status: 'sending', sendStartedAt: now, errorReason: null };
}

/**
 * Disable/disconnect suppresses queued posts only. A request already in flight
 * cannot be recalled, so its late provider result may still be recorded against
 * the original attempt.
 */
export function markSuppressed(
  row: DeliveryRow,
  errorReason = 'channel_disabled',
): DeliveryUpdate | null {
  if (row.status !== 'pending') return null;
  return { status: 'suppressed', errorReason };
}

export type MessageDeliverySummary = {
  status: DeliveryStatus;
  sentParts: number;
  totalParts: number;
  reason: string | null;
  updatedAt: string;
};

/**
 * Aggregate thin per-part rows for a canonical message. Any failed/unknown part
 * dominates the summary because the post is incomplete; suppression is only
 * reported when nothing was sent.
 */
export function summarizeDeliveries(
  rows: Array<DeliveryRow & { updatedAt: Date }>,
): MessageDeliverySummary | null {
  if (rows.length === 0) return null;
  const ordered = [...rows].sort((a, b) => a.partIndex - b.partIndex);
  const sentParts = ordered.filter((row) => row.status === 'sent').length;
  const totalParts = ordered[0]?.partCount ?? ordered.length;
  const pick = (status: DeliveryStatus) => ordered.find((row) => row.status === status);
  const failing = pick('unknown') ?? pick('failed');
  const suppressed = pick('suppressed');
  const status: DeliveryStatus = failing
    ? failing.status
    : pick('sending')
      ? 'sending'
      : pick('pending')
        ? 'pending'
        : suppressed
          ? 'suppressed'
          : 'sent';
  const updatedAt = ordered.reduce(
    (latest, row) => (row.updatedAt > latest ? row.updatedAt : latest),
    ordered[0]!.updatedAt,
  );
  return {
    status,
    sentParts,
    totalParts,
    reason:
      failing?.errorReason ?? (status === 'suppressed' ? (suppressed?.errorReason ?? null) : null),
    updatedAt: updatedAt.toISOString(),
  };
}
