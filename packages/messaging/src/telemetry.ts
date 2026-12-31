/**
 * Bounded messaging signals. Metrics carry finite provider/outcome labels only —
 * never org, user, channel, workflow, activity, prompt, token or provider body.
 * IDs travel through authorized structured diagnostics, not metric dimensions.
 *
 * The existing worker `incr` output is throttled, so it cannot feed exact counts
 * or percentiles. Call sites emit unsampled metric events through this adapter;
 * a missing event is acceptable because bounded recovery scans remain the
 * authoritative stuck-work signal.
 */

import { z } from 'zod';

export const INGRESS_OUTCOMES = [
  'invalid_source',
  'missing_mention',
  'denied_channel',
  'fixed_notice',
  'admitted',
  'enqueue_failed',
  'ignored_activity',
  'duplicate',
  'identity_unverified',
  'lifecycle',
] as const;
export type IngressOutcome = (typeof INGRESS_OUTCOMES)[number];

export const DELIVERY_OUTCOMES = [
  'sent',
  'failed',
  'unknown',
  'suppressed',
  'rate_wait',
  'undeliverable',
] as const;
export type DeliveryOutcome = (typeof DELIVERY_OUTCOMES)[number];

/** How a private-conversation turn resolved, without naming any tenant or person. */
export const ROUTE_OUTCOMES = [
  'team_designated',
  'team_unanimous',
  'personal',
  'conflict',
  'unavailable',
] as const;
export type RouteOutcome = (typeof ROUTE_OUTCOMES)[number];

export const WORKFLOW_KINDS = ['inbound', 'outbound', 'install_recovery'] as const;
export const SETUP_OUTCOMES = ['verified', 'expired', 'invalidated', 'failed', 'unknown'] as const;
export type SetupOutcome = (typeof SETUP_OUTCOMES)[number];

const provider = z.enum(['slack', 'teams']);

const ingressTotal = z.object({
  name: z.literal('messaging_ingress_total'),
  provider,
  outcome: z.enum(INGRESS_OUTCOMES),
});

const ackMs = z.object({
  name: z.literal('messaging_ack_ms'),
  provider,
  outcome: z.enum(INGRESS_OUTCOMES),
  value: z.number().finite().nonnegative(),
});

const workflowAgeMs = z.object({
  name: z.literal('messaging_workflow_age_ms'),
  provider,
  kind: z.enum(['inbound', 'outbound']),
  value: z.number().finite().nonnegative(),
});

const receiptToWebMs = z.object({
  name: z.literal('messaging_receipt_to_web_ms'),
  provider,
  value: z.number().finite().nonnegative(),
});

const answerToPostMs = z.object({
  name: z.literal('messaging_answer_to_post_ms'),
  provider,
  rateWait: z.boolean(),
  value: z.number().finite().nonnegative(),
});

const deliveryTotal = z.object({
  name: z.literal('messaging_delivery_total'),
  provider,
  outcome: z.enum(DELIVERY_OUTCOMES),
});

const recoveryTotal = z.object({
  name: z.literal('messaging_recovery_total'),
  provider,
  kind: z.enum(WORKFLOW_KINDS),
  outcome: z.enum(['redriven', 'fenced', 'exhausted', 'restart_required', 'terminal_error']),
});

const setupTotal = z.object({
  name: z.literal('messaging_setup_total'),
  provider,
  outcome: z.enum(SETUP_OUTCOMES),
});

const routeTotal = z.object({
  name: z.literal('messaging_route_total'),
  provider,
  outcome: z.enum(ROUTE_OUTCOMES),
});

export const messagingSignalSchema = z.discriminatedUnion('name', [
  ingressTotal,
  ackMs,
  workflowAgeMs,
  receiptToWebMs,
  answerToPostMs,
  deliveryTotal,
  recoveryTotal,
  setupTotal,
  routeTotal,
]);

export type MessagingSignal = z.infer<typeof messagingSignalSchema>;

/** Injected sink (API/worker). Returns nothing; telemetry never fails a request. */
export type MessagingSignalSink = (signal: MessagingSignal) => void;

export function emitSignal(sink: MessagingSignalSink | undefined, signal: MessagingSignal): void {
  if (!sink) return;
  const parsed = messagingSignalSchema.safeParse(signal);
  if (!parsed.success) return;
  try {
    sink(parsed.data);
  } catch {
    // Metrics are observability, never a request-path dependency.
  }
}

/** Alert thresholds from contracts/observability.md, in one reviewable place. */
export const MESSAGING_ALERT_THRESHOLDS = {
  stuckWorkSeconds: 60,
  stuckWorkWindowMinutes: 5,
  heartbeatGapMinutes: 5,
  unknownOrTerminalWindowMinutes: 5,
  failureRatio: 0.05,
  failureWindowMinutes: 10,
  failureMinAttempts: 20,
  healthyP95AnswerToPostSeconds: 10,
  p95WindowMinutes: 10,
  p95MinPosts: 20,
  ackP95Seconds: 3,
  ackWindowMinutes: 5,
  ackMinAttempts: 20,
  // A selected route that stays unavailable for this long is actionable for an admin.
  routeUnavailableMinutes: 15,
} as const;

/**
 * Structured log-line sink usable by any process (API, worker). Emits one
 * unsampled event per signal for log-based metrics; labels stay finite so no
 * tenant, user, channel or workflow identifier can become a dimension.
 */
export function createLogMetricSink(
  write: (line: string) => void = (line) => process.stdout.write(line),
): MessagingSignalSink {
  return (input) => {
    const parsed = messagingSignalSchema.safeParse(input);
    if (!parsed.success) return;
    const signal = parsed.data;
    const value = 'value' in signal ? signal.value : null;
    const labels: Record<string, string | boolean> = {};
    for (const [key, candidate] of Object.entries(signal)) {
      if (key === 'name' || key === 'value') continue;
      if (typeof candidate === 'string' || typeof candidate === 'boolean') labels[key] = candidate;
    }
    write(
      JSON.stringify({
        level: 'info',
        kind: 'metric',
        metric: signal.name,
        labels,
        ...(value === null ? { count: 1 } : { value }),
        time: new Date().toISOString(),
      }) + '\n',
    );
  };
}
