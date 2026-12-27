import { describe, expect, it } from 'vitest';
import {
  classifyDeliveryError,
  isRetentionExpired,
  nextAttemptAt,
  shouldDrop,
} from '../src/index.js';

describe('outbox failure semantics', () => {
  it('uses a one-minute outage cadence without consuming attempts', () => {
    expect(classifyDeliveryError(new Error('connect ECONNREFUSED'))).toBe('OUTAGE');
    expect(nextAttemptAt(new Date(0), 4, 'OUTAGE').getTime()).toBe(60_000);
    expect(shouldDrop(5, 'OUTAGE')).toBe(false);
  });

  it('drops only after five retryable payload failures', () => {
    expect(nextAttemptAt(new Date(0), 3, 'RETRYABLE').getTime()).toBe(120_000);
    expect(shouldDrop(4, 'RETRYABLE')).toBe(false);
    expect(shouldDrop(5, 'RETRYABLE')).toBe(true);
  });

  it('bounds retention independently of delivery status', () => {
    expect(isRetentionExpired(new Date(0), new Date(24 * 60 * 60 * 1000))).toBe(true);
    expect(isRetentionExpired(new Date(0), new Date(24 * 60 * 60 * 1000 - 1))).toBe(false);
  });
});
