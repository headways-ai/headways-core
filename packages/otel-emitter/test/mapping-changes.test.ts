import { expect, it } from 'vitest';
import { mapChangeAudit } from '../src/index.js';

it('maps system changes to descriptors without target content', () => {
  const log = mapChangeAudit({
    id: 'evt',
    orgId: 'org',
    action: 'kb.updated',
    createdAt: new Date(0),
    actorUserId: 'user',
    targetRef: { type: 'kb', id: 'kb1', content: 'must not ship' },
    metadata: { diff: 'must not ship' },
  });
  expect(log.attributes).toMatchObject({
    'headways.actor.id': 'user',
    'headways.target.type': 'kb',
    'headways.target.id': 'kb1',
  });
  expect(JSON.stringify(log)).not.toContain('must not ship');
});
