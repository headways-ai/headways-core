import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CONNECTION_CONSUMERS,
  connectionAllowsConsumer,
  readAllowedConsumers,
  setAllowedConsumers,
} from './connection-grants.js';
import type { SpiceDbClient } from './spicedb.js';

type Update = Parameters<SpiceDbClient['writeRelationships']>[0]['updates'][number];

function fakeClient(initial: string[] = []) {
  const state = new Set(initial);
  const writes: Update[] = [];
  const client = {
    async lookupSubjects() {
      return { subjectIds: [...state], zedToken: 'z-read' };
    },
    async writeRelationships(args: { updates: Update[] }) {
      writes.push(...args.updates);
      for (const update of args.updates) {
        const id = update.relationship.subject.object.objectId;
        if (update.operation === 'TOUCH') state.add(id);
        if (update.operation === 'DELETE') state.delete(id);
      }
      return { zedToken: 'z-write' };
    },
    async checkPermission(args: { subject: { object: { objectId: string } } }) {
      return { allowed: state.has(args.subject.object.objectId), zedToken: 'z-check' };
    },
  } as unknown as SpiceDbClient;
  return { client, writes, state };
}

describe('readAllowedConsumers', () => {
  it('returns only the known consumers, sorted', async () => {
    const { client } = fakeClient(['messaging', 'data_sync', 'unknown_thing']);
    const result = await readAllowedConsumers(client, 'conn-1');
    expect(result.consumers).toEqual(['data_sync', 'messaging']);
    expect(result.zedToken).toBe('z-read');
  });

  it('fails closed when no policy exists', async () => {
    const { client } = fakeClient([]);
    expect((await readAllowedConsumers(client, 'conn-1')).consumers).toEqual([]);
  });
});

describe('setAllowedConsumers', () => {
  it('replaces the set exactly and ignores unknown kinds', async () => {
    const { client, writes, state } = fakeClient(['agent']);
    const result = await setAllowedConsumers(client, {
      connectionId: 'conn-1',
      consumers: ['messaging', 'data_sync', 'bogus' as never],
    });
    expect(result).toEqual({ consumers: ['data_sync', 'messaging'], zedToken: 'z-write' });
    expect([...state].sort()).toEqual(['data_sync', 'messaging']);
    expect(
      writes.some(
        (w) => w.operation === 'DELETE' && w.relationship.subject.object.objectId === 'agent',
      ),
    ).toBe(true);
    expect(writes.some((w) => w.relationship.relation === 'allowed_consumer')).toBe(true);
    const keys = writes.map(
      (w) => `${w.relationship.resource.objectId}:${w.relationship.subject.object.objectId}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('clearing the set removes every consumer without touching the credential', async () => {
    const { client, state } = fakeClient(['agent', 'messaging']);
    const result = await setAllowedConsumers(client, { connectionId: 'conn-1', consumers: [] });
    expect(result.consumers).toEqual([]);
    expect([...state]).toEqual([]);
  });
});

describe('connectionAllowsConsumer', () => {
  it('reports the current verdict and threads the consistency token', async () => {
    const { client } = fakeClient(['messaging']);
    const allowed = await connectionAllowsConsumer(client, {
      connectionId: 'conn-1',
      consumer: 'messaging',
      atLeastAsFresh: 'z-read',
    });
    expect(allowed).toMatchObject({ allowed: true, zedToken: 'z-check' });

    const denied = await connectionAllowsConsumer(client, {
      connectionId: 'conn-1',
      consumer: 'agent',
    });
    expect(denied.allowed).toBe(false);
  });
});

describe('schema definition', () => {
  it('declares the consumer relation, consume permission and typed marker', () => {
    const schema = readFileSync(new URL('../../db/spicedb/schema.zed', import.meta.url), 'utf8');
    expect(schema).toContain('relation allowed_consumer: connection_consumer');
    expect(schema).toContain('permission consume = allowed_consumer');
    expect(schema).toContain('definition connection_consumer {}');
  });

  it('keeps the consumer set closed to the three trusted operations', () => {
    expect([...CONNECTION_CONSUMERS]).toEqual(['data_sync', 'agent', 'messaging']);
  });
});
