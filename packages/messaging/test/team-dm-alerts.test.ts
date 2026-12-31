// Executable alert configuration for team DM routing. A persistent unavailable
// route and a delivery failure must each be derivable from the bounded signals
// and thresholds published in the observability contract.
import { describe, expect, it } from 'vitest';
import {
  DELIVERY_OUTCOMES,
  MESSAGING_ALERT_THRESHOLDS,
  ROUTE_OUTCOMES,
  messagingSignalSchema,
} from '../src/telemetry.js';

describe('team DM alert signals', () => {
  it('exposes an unavailable route outcome that drives the unavailable-route alert', () => {
    expect(ROUTE_OUTCOMES).toContain('unavailable');
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_route_total',
        provider: 'slack',
        outcome: 'unavailable',
      }).success,
    ).toBe(true);
    expect(MESSAGING_ALERT_THRESHOLDS.routeUnavailableMinutes).toBeLessThanOrEqual(30);
  });

  it('distinguishes permanent and ambiguous delivery failures for the delivery alert', () => {
    expect(DELIVERY_OUTCOMES).toEqual(expect.arrayContaining(['failed', 'unknown', 'suppressed']));
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_delivery_total',
        provider: 'teams',
        outcome: 'failed',
      }).success,
    ).toBe(true);
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_delivery_total',
        provider: 'teams',
        outcome: 'unknown',
      }).success,
    ).toBe(true);
  });
});
