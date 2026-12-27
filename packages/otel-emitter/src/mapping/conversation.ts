import type { ContentInclusion } from './content.js';
import { applyContentInclusion } from './content.js';

export type ConversationAudit = {
  id: string;
  action: string;
  createdAt: Date | string;
  orgId: string;
  actorUserId?: string | null;
  targetRef?: Record<string, unknown>;
  metadata?: Record<string, unknown> | null;
};

export type ConversationLog = {
  signalType: 'LOG';
  orderingKey: string;
  timestamp: string;
  severityText: 'INFO' | 'WARN' | 'ERROR';
  body: string;
  attributes: Record<string, string>;
  traceId?: string;
  spanId?: string;
};

export type ConversationSpan = {
  signalType: 'SPAN';
  orderingKey: string;
  traceId: string;
  spanId: string;
  name: string;
  startTime: string;
  endTime: string;
  attributes: Record<string, string>;
  status: 'OK' | 'ERROR';
};

const severityFor = (action: string): ConversationLog['severityText'] =>
  action.endsWith('.failed') ? 'ERROR' : action.endsWith('.cancelled') ? 'WARN' : 'INFO';

export function mapMessageContent(
  audit: ConversationAudit & { contentInclusion: ContentInclusion },
): ConversationLog | null {
  if (audit.contentInclusion !== 'FULL_CONTENT') return null;
  const metadata = audit.metadata ?? {};
  const threadId = String(audit.targetRef?.id ?? metadata.threadId ?? '');
  const text = typeof metadata.messageText === 'string' ? metadata.messageText : '';
  if (!text) return null;
  const attributes: Record<string, string> = {
    'headways.audit.code': 'content_logs',
    'headways.audit.event_id': audit.id,
    'headways.org.id': audit.orgId,
  };
  if (audit.actorUserId) attributes['headways.user.id'] = audit.actorUserId;
  if (threadId) attributes['headways.conversation.id'] = threadId;
  if (typeof metadata.messageId === 'string') attributes['headways.message.id'] = metadata.messageId;
  return {
    signalType: 'LOG',
    orderingKey: threadId ? `thread:${threadId}` : 'conversation',
    timestamp: new Date(audit.createdAt).toISOString(),
    severityText: 'INFO',
    body: text,
    attributes,
  };
}

export function mapConversationAudit(
  audit: ConversationAudit,
  contentInclusion: ContentInclusion = 'METADATA_ONLY',
): ConversationLog {
  const metadata = applyContentInclusion(audit.metadata ?? {}, contentInclusion);
  const target = audit.targetRef ?? {};
  const runId = String(target.runId ?? target.agentRunId ?? metadata.runId ?? '');
  const threadId = String(target.threadId ?? metadata.threadId ?? '');
  const attributes: Record<string, string> = {
    'headways.audit.code': audit.action,
    'headways.audit.event_id': audit.id,
    'headways.org.id': audit.orgId,
  };
  if (audit.actorUserId) attributes['headways.user.id'] = audit.actorUserId;
  if (threadId) attributes['headways.conversation.id'] = threadId;
  if (runId) attributes['headways.run.id'] = runId;
  if (typeof metadata.skillSlug === 'string')
    attributes['headways.skill.slug'] = metadata.skillSlug;
  if (typeof metadata.toolName === 'string') attributes['headways.tool.name'] = metadata.toolName;

  return {
    signalType: 'LOG',
    orderingKey: runId ? `run:${runId}` : threadId ? `thread:${threadId}` : 'conversation',
    timestamp: new Date(audit.createdAt).toISOString(),
    severityText: severityFor(audit.action),
    body: audit.action.replace('.', ' '),
    attributes,
    traceId: runId || undefined,
    spanId: runId ? audit.id : undefined,
  };
}

export function mapConversationSpan(audit: ConversationAudit): ConversationSpan | null {
  if (
    !['run.completed', 'run.failed', 'run.cancelled'].includes(audit.action) ||
    typeof (audit.targetRef ?? {}).runId !== 'string'
  )
    return null;
  const runId = String((audit.targetRef ?? {}).runId);
  const timestamp = new Date(audit.createdAt).toISOString();
  const metadata = audit.metadata ?? {};
  const startTime =
    typeof metadata.startedAt === 'string'
      ? new Date(metadata.startedAt).toISOString()
      : timestamp;
  return {
    signalType: 'SPAN',
    orderingKey: `run:${runId}`,
    traceId: runId,
    spanId: audit.id,
    name: 'agent_run',
    startTime,
    endTime: timestamp,
    attributes: {
      'headways.run.id': runId,
      'headways.audit.code': audit.action,
      'headways.audit.event_id': audit.id,
    },
    status: audit.action === 'run.failed' ? 'ERROR' : 'OK',
  };
}
