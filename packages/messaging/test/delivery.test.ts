import { describe, expect, it } from 'vitest';
import {
  decideSendStart,
  markSendStarted,
  markSuppressed,
  recordOutcome,
  summarizeDeliveries,
  type DeliveryRow,
} from '../src/delivery.js';

function row(overrides: Partial<DeliveryRow> = {}): DeliveryRow {
  return {
    id: 'd1',
    status: 'pending',
    partIndex: 0,
    partCount: 1,
    providerMessageId: null,
    sendStartedAt: null,
    errorReason: null,
    ...overrides,
  };
}

describe('send start decisions', () => {
  it('sends a fresh pending part', () => {
    expect(decideSendStart(row())).toEqual({ action: 'send' });
  });

  it('never resends a confirmed post', () => {
    expect(decideSendStart(row({ status: 'sent', providerMessageId: 'ts-1' }))).toEqual({
      action: 'already_sent',
      providerMessageId: 'ts-1',
    });
  });

  it('treats a sent row without a provider id as unknown', () => {
    expect(decideSendStart(row({ status: 'sent' }))).toEqual({
      action: 'unknown',
      reason: 'sent_without_provider_id',
    });
  });

  it('re-entering an unresolved sending marker is unknown, not a repost', () => {
    expect(
      decideSendStart(row({ status: 'sending', sendStartedAt: '2026-11-04T00:00:00Z' })),
    ).toEqual({
      action: 'unknown',
      reason: 'interrupted_send',
    });
  });

  it('returns the stored result when the send succeeded before a crash', () => {
    expect(decideSendStart(row({ status: 'sending', providerMessageId: 'ts-9' }))).toEqual({
      action: 'already_sent',
      providerMessageId: 'ts-9',
    });
  });

  it('does not start a part whose predecessor was never confirmed', () => {
    expect(
      decideSendStart(row({ partIndex: 1, partCount: 2 }), { predecessorStatus: 'pending' }),
    ).toEqual({ action: 'skip', reason: 'predecessor_part_not_sent', status: 'pending' });
    expect(
      decideSendStart(row({ partIndex: 1, partCount: 2 }), { predecessorStatus: 'sent' }),
    ).toEqual({ action: 'send' });
  });

  it('skips terminal and suppressed rows', () => {
    expect(decideSendStart(row({ status: 'unknown' }))).toMatchObject({ action: 'skip' });
    expect(decideSendStart(row({ status: 'failed' }))).toMatchObject({ action: 'skip' });
    expect(decideSendStart(row({ status: 'suppressed' }))).toMatchObject({ action: 'skip' });
  });
});

describe('send outcomes', () => {
  it('persists sent only for an accepted provider result', () => {
    const update = recordOutcome({ kind: 'accepted', providerMessageId: 'ts-42' });
    expect(update.status).toBe('sent');
    expect(update.providerMessageId).toBe('ts-42');
    expect(update.sentAt).toBeInstanceOf(Date);
  });

  it('maps ambiguity to unknown so the step cannot repost', () => {
    expect(recordOutcome({ kind: 'ambiguous', reason: 'socket_closed' })).toMatchObject({
      status: 'unknown',
      errorReason: 'socket_closed',
    });
  });

  it('keeps rate limits pending and visible', () => {
    expect(recordOutcome({ kind: 'rate_limited', reason: '429' })).toMatchObject({
      status: 'pending',
      rateWait: true,
    });
  });

  it('records a terminal provider rejection as failed', () => {
    expect(recordOutcome({ kind: 'rejected', reason: 'channel_not_found' })).toMatchObject({
      status: 'failed',
    });
  });

  it('starts a send with a persisted marker', () => {
    const now = new Date('2026-11-04T12:00:00Z');
    expect(markSendStarted(now)).toEqual({
      status: 'sending',
      sendStartedAt: now,
      errorReason: null,
    });
  });
});

describe('disable coordination', () => {
  it('suppresses only queued posts', () => {
    expect(markSuppressed(row())).toMatchObject({ status: 'suppressed' });
    expect(markSuppressed(row({ status: 'sending' }))).toBeNull();
    expect(markSuppressed(row({ status: 'sent', providerMessageId: 'ts-1' }))).toBeNull();
  });
});

describe('delivery summaries', () => {
  const at = new Date('2026-11-04T12:00:00Z');

  it('reports sent parts against the total', () => {
    const summary = summarizeDeliveries([
      {
        ...row({ partIndex: 0, partCount: 2, status: 'sent', providerMessageId: 'a' }),
        updatedAt: at,
      },
      {
        ...row({ partIndex: 1, partCount: 2, status: 'sent', providerMessageId: 'b' }),
        updatedAt: at,
      },
    ]);
    expect(summary).toMatchObject({ status: 'sent', sentParts: 2, totalParts: 2, reason: null });
  });

  it('lets an unknown part dominate a partially sent message', () => {
    const summary = summarizeDeliveries([
      {
        ...row({ partIndex: 0, partCount: 2, status: 'sent', providerMessageId: 'a' }),
        updatedAt: at,
      },
      {
        ...row({ partIndex: 1, partCount: 2, status: 'unknown', errorReason: 'timeout' }),
        updatedAt: at,
      },
    ]);
    expect(summary).toMatchObject({ status: 'unknown', sentParts: 1, reason: 'timeout' });
  });

  it('does not hide a failure behind a pending later part', () => {
    const summary = summarizeDeliveries([
      {
        ...row({ partIndex: 0, partCount: 2, status: 'failed', errorReason: 'bad_channel' }),
        updatedAt: at,
      },
      { ...row({ partIndex: 1, partCount: 2, status: 'pending' }), updatedAt: at },
    ]);
    expect(summary?.status).toBe('failed');
  });

  it('carries the suppression reason so the reader is not left with a generic failure', () => {
    const summary = summarizeDeliveries([
      {
        ...row({ status: 'suppressed', errorReason: 'knowledge_authority_unavailable' }),
        updatedAt: at,
      },
    ]);
    expect(summary).toMatchObject({
      status: 'suppressed',
      reason: 'knowledge_authority_unavailable',
    });
  });

  it('returns nothing when a message produced no delivery rows', () => {
    expect(summarizeDeliveries([])).toBeNull();
  });
});
