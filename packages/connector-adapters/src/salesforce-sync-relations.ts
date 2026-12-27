import type { CheckedSalesforceQuery } from './salesforce-sync-query.js';
import type { SalesforceSyncReader } from './salesforce-sync-read.js';

export type SalesforceQueryRelation = {
  /** Relationship name as written in the query (`Account`). */
  relationship: string;
  /** Referenced object API name from Describe (`Account`). */
  object: string;
  /** Root lookup field (`AccountId`) — the join key for changed parents. */
  lookupField: string;
};

/** A query whose relationships cannot be used by the sync. */
export type SalesforceRelationProblem =
  | 'parent_relationship_unknown'
  | 'parent_relationship_ambiguous'
  | 'parent_not_change_tracked'
  | 'parent_lookup_not_filterable'
  | 'parent_field_unknown'
  | 'parent_field_not_queryable'
  | 'parent_field_not_filterable';

export type SalesforceRelationResolution =
  | { ok: true; relations: SalesforceQueryRelation[] }
  /** `detail` is the identifier the admin can act on (a field or relationship). */
  | { ok: false; reason: SalesforceRelationProblem; detail?: string };

export async function resolveSalesforceQueryRelations(
  reader: SalesforceSyncReader,
  query: CheckedSalesforceQuery,
): Promise<SalesforceRelationResolution> {
  if (query.relationships.length === 0) return { ok: true, relations: [] };

  const root = await reader.describeObject(query.object);
  const relations: SalesforceQueryRelation[] = [];

  for (const relationship of query.relationships) {
    const lookup = root.fields.find(
      (field) => field.relationshipName?.toLowerCase() === relationship.toLowerCase(),
    );
    if (!lookup) {
      return { ok: false, reason: 'parent_relationship_unknown', detail: relationship };
    }
    if (lookup.referenceTo.length !== 1) {
      return { ok: false, reason: 'parent_relationship_ambiguous', detail: relationship };
    }
    // Changed parents are found with `lookup IN (…)`, so the lookup must be filterable.
    if (!lookup.filterable) {
      return { ok: false, reason: 'parent_lookup_not_filterable', detail: lookup.name };
    }

    const object = lookup.referenceTo[0]!;
    const parent = await reader.describeObject(object);
    if (!parent.queryable || !parent.replicateable) {
      return { ok: false, reason: 'parent_not_change_tracked', detail: object };
    }

    const prefix = `${relationship.toLowerCase()}.`;
    const local = (path: string): string => path.slice(relationship.length + 1);
    const selected = query.fields
      .filter((path) => path.toLowerCase().startsWith(prefix))
      .map(local);
    const filtered = query.predicateFields
      .filter((path) => path.toLowerCase().startsWith(prefix))
      .map(local);
    const byName = new Map(parent.fields.map((field) => [field.name.toLowerCase(), field]));
    // One pass over the parent paths: a predicate field must also be filterable.
    const filterable = new Set(filtered.map((name) => name.toLowerCase()));
    const paths = new Map<string, string>();
    for (const name of [...selected, ...filtered]) {
      if (!paths.has(name.toLowerCase())) paths.set(name.toLowerCase(), name);
    }

    for (const [key, name] of paths) {
      const detail = `${relationship}.${name}`;
      const meta = byName.get(key);
      if (!meta) return { ok: false, reason: 'parent_field_unknown', detail };
      if (!meta.queryable || meta.calculated) {
        return { ok: false, reason: 'parent_field_not_queryable', detail };
      }
      if (filterable.has(key) && !meta.filterable) {
        return { ok: false, reason: 'parent_field_not_filterable', detail };
      }
    }

    relations.push({ relationship, object, lookupField: lookup.name });
  }

  return { ok: true, relations };
}
