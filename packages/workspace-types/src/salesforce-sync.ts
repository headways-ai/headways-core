/**
 * Admin-facing Check preview. Carries the query's projected columns and the
 * first few matching rows so the author can eyeball the result before creating
 * the sync — never the credential, the query text, or unprojected fields.
 */
export type SalesforceQueryPreview = {
  columns: string[];
  rows: Record<string, string | number | boolean | null>[];
};

/** A Check's constraint reasons; the UI copy map is keyed here so a new one fails to compile. */
export const SALESFORCE_QUERY_CONSTRAINT_REASONS = [
  // Query shape and syntax.
  'query_empty',
  'query_too_large',
  'query_unparseable',
  'query_not_a_select',
  'query_multiple_statements',
  'query_wildcard',
  'query_unsupported_clause',
  'query_too_many_fields',
  'query_field_invalid',
  'query_field_duplicate',
  'query_missing_required_field',
  'query_predicate_too_deep',
  'query_predicate_invalid',
  'query_filter_on_system_modstamp',
  'query_budget_exceeded',
  // Objects and fields this identity cannot read.
  'object_not_queryable',
  'object_not_replicable',
  'field_unknown',
  'field_not_queryable',
  'field_not_filterable',
  // Parent relationships.
  'parent_relationship_unknown',
  'parent_relationship_ambiguous',
  'parent_not_change_tracked',
  'parent_lookup_not_filterable',
  'parent_field_unknown',
  'parent_field_not_queryable',
  'parent_field_not_filterable',
  // The provider refused an otherwise well-formed query.
  'query_rejected',
] as const;

export type SalesforceQueryConstraintReason = (typeof SALESFORCE_QUERY_CONSTRAINT_REASONS)[number];
