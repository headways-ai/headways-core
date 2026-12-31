/**
 * Bounded Slack installation signals: every dimension is a finite enum, so no
 * org, connection, flow, app, workspace or client identifier, scope list, token,
 * signature, challenge or message body can become a metric dimension. Audit
 * events, not metrics, carry the IDs installation work needs.
 */

import { z } from 'zod';

export const SLACK_INSTALL_STAGES = [
  'config',
  'scope',
  'flow',
  'exchange',
  'validate',
  'event_proof',
  'activate',
  'rotate',
  'disconnect',
  'cleanup',
] as const;
export type SlackInstallStage = (typeof SLACK_INSTALL_STAGES)[number];

export const SLACK_INSTALL_REASONS = [
  'ok',
  'stale_configuration',
  'app_replacement_confirmation_required',
  'configuration_conflict',
  'default_app_unconfigured',
  'incomplete_client_pair',
  'invalid_token',
  'app_mismatch',
  'workspace_mismatch',
  'missing_scopes',
  'app_identity_unverifiable',
  'event_route_unverified',
  'unsupported_token_rotation',
  'unsupported_installation_context',
  'restart_required',
  'admin_authority_lost',
  'oauth_access_denied',
  'membership_lost',
  'connection_superseded',
  'unknown',
] as const;
export type SlackInstallReason = (typeof SLACK_INSTALL_REASONS)[number];

export const SLACK_INSTALL_SOURCES = ['headways', 'byo'] as const;
export type SlackInstallSource = (typeof SLACK_INSTALL_SOURCES)[number];

export const SLACK_INSTALLATION_SIGNAL_FIELDS = ['name', 'source', 'stage', 'reason'] as const;
export type SlackInstallationSignalField = (typeof SLACK_INSTALLATION_SIGNAL_FIELDS)[number];

/** The only payload field that is a measurement rather than a closed enum. */
export const SLACK_INSTALLATION_MEASUREMENT_FIELDS = ['value'] as const;

const source = z.enum(SLACK_INSTALL_SOURCES);
const stage = z.enum(SLACK_INSTALL_STAGES);
const reason = z.enum(SLACK_INSTALL_REASONS);
const measurement = z.number().finite().nonnegative();

/** Strict: an unexpected key drops the event whole instead of being stripped. */
export const slackInstallationMutationTotal = z.strictObject({
  name: z.literal('slack_installation_mutation_total'),
  source,
  stage,
  reason,
});

export const slackInstallationStageMs = z.strictObject({
  name: z.literal('slack_installation_stage_ms'),
  source,
  stage,
  value: measurement,
});

export const slackInstallationCleanupAgeMs = z.strictObject({
  name: z.literal('slack_installation_cleanup_age_ms'),
  source,
  stage: z.literal('cleanup'),
  value: measurement,
});

export const slackInstallationSignalSchema = z.discriminatedUnion('name', [
  slackInstallationMutationTotal,
  slackInstallationStageMs,
  slackInstallationCleanupAgeMs,
]);

export type SlackInstallationSignal = z.infer<typeof slackInstallationSignalSchema>;
export type SlackInstallationSignalName = SlackInstallationSignal['name'];

export type SlackInstallationParseResult =
  | { ok: true; signal: SlackInstallationSignal }
  | { ok: false; reason: 'invalid' };

export function parseSlackInstallationSignal(raw: unknown): SlackInstallationParseResult {
  try {
    const parsed = slackInstallationSignalSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, reason: 'invalid' };
    return { ok: true, signal: parsed.data };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

/** Injected sink (API/worker). Telemetry never fails a request. */
export type SlackInstallationSignalSink = { emit(signal: SlackInstallationSignal): void };

export function emitSlackInstallationSignal(
  sink: SlackInstallationSignalSink | undefined,
  raw: unknown,
): void {
  const parsed = parseSlackInstallationSignal(raw);
  if (!parsed.ok || !sink) return;
  try {
    sink.emit(parsed.signal);
  } catch {
    // Metrics are observability, never a request-path dependency.
  }
}
