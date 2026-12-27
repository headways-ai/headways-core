export type OtelSignalType = 'LOG' | 'SPAN' | 'METRIC';

export type OtelEventDefinition = {
  key: string;
  label: string;
  defaultEnabled: boolean;
  signalType: OtelSignalType;
  orderingKey: (input: { runId?: string; threadId?: string; targetId?: string }) => string;
  warning?: string;
};

export type OtelEventCategory = {
  key: string;
  label: string;
  events: readonly OtelEventDefinition[];
};

const conversationKey = (input: { runId?: string; threadId?: string }) =>
  input.runId ? `run:${input.runId}` : input.threadId ? `thread:${input.threadId}` : 'conversation';

const changesKey = (input: { targetId?: string }) => input.targetId ?? 'changes';

const event = (
  key: string,
  label: string,
  defaultEnabled: boolean,
  signalType: OtelSignalType,
  orderingKey: OtelEventDefinition['orderingKey'],
  warning?: string,
): OtelEventDefinition => ({ key, label, defaultEnabled, signalType, orderingKey, warning });

export const OTEL_EVENT_CATEGORIES: readonly OtelEventCategory[] = [
  {
    key: 'conversations',
    label: 'Conversation events',
    events: [
      event('run.queued', 'Agent run queued', true, 'LOG', conversationKey),
      event('run.started', 'Agent run started', true, 'LOG', conversationKey),
      event('run.completed', 'Agent run completed', true, 'LOG', conversationKey),
      event('run.failed', 'Agent run failed', true, 'LOG', conversationKey),
      event('thread.created', 'Conversation created', true, 'LOG', conversationKey),
      event('thread.archived', 'Conversation archived', true, 'LOG', conversationKey),
    ],
  },
  {
    key: 'content',
    label: 'Content logs',
    events: [
      event(
        'content_logs',
        'Message and tool content',
        false,
        'LOG',
        conversationKey,
        'Emits message text and tool inputs/outputs to your endpoint. This data may contain PII/PHI — enable only if your observability destination meets your compliance requirements.',
      ),
    ],
  },
  {
    key: 'system_changes',
    label: 'System changes',
    events: [
      ...[
        'kb.updated',
        'kb.created',
        'kb.archived',
        'kb.page_saved',
        'kb.page_created',
        'kb.page_renamed',
        'kb.page_moved',
        'kb.page_deleted',
        'kb.page_reviewed',
        'routine.created',
        'routine.updated',
        'routine.deleted',
        'routine.schedule_paused',
        'routine.schedule_resumed',
        'workstream.collaborator_added',
        'workstream.collaborator_removed',
        'file.write',
        'file.patch',
        'acl.grant',
        'acl.revoke',
        'connection.token_issued',
        'connection.token_refreshed',
        'egress.policy_updated',
        'egress.handle_issued',
        'egress.handle_revoked',
        'trigger.created',
        'trigger.updated',
        'trigger.deleted',
        'sync.pipeline_created',
        'sync.pipeline_updated',
        'sync.pipeline_disconnected',
        'sync.pipeline_collaborator_granted',
        'sync.pipeline_collaborator_revoked',
        'sync.pipeline_default_role_changed',
        'sync.run_triggered',
        'sync.run_failed',
        'data_export.triggered',
      ].map((key) => event(key, key, false, 'LOG', changesKey)),
    ],
  },
  {
    key: 'metrics',
    label: 'Metrics',
    events: [event('metrics', 'Operational metrics', false, 'METRIC', () => 'metrics')],
  },
];

export const OTEL_EVENT_REGISTRY = OTEL_EVENT_CATEGORIES.flatMap((category) => category.events);
export const OTEL_EVENT_KEYS = new Set(OTEL_EVENT_REGISTRY.map((definition) => definition.key));

export function findOtelEvent(key: string): OtelEventDefinition | undefined {
  return OTEL_EVENT_REGISTRY.find((definition) => definition.key === key);
}

export function registryForAdmin() {
  return OTEL_EVENT_CATEGORIES.map((category) => ({
    key: category.key,
    label: category.label,
    events: category.events.map(({ key, label, defaultEnabled, warning }) => ({
      key,
      label,
      defaultEnabled,
      warning,
    })),
  }));
}
