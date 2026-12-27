import { expect, it } from 'vitest';
import { mapConversationAudit, mapConversationSpan, resourceAttributes } from '../src/index.js';

it('emits contract resource, severity, and log-trace correlation attributes', () => {
  const audit = {
    id: 'evt',
    orgId: 'org',
    action: 'run.failed',
    createdAt: '2026-01-01T00:00:00Z',
    targetRef: { runId: 'run', threadId: 'thread' },
  };
  const log = mapConversationAudit(audit);
  const span = mapConversationSpan(audit);
  expect(resourceAttributes({ organizationId: 'org' })).toMatchObject({
    'service.name': 'headways',
    'headways.org.id': 'org',
  });
  expect(log.severityText).toBe('ERROR');
  expect(span).toMatchObject({
    traceId: 'run',
    status: 'ERROR',
    attributes: { 'headways.audit.event_id': 'evt' },
  });
});
