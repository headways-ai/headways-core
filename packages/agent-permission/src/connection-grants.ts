/**
 * SpiceDB dual-write for connection authz (`connection#use` / `#manage`):
 *   personal: owner + accountable_owner + org
 *   org:      accountable_owner + org (+ user_grant per authorized principal)
 *
 * Lives here (not apps/api) so every writer — API connect routes, the demo
 * seed, and the web invite-accept hook — shares one implementation. `use` has
 * no org-membership cascade, so every authorized principal is granted explicitly.
 */
import type { SpiceDbClient } from './spicedb.js';

export type ConnectionGrantInput = {
  connectionId: string;
  orgId: string;
  identity: 'personal' | 'org';
  /** Acting principal — required for personal, omitted for org. */
  ownerUserId?: string | null;
  accountableOwnerUserId: string;
  /** Explicit per-user use grants (org connections). */
  userGrants?: string[];
};

export async function writeConnectionGrants(
  client: SpiceDbClient,
  input: ConnectionGrantInput,
): Promise<{ zedToken: string }> {
  const conn = { objectType: 'connection', objectId: input.connectionId };
  const updates: Parameters<SpiceDbClient['writeRelationships']>[0]['updates'] = [
    {
      operation: 'TOUCH',
      relationship: {
        resource: conn,
        relation: 'org',
        subject: { object: { objectType: 'organization', objectId: input.orgId } },
      },
    },
    {
      operation: 'TOUCH',
      relationship: {
        resource: conn,
        relation: 'accountable_owner',
        subject: { object: { objectType: 'user', objectId: input.accountableOwnerUserId } },
      },
    },
  ];
  if (input.identity === 'personal' && input.ownerUserId) {
    updates.push({
      operation: 'TOUCH',
      relationship: {
        resource: conn,
        relation: 'owner',
        subject: { object: { objectType: 'user', objectId: input.ownerUserId } },
      },
    });
  }
  for (const uid of input.userGrants ?? []) {
    updates.push({
      operation: 'TOUCH',
      relationship: {
        resource: conn,
        relation: 'user_grant',
        subject: { object: { objectType: 'user', objectId: uid } },
      },
    });
  }
  return client.writeRelationships({ updates });
}

/** Remove all relationships for a connection (on revoke). */
export async function deleteConnectionGrants(
  client: SpiceDbClient,
  connectionId: string,
): Promise<{ zedToken: string }> {
  return client.deleteRelationships({
    filter: { resourceType: 'connection', optionalResourceId: connectionId },
  });
}

/** The principal-bound gate: may this user exercise this connection? */
export async function checkConnectionUse(
  client: SpiceDbClient,
  connectionId: string,
  userId: string,
  zedToken?: string,
): Promise<boolean> {
  const res = await client.checkPermission({
    resource: { objectType: 'connection', objectId: connectionId },
    permission: 'use',
    subject: { object: { objectType: 'user', objectId: userId } },
    consistency: zedToken ? { atLeastAsFresh: zedToken } : undefined,
  });
  return res.allowed;
}
/** Trusted business consumers of a connection credential. */
export const CONNECTION_CONSUMERS = ['data_sync', 'agent', 'messaging'] as const;
export type ConnectionConsumer = (typeof CONNECTION_CONSUMERS)[number];

function isConnectionConsumer(value: string): value is ConnectionConsumer {
  return (CONNECTION_CONSUMERS as readonly string[]).includes(value);
}

/**
 * Consumers currently authorized for a connection. A missing/absent policy
 * yields an empty list (fail closed) — never a default grant.
 */
export async function readAllowedConsumers(
  client: SpiceDbClient,
  connectionId: string,
): Promise<{ consumers: ConnectionConsumer[]; zedToken: string }> {
  const result = await client.lookupSubjects({
    resource: { objectType: 'connection', objectId: connectionId },
    permission: 'consume',
    subjectObjectType: 'connection_consumer',
  });
  return {
    consumers: [...new Set(result.subjectIds.filter(isConnectionConsumer))].sort(),
    zedToken: result.zedToken,
  };
}

/**
 * Replace the consumer set for a connection. Callers must already have proven
 * manage + org-admin authority and must treat the returned ZedToken as the
 * read-after-write boundary for follow-on checks.
 */
export async function setAllowedConsumers(
  client: SpiceDbClient,
  input: { connectionId: string; consumers: readonly ConnectionConsumer[] },
): Promise<{ consumers: ConnectionConsumer[]; zedToken: string }> {
  const wanted = new Set(input.consumers.filter(isConnectionConsumer));
  // One operation per relationship. SpiceDB rejects a DELETE and a TOUCH of the
  // same tuple in one WriteRelationships request.
  const updates = CONNECTION_CONSUMERS.map((consumer) => {
    const relationship = {
      resource: { objectType: 'connection', objectId: input.connectionId },
      relation: 'allowed_consumer',
      subject: { object: { objectType: 'connection_consumer', objectId: consumer } },
    };
    return {
      operation: (wanted.has(consumer) ? 'TOUCH' : 'DELETE') as 'TOUCH' | 'DELETE',
      relationship,
    };
  });
  const { zedToken } = await client.writeRelationships({ updates });
  return { consumers: [...wanted].sort(), zedToken };
}

/** Single-consumer gate used at credential and external-action boundaries. */
export async function connectionAllowsConsumer(
  client: SpiceDbClient,
  args: { connectionId: string; consumer: ConnectionConsumer; atLeastAsFresh?: string },
): Promise<{ allowed: boolean; zedToken: string }> {
  return client.checkPermission({
    resource: { objectType: 'connection', objectId: args.connectionId },
    permission: 'consume',
    subject: {
      object: { objectType: 'connection_consumer', objectId: args.consumer },
    },
    ...(args.atLeastAsFresh ? { consistency: { atLeastAsFresh: args.atLeastAsFresh } } : {}),
  });
}
