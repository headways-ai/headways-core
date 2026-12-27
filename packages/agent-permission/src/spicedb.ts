/**
 * Thin SpiceDB client wrapper.
 *
 * Wraps `@authzed/authzed-node` v1 client and threads ZedToken through every
 * read so callers can pin a per-request consistency boundary.
 */
import { v1 } from '@authzed/authzed-node';

export type CreateSpiceDbClientOpts = {
  endpoint: string;
  token: string;
  /** Plaintext gRPC (local dev / in-cluster pre-mTLS). */
  insecure?: boolean;
};

export interface SpiceDbClient {
  checkPermission(args: {
    resource: { objectType: string; objectId: string };
    permission: string;
    subject: { object: { objectType: string; objectId: string }; optionalRelation?: string };
    consistency?: { atLeastAsFresh?: string };
  }): Promise<{ allowed: boolean; zedToken: string }>;

  writeRelationships(args: {
    updates: Array<{
      operation: 'CREATE' | 'TOUCH' | 'DELETE';
      relationship: {
        resource: { objectType: string; objectId: string };
        relation: string;
        subject: { object: { objectType: string; objectId: string }; optionalRelation?: string };
      };
    }>;
  }): Promise<{ zedToken: string }>;

  deleteRelationships(args: {
    filter: { resourceType: string; optionalResourceId?: string; optionalRelation?: string };
  }): Promise<{ zedToken: string }>;

  lookupSubjects(args: {
    resource: { objectType: string; objectId: string };
    permission: string;
    subjectObjectType: string;
  }): Promise<{ subjectIds: string[]; zedToken: string }>;

  lookupResources(args: {
    resourceObjectType: string;
    permission: string;
    subject: { object: { objectType: string; objectId: string }; optionalRelation?: string };
  }): Promise<{ resourceIds: string[]; zedToken: string }>;

  checkBulkPermissions(args: {
    items: Array<{
      resource: { objectType: string; objectId: string };
      permission: string;
      subject: { object: { objectType: string; objectId: string }; optionalRelation?: string };
    }>;
  }): Promise<{ allowed: boolean[]; zedToken: string }>;

  readRelationships(args: {
    resourceType: string;
    optionalResourceIdPrefix?: string;
    optionalRelation?: string;
  }): Promise<{ resourceIds: string[]; zedToken: string }>;

  writeSchema(args: { schema: string }): Promise<{ zedToken: string }>;
  readSchema(): Promise<{ schemaText: string; zedToken: string }>;
}

function isLocal(endpoint: string): boolean {
  return /(^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/.test(endpoint);
}

/** Real SpiceDB client over `@authzed/authzed-node` v1. */
export function createSpiceDbClient(opts: CreateSpiceDbClientOpts): SpiceDbClient {
  const security = isLocal(opts.endpoint)
    ? v1.ClientSecurity.INSECURE_LOCALHOST_ALLOWED
    : opts.insecure
      ? v1.ClientSecurity.INSECURE_PLAINTEXT_CREDENTIALS
      : v1.ClientSecurity.SECURE;
  const client = v1.NewClient(opts.token, opts.endpoint, security);
  const promises = (
    client as unknown as {
      promises: {
        checkPermission: (req: unknown) => Promise<unknown>;
        writeRelationships: (req: unknown) => Promise<unknown>;
        deleteRelationships: (req: unknown) => Promise<unknown>;
        lookupSubjects: (req: unknown) => Promise<unknown[]>;
        lookupResources: (req: unknown) => Promise<unknown[]>;
        checkBulkPermissions: (req: unknown) => Promise<unknown>;
        readRelationships: (req: unknown) => Promise<unknown[]>;
        writeSchema: (req: unknown) => Promise<unknown>;
        readSchema: (req: unknown) => Promise<unknown>;
      };
    }
  ).promises;

  const opFor: Record<'CREATE' | 'TOUCH' | 'DELETE', v1.RelationshipUpdate_Operation> = {
    CREATE: v1.RelationshipUpdate_Operation.CREATE,
    TOUCH: v1.RelationshipUpdate_Operation.TOUCH,
    DELETE: v1.RelationshipUpdate_Operation.DELETE,
  };

  const consistency = (atLeastAsFresh?: string) =>
    atLeastAsFresh
      ? v1.Consistency.create({
          requirement: {
            oneofKind: 'atLeastAsFresh',
            atLeastAsFresh: v1.ZedToken.create({ token: atLeastAsFresh }),
          },
        })
      : v1.Consistency.create({
          requirement: { oneofKind: 'fullyConsistent', fullyConsistent: true },
        });

  return {
    async checkPermission(args) {
      const resp = (await promises.checkPermission(
        v1.CheckPermissionRequest.create({
          resource: v1.ObjectReference.create(args.resource),
          permission: args.permission,
          subject: v1.SubjectReference.create({
            object: v1.ObjectReference.create(args.subject.object),
            optionalRelation: args.subject.optionalRelation ?? '',
          }),
          consistency: consistency(args.consistency?.atLeastAsFresh),
        }),
      )) as { permissionship: number; checkedAt?: { token?: string } };
      return {
        allowed: resp.permissionship === v1.CheckPermissionResponse_Permissionship.HAS_PERMISSION,
        zedToken: resp.checkedAt?.token ?? '',
      };
    },
    async writeRelationships(args) {
      const resp = (await promises.writeRelationships(
        v1.WriteRelationshipsRequest.create({
          updates: args.updates.map((u) =>
            v1.RelationshipUpdate.create({
              operation: opFor[u.operation],
              relationship: v1.Relationship.create({
                resource: v1.ObjectReference.create(u.relationship.resource),
                relation: u.relationship.relation,
                subject: v1.SubjectReference.create({
                  object: v1.ObjectReference.create(u.relationship.subject.object),
                  optionalRelation: u.relationship.subject.optionalRelation ?? '',
                }),
              }),
            }),
          ),
        }),
      )) as { writtenAt?: { token?: string } };
      return { zedToken: resp.writtenAt?.token ?? '' };
    },
    async deleteRelationships(args) {
      const resp = (await promises.deleteRelationships(
        v1.DeleteRelationshipsRequest.create({
          relationshipFilter: v1.RelationshipFilter.create({
            resourceType: args.filter.resourceType,
            optionalResourceId: args.filter.optionalResourceId ?? '',
            optionalRelation: args.filter.optionalRelation ?? '',
          }),
        }),
      )) as { deletedAt?: { token?: string } };
      return { zedToken: resp.deletedAt?.token ?? '' };
    },
    async lookupSubjects(args) {
      const responses = (await promises.lookupSubjects(
        v1.LookupSubjectsRequest.create({
          resource: v1.ObjectReference.create(args.resource),
          permission: args.permission,
          subjectObjectType: args.subjectObjectType,
          consistency: consistency(),
        }),
      )) as Array<{ subject?: { subjectObjectId?: string }; lookedUpAt?: { token?: string } }>;
      return {
        subjectIds: responses.map((r) => r.subject?.subjectObjectId ?? '').filter(Boolean),
        zedToken: responses.at(-1)?.lookedUpAt?.token ?? '',
      };
    },
    async lookupResources(args) {
      const responses = (await promises.lookupResources(
        v1.LookupResourcesRequest.create({
          resourceObjectType: args.resourceObjectType,
          permission: args.permission,
          subject: v1.SubjectReference.create({
            object: v1.ObjectReference.create(args.subject.object),
            optionalRelation: args.subject.optionalRelation ?? '',
          }),
          consistency: consistency(),
        }),
      )) as Array<{ resourceObjectId?: string; lookedUpAt?: { token?: string } }>;
      return {
        resourceIds: responses.map((r) => r.resourceObjectId ?? '').filter(Boolean),
        zedToken: responses.at(-1)?.lookedUpAt?.token ?? '',
      };
    },
    async checkBulkPermissions(args) {
      const resp = (await promises.checkBulkPermissions(
        v1.CheckBulkPermissionsRequest.create({
          consistency: consistency(),
          items: args.items.map((it) =>
            v1.CheckBulkPermissionsRequestItem.create({
              resource: v1.ObjectReference.create(it.resource),
              permission: it.permission,
              subject: v1.SubjectReference.create({
                object: v1.ObjectReference.create(it.subject.object),
                optionalRelation: it.subject.optionalRelation ?? '',
              }),
            }),
          ),
        }),
      )) as {
        checkedAt?: { token?: string };
        pairs?: Array<{
          response?: {
            oneofKind?: 'item' | 'error';
            item?: { permissionship: number };
            error?: unknown;
          };
        }>;
      };
      // The response preserves request order, so pairs[i] answers items[i].
      // An `error` pair or a missing pair means SpiceDB couldn't decide →
      // fail-closed (denied), same as a real negative verdict.
      const pairs = resp.pairs ?? [];
      return {
        allowed: args.items.map((_, i) => {
          const p = pairs[i]?.response;
          if (p?.oneofKind !== 'item') return false;
          return p.item?.permissionship === v1.CheckPermissionResponse_Permissionship.HAS_PERMISSION;
        }),
        zedToken: resp.checkedAt?.token ?? '',
      };
    },
    async readRelationships(args) {
      const responses = (await promises.readRelationships(
        v1.ReadRelationshipsRequest.create({
          relationshipFilter: v1.RelationshipFilter.create({
            resourceType: args.resourceType,
            optionalResourceIdPrefix: args.optionalResourceIdPrefix ?? '',
            optionalRelation: args.optionalRelation ?? '',
          }),
          consistency: consistency(),
        }),
      )) as Array<{
        relationship?: { resource?: { objectId?: string } };
        readAt?: { token?: string };
      }>;
      return {
        resourceIds: responses.map((r) => r.relationship?.resource?.objectId ?? '').filter(Boolean),
        zedToken: responses.at(-1)?.readAt?.token ?? '',
      };
    },
    async writeSchema(args) {
      const resp = (await promises.writeSchema(
        v1.WriteSchemaRequest.create({ schema: args.schema }),
      )) as { writtenAt?: { token?: string } };
      return { zedToken: resp.writtenAt?.token ?? '' };
    },
    async readSchema() {
      const resp = (await promises.readSchema(
        v1.ReadSchemaRequest.create(),
      )) as { schemaText?: string; readAt?: { token?: string } };
      return { schemaText: resp.schemaText ?? '', zedToken: resp.readAt?.token ?? '' };
    },
  };
}

let cached: SpiceDbClient | null | undefined;

/**
 * Env-based singleton (`SPICEDB_ENDPOINT` / `SPICEDB_TOKEN`). Returns null when
 * unconfigured so callers can fail closed rather than silently allow.
 */
export function getSpiceDbClientFromEnv(): SpiceDbClient | null {
  if (cached !== undefined) return cached;
  const endpoint = process.env.SPICEDB_ENDPOINT?.trim();
  const token = process.env.SPICEDB_TOKEN?.trim();
  if (!endpoint || !token) {
    cached = null;
    return cached;
  }
  cached = createSpiceDbClient({
    endpoint,
    token,
    insecure:
      process.env.SPICEDB_INSECURE === '1' ||
      process.env.SPICEDB_INSECURE?.toLowerCase() === 'true',
  });
  return cached;
}
