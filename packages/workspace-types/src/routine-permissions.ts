import type {
  RoutineApprovalChannel,
  RoutineConnectorPermission,
  RoutineExecutionMode,
} from './routine.js';

export type ApprovalChannel = RoutineApprovalChannel;

type ExecutionModeOption = {
  value: RoutineExecutionMode;
  label: string;
  /** Editor copy, shown under the selected option. */
  sub: string;
  /** Read-only wording where the editor's "below" reference would not apply. */
  summary?: string;
};

export const EXECUTION_MODES: ExecutionModeOption[] = [
  {
    value: 'ask_per_change',
    label: 'Ask approval per change',
    sub: 'Every connector asks before writing',
  },
  {
    value: 'autonomous',
    label: 'Autonomous',
    sub: 'Every connector writes without approval',
  },
  { value: 'read_only', label: 'Read-only', sub: 'No writes at all' },
  {
    value: 'per_connector',
    label: 'Per connector',
    sub: 'Set the approval level for each connector below',
    summary: 'Each connector has its own approval level',
  },
];

export const EXECUTION_MODE_LABELS: Record<RoutineExecutionMode, string> = Object.fromEntries(
  EXECUTION_MODES.map((m) => [m.value, m.label]),
) as Record<RoutineExecutionMode, string>;

export const CONNECTOR_PERMISSION_LABELS: Record<RoutineConnectorPermission, string> = {
  read_only: 'Read-only',
  requires_approval: 'Requires approval',
  always_allowed: 'Always allowed',
};

export const APPROVAL_CHANNEL_LABELS: Record<ApprovalChannel, string> = {
  slack_dm: 'Slack DM',
  workstream_workspace: 'Workstream',
};

const MODE_PERMISSION: Record<
  Exclude<RoutineExecutionMode, 'per_connector'>,
  RoutineConnectorPermission
> = {
  read_only: 'read_only',
  ask_per_change: 'requires_approval',
  autonomous: 'always_allowed',
};

/**
 * The level every connector inherits in a uniform mode, or null for `per_connector`
 * where each connector keeps its own. Unrecognised modes fail closed to
 * `requires_approval` so a stale or unknown value can never under-report gating.
 */
export function executionModePermission(mode: string): RoutineConnectorPermission | null {
  if (mode === 'per_connector') return null;
  return (
    MODE_PERMISSION[mode as Exclude<RoutineExecutionMode, 'per_connector'>] ?? 'requires_approval'
  );
}

/** What a run will actually do, as opposed to what the connector row stores. */
export function effectiveConnectorPermission(
  mode: string,
  stored: RoutineConnectorPermission,
): RoutineConnectorPermission {
  return executionModePermission(mode) ?? stored;
}

export function connectorPermissionLabel(mode: string, stored: string): string {
  const permission = executionModePermission(mode) ?? stored;
  return CONNECTOR_PERMISSION_LABELS[permission as RoutineConnectorPermission] ?? permission;
}

/** Mode label plus its write behaviour, for read-only surfaces with no editor copy. */
export function executionModeDescription(mode: string): string {
  const option = EXECUTION_MODES.find((m) => m.value === mode);
  if (!option) return mode;
  return `${option.label}. ${option.summary ?? option.sub}`;
}

/**
 * Whether non-connector writes (knowledge-base edits) need a human. `per_connector`
 * is only as permissive as its strictest granted connector.
 */
export function executionModeRequiresApproval(
  mode: string,
  connectors: { permission: string }[] = [],
): boolean {
  const uniform = executionModePermission(mode);
  if (uniform) return uniform !== 'always_allowed';
  return connectors.length === 0 || connectors.some((c) => c.permission !== 'always_allowed');
}
