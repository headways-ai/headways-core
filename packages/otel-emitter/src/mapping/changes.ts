import type { ConversationAudit, ConversationLog } from './conversation.js';

export function mapChangeAudit(audit: ConversationAudit): ConversationLog {
  const target = audit.targetRef ?? {};
  const attributes: Record<string, string> = {
    'headways.audit.code': audit.action,
    'headways.audit.event_id': audit.id,
    'headways.org.id': audit.orgId,
    'headways.target.type': String(target.type ?? 'unknown'),
    'headways.target.id': String(target.id ?? 'unknown'),
  };
  if (audit.actorUserId) attributes['headways.actor.id'] = audit.actorUserId;
  return {
    signalType: 'LOG',
    orderingKey: String(target.id ?? 'changes'),
    timestamp: new Date(audit.createdAt).toISOString(),
    severityText: 'INFO',
    body: `system change: ${audit.action}`,
    attributes,
  };
}
