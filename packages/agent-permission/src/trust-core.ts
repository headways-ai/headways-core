/**
 * Generic SpiceDB trust core — the tuple-write half of an entity's ACL.
 *
 * Every entity (routine, skill, KB folder/page, …) that puts its collaborator
 * roles on the SpiceDB graph needs the same three SpiceDB operations:
 *   1. seed `org` + `owner` tuples at create time,
 *   2. grant a role (exclusive: demotion deletes the old relation before
 *      touching the new one, so SpiceDB actually drops the old permission),
 *   3. revoke a role (delete the relation).
 *
 * The Postgres roster writes and the origin-workstream mirror are *not* here —
 * those stay entity-specific (`XCollaborator` tables differ, KB has no origin
 * workstream, etc.). Each entity's ownership module owns that glue and calls
 * into this core for the graph half. The fourth entity becomes an `EntitySpec`
 * away, not a copy-paste.
 *
 * Flat entities (routine, skill) use `FlatEntitySpec`. Hierarchical entities
 * (KB folder→page) will add a `parentRelation` arm in a follow-up.
 */
import type { SpiceDbClient } from './spicedb.js';

export type Relationship = {
  resource: { objectType: string; objectId: string };
  relation: string;
  subject: {
    object: { objectType: string; objectId: string };
    optionalRelation?: string;
  };
};

export type FlatEntitySpec = {
  /** SpiceDB object type, e.g. 'routine' | 'skill'. */
  objectType: string;
  /** Role → SpiceDB relation name. Identity for routine/skill; KB maps commenter→commenter. */
  roleToRelation: Record<string, string>;
};

export function rel(
  resourceType: string,
  resourceId: string,
  relation: string,
  subjectType: string,
  subjectId: string,
  subjectRelation?: string,
): Relationship {
  return {
    resource: { objectType: resourceType, objectId: resourceId },
    relation,
    subject: {
      object: { objectType: subjectType, objectId: subjectId },
      optionalRelation: subjectRelation,
    },
  };
}

export function touch(relationship: Relationship) {
  return { operation: 'TOUCH' as const, relationship };
}

/** Map a role to the SpiceDB relation name for this entity. */
export function relationForRole(spec: FlatEntitySpec, role: string): string {
  return spec.roleToRelation[role] ?? role;
}

/**
 * Seed the SpiceDB tuple set for a freshly-created entity: org link + owner.
 * Called once at creation. Idempotent (TOUCH).
 */
export async function createTuples(
  spec: FlatEntitySpec,
  client: SpiceDbClient,
  args: { resourceId: string; orgId: string; ownerId: string },
): Promise<{ zedToken: string }> {
  const updates = [
    touch(rel(spec.objectType, args.resourceId, 'org', 'organization', args.orgId)),
    touch(rel(spec.objectType, args.resourceId, 'owner', 'user', args.ownerId)),
  ];
  const { zedToken } = await client.writeRelationships({ updates });
  return { zedToken };
}

/**
 * Grant a role on an entity — exclusive: if the subject already holds a
 * *different* role, the old relation is deleted before the new one is touched,
 * so a demotion (owner→editor) actually drops `manage`. Pass the subject's
 * current role (from the Postgres roster) so the core can compute the delete.
 * Returns the ZedToken for read-after-write consistency.
 */
export async function grantRole(
  spec: FlatEntitySpec,
  client: SpiceDbClient,
  args: {
    resourceId: string;
    userId: string;
    role: string;
    /** Subject's current role, if any (drives the exclusive delete). */
    currentRole?: string;
  },
): Promise<{ zedToken: string }> {
  const updates: Relationship[] = [];
  if (args.currentRole && args.currentRole !== args.role) {
    updates.push(
      rel(spec.objectType, args.resourceId, relationForRole(spec, args.currentRole), 'user', args.userId),
    );
  }
  updates.push(
    rel(spec.objectType, args.resourceId, relationForRole(spec, args.role), 'user', args.userId),
  );

  const { zedToken } = await client.writeRelationships({
    updates: updates.map((r, i) =>
      i === 0 && updates.length > 1 ? { operation: 'DELETE' as const, relationship: r } : touch(r),
    ),
  });
  return { zedToken };
}

/**
 * Revoke a role: delete the SpiceDB relation. The caller resolves the role to
 * revoke (the subject's current active role from the roster) and handles the
 * Postgres soft-remove + last-owner guard.
 */
export async function revokeRole(
  spec: FlatEntitySpec,
  client: SpiceDbClient,
  args: { resourceId: string; userId: string; role: string },
): Promise<{ zedToken: string }> {
  const { zedToken } = await client.writeRelationships({
    updates: [
      {
        operation: 'DELETE',
        relationship: rel(
          spec.objectType,
          args.resourceId,
          relationForRole(spec, args.role),
          'user',
          args.userId,
        ),
      },
    ],
  });
  return { zedToken };
}

/**
 * Delete every SpiceDB relationship for this resource (org link + all role
 * grants). Called on entity archive/delete so the graph doesn't leak tuples
 * pointing at a gone resource. Scope by resourceId so we never wipe a type.
 */
export async function deleteAllTuples(
  spec: FlatEntitySpec,
  client: SpiceDbClient,
  args: { resourceId: string },
): Promise<{ zedToken: string }> {
  const { zedToken } = await client.deleteRelationships({
    filter: { resourceType: spec.objectType, optionalResourceId: args.resourceId },
  });
  return { zedToken };
}