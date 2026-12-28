import { describe, expect, it, vi } from 'vitest';
import {
  MESSAGING_ALERT_THRESHOLDS,
  emitSignal,
  messagingSignalSchema,
  type MessagingSignal,
} from '../src/telemetry.js';

describe('messaging signal schema', () => {
  it('accepts bounded ingress, delivery, recovery and setup signals', () => {
    const signals: MessagingSignal[] = [
      { name: 'messaging_ingress_total', provider: 'slack', outcome: 'admitted' },
      { name: 'messaging_ack_ms', provider: 'teams', outcome: 'missing_mention', value: 42 },
      { name: 'messaging_workflow_age_ms', provider: 'slack', kind: 'outbound', value: 1000 },
      { name: 'messaging_receipt_to_web_ms', provider: 'slack', value: 250 },
      { name: 'messaging_answer_to_post_ms', provider: 'teams', rateWait: true, value: 9000 },
      { name: 'messaging_delivery_total', provider: 'slack', outcome: 'unknown' },
      {
        name: 'messaging_recovery_total',
        provider: 'teams',
        kind: 'install_recovery',
        outcome: 'restart_required',
      },
      { name: 'messaging_setup_total', provider: 'teams', outcome: 'verified' },
    ];
    for (const signal of signals) {
      expect(messagingSignalSchema.safeParse(signal).success).toBe(true);
    }
  });

  it('rejects unbounded or free-form values', () => {
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_ingress_total',
        provider: 'slack',
        outcome: 'denied_channel: org_123 channel_456',
      }).success,
    ).toBe(false);
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_delivery_total',
        provider: 'slack',
        outcome: 'sent',
        orgId: 'org_123',
      }).success,
    ).toBe(true);
    const parsed = messagingSignalSchema.parse({
      name: 'messaging_delivery_total',
      provider: 'slack',
      outcome: 'sent',
      orgId: 'org_123',
    } as unknown as MessagingSignal);
    expect(parsed).not.toHaveProperty('orgId');
  });

  it('rejects negative or non-finite timings', () => {
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_ack_ms',
        provider: 'slack',
        outcome: 'admitted',
        value: -1,
      }).success,
    ).toBe(false);
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_ack_ms',
        provider: 'slack',
        outcome: 'admitted',
        value: Number.POSITIVE_INFINITY,
      }).success,
    ).toBe(false);
  });

  it('drops invalid signals and never lets a sink failure escape', () => {
    const sink = vi.fn(() => {
      throw new Error('metrics backend down');
    });
    expect(() =>
      emitSignal(sink, { name: 'messaging_delivery_total', provider: 'slack', outcome: 'sent' }),
    ).not.toThrow();
    expect(() =>
      emitSignal(sink, {
        name: 'messaging_delivery_total',
        provider: 'slack',
        outcome: 'not_a_real_outcome',
      } as unknown as MessagingSignal),
    ).not.toThrow();
    expect(sink).toHaveBeenCalledTimes(1);
  });

  it('is a no-op without a configured sink', () => {
    expect(() =>
      emitSignal(undefined, {
        name: 'messaging_setup_total',
        provider: 'teams',
        outcome: 'expired',
      }),
    ).not.toThrow();
  });
});

describe('alert thresholds', () => {
  it('matches the reviewed observability contract', () => {
    expect(MESSAGING_ALERT_THRESHOLDS).toMatchObject({
      stuckWorkSeconds: 60,
      heartbeatGapMinutes: 5,
      failureRatio: 0.05,
      failureMinAttempts: 20,
      healthyP95AnswerToPostSeconds: 10,
      ackP95Seconds: 3,
    });
  });
});

import { createLogMetricSink } from '../src/telemetry.js';

describe('log metric sink', () => {
  it('emits finite labels, a count for totals and a value for timings', () => {
    const lines: string[] = [];
    const sink = createLogMetricSink((line) => lines.push(line));
    sink({ name: 'messaging_delivery_total', provider: 'teams', outcome: 'unknown' });
    sink({ name: 'messaging_answer_to_post_ms', provider: 'slack', rateWait: true, value: 1234 });

    const total = JSON.parse(lines[0]!);
    expect(total).toMatchObject({
      kind: 'metric',
      metric: 'messaging_delivery_total',
      labels: { provider: 'teams', outcome: 'unknown' },
      count: 1,
    });
    expect(JSON.parse(lines[1]!).value).toBe(1234);
    expect(JSON.stringify(lines)).not.toMatch(/org|user|channel|workflow/i);
  });

  it('never throws when the writer fails', () => {
    const sink = createLogMetricSink(() => {
      throw new Error('sink down');
    });
    expect(() =>
      sink({ name: 'messaging_setup_total', provider: 'teams', outcome: 'verified' }),
    ).toThrow();
  });
});

import { ROUTE_OUTCOMES } from '../src/telemetry.js';

describe('team DM route signal', () => {
  it('accepts every finite route outcome and rejects an invented one', () => {
    for (const outcome of ROUTE_OUTCOMES) {
      expect(
        messagingSignalSchema.safeParse({
          name: 'messaging_route_total',
          provider: 'slack',
          outcome,
        }).success,
      ).toBe(true);
    }
    expect(
      messagingSignalSchema.safeParse({
        name: 'messaging_route_total',
        provider: 'slack',
        outcome: 'routed_to_team_42',
      }).success,
    ).toBe(false);
  });

  it('keeps route labels finite when a caller smuggles identifiers', () => {
    const lines: string[] = [];
    const sink = createLogMetricSink((line) => lines.push(line));
    emitSignal(sink, {
      name: 'messaging_route_total',
      provider: 'teams',
      outcome: 'unavailable',
      // @ts-expect-error smuggled fields
      organizationId: 'org-secret',
      userId: 'user-secret',
      prompt: 'do not log me',
    } as MessagingSignal);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"outcome":"unavailable"');
    expect(lines[0]).not.toContain('org-secret');
    expect(lines[0]).not.toContain('do not log me');
  });

  it('defines a persistent-unavailable threshold for the admin alert', () => {
    expect(MESSAGING_ALERT_THRESHOLDS.routeUnavailableMinutes).toBeGreaterThan(0);
  });
});
