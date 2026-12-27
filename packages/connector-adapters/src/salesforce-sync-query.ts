/**
 * Salesforce Data Sync query compiler (v1). Admins author one bounded SOQL
 * `SELECT`; Headways parses it into a typed shape and re-serializes every
 * request from that shape, so a saved query can never smuggle in paging,
 * ordering, limits, or a second statement. The parse tree is never exposed —
 * callers only get an opaque compiler that renders the sync-owned probes.
 */
import {
  SALESFORCE_DEFAULT_API_VERSION,
  SALESFORCE_SYNC_REQUEST_BUDGET_BYTES,
} from './salesforce-sync-limits.js';

export const SALESFORCE_SYNC_QUERY_V1_MAX_BYTES = 4 * 1024;
export const SALESFORCE_SYNC_QUERY_V1_MAX_FIELDS = 50;
export const SALESFORCE_SYNC_QUERY_V1_MAX_DEPTH = 8;
export const SALESFORCE_SYNC_QUERY_V1_MAX_HYDRATION_IDS = 200;
/** Salesforce record ids are 15 or 18 case-sensitive alphanumerics. */
export const SALESFORCE_RECORD_ID_PATTERN = /^[A-Za-z0-9]{15,18}$/;

export type SalesforceQueryErrorCode = 'QUERY_INVALID' | 'QUERY_UNSUPPORTED';

/** A bounded reason the UI may branch on — never includes the draft text. */
export type SalesforceQueryErrorReason =
  | 'query_empty'
  | 'query_too_large'
  | 'query_unparseable'
  | 'query_not_a_select'
  | 'query_multiple_statements'
  | 'query_wildcard'
  | 'query_unsupported_clause'
  | 'query_too_many_fields'
  | 'query_field_invalid'
  | 'query_field_duplicate'
  | 'query_missing_required_field'
  | 'query_predicate_too_deep'
  | 'query_predicate_invalid'
  | 'query_filter_on_system_modstamp'
  | 'query_budget_exceeded';

export class SalesforceSyncQueryError extends Error {
  readonly code: SalesforceQueryErrorCode;
  readonly reason: SalesforceQueryErrorReason;

  constructor(code: SalesforceQueryErrorCode, reason: SalesforceQueryErrorReason, message: string) {
    super(message);
    this.name = 'SalesforceSyncQueryError';
    this.code = code;
    this.reason = reason;
  }
}

export function isSalesforceSyncQueryError(err: unknown): err is SalesforceSyncQueryError {
  return err instanceof SalesforceSyncQueryError;
}

// ── Grammar ────────────────────────────────────────────────────────────────

/** Comparison value, already narrowed to a provider-safe literal. */
type Literal =
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'date'; value: string }
  | { kind: 'datetime'; value: string };

type Comparison = {
  kind: 'cmp';
  field: string;
  operator: '=' | '!=' | '<' | '<=' | '>' | '>=';
  literal: Literal;
};

type Predicate =
  | Comparison
  | { kind: 'and'; left: Predicate; right: Predicate }
  | { kind: 'or'; left: Predicate; right: Predicate };

type Token =
  | { kind: 'ident'; value: string }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: string }
  | { kind: 'date'; value: string }
  | { kind: 'datetime'; value: string }
  | { kind: 'operator'; value: Comparison['operator'] }
  | { kind: 'punct'; value: '(' | ')' | ',' | '*' }
  | { kind: 'eof'; value: '' };

const DATE_LITERAL = /^\d{4}-\d{2}-\d{2}/;
const DATETIME_LITERAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})/;
const NUMBER_LITERAL = /^-?\d+(?:\.\d+)?/;
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * Clauses and operators outside the v1 subset. Matched against identifier
 * tokens so a string literal containing "LIMIT" is not misread.
 */
const UNSUPPORTED_KEYWORDS = new Map<string, string>([
  ['limit', 'LIMIT'],
  ['offset', 'OFFSET'],
  ['order', 'ORDER BY'],
  ['group', 'GROUP BY'],
  ['having', 'HAVING'],
  ['for', 'FOR VIEW/FOR UPDATE'],
  ['typeof', 'TYPEOF'],
  ['with', 'WITH SECURITY_ENFORCED'],
  ['distinct', 'DISTINCT'],
  ['as', 'aliases'],
  ['not', 'NOT'],
  ['in', 'IN'],
  ['like', 'LIKE'],
  ['includes', 'INCLUDES'],
  ['excludes', 'EXCLUDES'],
  ['nulls', 'NULLS FIRST/LAST'],
  ['count', 'aggregate functions'],
  ['sum', 'aggregate functions'],
  ['avg', 'aggregate functions'],
  ['min', 'aggregate functions'],
  ['max', 'aggregate functions'],
  ['format', 'FORMAT()'],
  ['tocurrency', 'conversion functions'],
  ['convertcurrency', 'conversion functions'],
  ['data', 'CATEGORY/Data functions'],
]);

const STRING_ESCAPES: Record<string, string> = {
  '\\': '\\',
  "'": "'",
  '"': '"',
  n: '\n',
  r: '\r',
  t: '\t',
};

function invalid(reason: SalesforceQueryErrorReason, message: string): never {
  throw new SalesforceSyncQueryError('QUERY_INVALID', reason, message);
}

function unsupported(reason: SalesforceQueryErrorReason, message: string): never {
  throw new SalesforceSyncQueryError('QUERY_UNSUPPORTED', reason, message);
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === "'") {
      let value = '';
      i += 1;
      let closed = false;
      while (i < input.length) {
        const c = input[i]!;
        if (c === '\\') {
          const next = input[i + 1];
          if (next === undefined || !(next in STRING_ESCAPES)) {
            invalid('query_unparseable', 'string literal has an unsupported escape');
          }
          value += STRING_ESCAPES[next]!;
          i += 2;
          continue;
        }
        if (c === "'") {
          closed = true;
          i += 1;
          break;
        }
        if (c === '\n' || c === '\r' || c === '\u0000') {
          invalid('query_unparseable', 'string literal contains a control character');
        }
        value += c;
        i += 1;
      }
      if (!closed) invalid('query_unparseable', 'string literal is not terminated');
      tokens.push({ kind: 'string', value });
      continue;
    }
    if (ch === '(' || ch === ')' || ch === ',') {
      tokens.push({ kind: 'punct', value: ch });
      i += 1;
      continue;
    }
    if (ch === '*') {
      tokens.push({ kind: 'punct', value: '*' });
      i += 1;
      continue;
    }
    if (ch === '=') {
      tokens.push({ kind: 'operator', value: '=' });
      i += 1;
      continue;
    }
    if (ch === '!' && input[i + 1] === '=') {
      tokens.push({ kind: 'operator', value: '!=' });
      i += 2;
      continue;
    }
    if (ch === '<' || ch === '>') {
      const next = input[i + 1];
      if (next === '=') {
        tokens.push({ kind: 'operator', value: ch === '<' ? '<=' : '>=' });
        i += 2;
        continue;
      }
      if (ch === '<' && next === '>') {
        unsupported('query_unsupported_clause', 'use != instead of <>');
      }
      tokens.push({ kind: 'operator', value: ch });
      i += 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < input.length && /[A-Za-z0-9_.]/.test(input[i]!)) i += 1;
      tokens.push({ kind: 'ident', value: input.slice(start, i) });
      continue;
    }
    // Numeric, date, or date-time literal. A leading `-` only introduces a
    // number; there are no unary operators in the subset.
    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(input[i + 1] ?? ''))) {
      const rest = input.slice(i);
      // A literal must end on a token boundary — otherwise `2026-12-01x` would
      // silently parse as a date followed by an identifier.
      const take = (value: string | undefined): string | null => {
        if (!value) return null;
        const after = rest[value.length];
        return after === undefined || !/[A-Za-z0-9_.:+Z-]/.test(after) ? value : null;
      };
      const datetime = take(DATETIME_LITERAL.exec(rest)?.[0]);
      if (datetime) {
        tokens.push({ kind: 'datetime', value: datetime });
        i += datetime.length;
        continue;
      }
      const date = take(DATE_LITERAL.exec(rest)?.[0]);
      if (date) {
        tokens.push({ kind: 'date', value: date });
        i += date.length;
        continue;
      }
      const number = take(NUMBER_LITERAL.exec(rest)?.[0]);
      if (number) {
        tokens.push({ kind: 'number', value: number });
        i += number.length;
        continue;
      }
    }
    invalid('query_unparseable', `unexpected character ${JSON.stringify(ch)}`);
  }
  tokens.push({ kind: 'eof', value: '' });
  return tokens;
}

class Parser {
  private pos = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[]) {}

  peek(): Token {
    return this.tokens[this.pos]!;
  }

  next(): Token {
    return this.tokens[this.pos++]!;
  }

  expectIdent(word: string): void {
    const token = this.next();
    if (token.kind !== 'ident' || token.value.toLowerCase() !== word) {
      invalid('query_not_a_select', `expected ${word.toUpperCase()}`);
    }
  }

  parse(): { object: string; fields: string[]; predicate: Predicate | null } {
    this.expectIdent('select');
    const fields = this.parseFieldList();
    this.expectIdent('from');
    const object = this.parseObject();
    let predicate: Predicate | null = null;
    const afterObject = this.peek();
    if (afterObject.kind === 'ident' && afterObject.value.toLowerCase() === 'where') {
      this.next();
      predicate = this.parseOr();
    }
    const trailing = this.next();
    if (trailing.kind !== 'eof') {
      if (trailing.kind === 'ident' && UNSUPPORTED_KEYWORDS.has(trailing.value.toLowerCase())) {
        unsupported(
          'query_unsupported_clause',
          `${UNSUPPORTED_KEYWORDS.get(trailing.value.toLowerCase())} is not supported`,
        );
      }
      invalid('query_multiple_statements', 'only one SELECT statement is allowed');
    }
    return { object, fields, predicate };
  }

  private parseFieldList(): string[] {
    const fields: string[] = [];
    for (;;) {
      const token = this.next();
      if (token.kind === 'punct' && token.value === '*') {
        unsupported('query_wildcard', 'select explicit fields');
      }
      if (token.kind !== 'ident') invalid('query_field_invalid', 'expected a field name');
      fields.push(this.validateFieldName(token.value));
      const sep = this.next();
      if (sep.kind === 'punct' && sep.value === ',') continue;
      if (sep.kind === 'ident' && sep.value.toLowerCase() === 'from') {
        this.pos -= 1;
        return fields;
      }
      invalid('query_field_invalid', 'expected a comma or FROM');
    }
  }

  private validateFieldName(raw: string): string {
    // `Account.FirstName` is allowed: the parent gets its own change window, so
    // an edit to it still refreshes the row.
    const parts = raw.split('.');
    if (parts.length > 2) {
      unsupported('query_field_invalid', 'only one level of parent relationship is supported');
    }
    parts.forEach((part, index) => {
      const isRelationshipName = part.toLowerCase().endsWith('__r');
      // In the first position `__r` is the relationship; elsewhere it is unselectable.
      if (isRelationshipName && (parts.length === 1 || index === parts.length - 1)) {
        unsupported(
          'query_field_invalid',
          'relationship-name fields (__r) are not supported — name the parent field, e.g. Account.Name',
        );
      }
      if (!FIELD_NAME.test(part)) {
        invalid(
          'query_field_invalid',
          'field names must be stored API names, optionally qualified by one parent relationship',
        );
      }
    });
    return raw;
  }

  private parseObject(): string {
    const token = this.next();
    if (token.kind !== 'ident') invalid('query_not_a_select', 'expected one object name');
    if (!FIELD_NAME.test(token.value)) {
      invalid('query_not_a_select', 'object names must be API names');
    }
    if (token.value.includes('.')) {
      unsupported('query_not_a_select', 'relationship queries are not supported');
    }
    return token.value;
  }

  private parseOr(): Predicate {
    let left = this.parseAnd();
    for (;;) {
      const token = this.peek();
      if (token.kind !== 'ident' || token.value.toLowerCase() !== 'or') return left;
      this.next();
      left = { kind: 'or', left, right: this.parseAnd() };
    }
  }

  private parseAnd(): Predicate {
    let left = this.parsePrimary();
    for (;;) {
      const token = this.peek();
      if (token.kind !== 'ident' || token.value.toLowerCase() !== 'and') return left;
      this.next();
      left = { kind: 'and', left, right: this.parsePrimary() };
    }
  }

  private parsePrimary(): Predicate {
    const token = this.peek();
    if (token.kind === 'punct' && token.value === '(') {
      this.next();
      // Depth counts nesting, so `((a AND b))` is 2 — bounded independently of
      // the flattened AND/OR chain length, which is bounded by the byte cap.
      this.depth += 1;
      if (this.depth > SALESFORCE_SYNC_QUERY_V1_MAX_DEPTH) {
        unsupported(
          'query_predicate_too_deep',
          `WHERE clauses may nest at most ${SALESFORCE_SYNC_QUERY_V1_MAX_DEPTH} levels`,
        );
      }
      const inner = this.parseOr();
      const close = this.next();
      if (close.kind !== 'punct' || close.value !== ')') {
        invalid('query_predicate_invalid', 'unbalanced parentheses');
      }
      this.depth -= 1;
      return inner;
    }
    return this.parseComparison();
  }

  private parseComparison(): Predicate {
    const fieldToken = this.next();
    if (fieldToken.kind !== 'ident') {
      invalid('query_predicate_invalid', 'expected a field name in the filter');
    }
    const field = this.validateFieldName(fieldToken.value);
    // Another object's clock must not decide window membership.
    if (field.split('.').pop()!.toLowerCase() === 'systemmodstamp') {
      invalid(
        'query_filter_on_system_modstamp',
        'SystemModstamp is required in the projection but cannot be filtered on',
      );
    }
    const opToken = this.next();
    if (opToken.kind !== 'operator') {
      if (opToken.kind === 'ident' && UNSUPPORTED_KEYWORDS.has(opToken.value.toLowerCase())) {
        unsupported(
          'query_unsupported_clause',
          `${UNSUPPORTED_KEYWORDS.get(opToken.value.toLowerCase())} is not supported`,
        );
      }
      invalid('query_predicate_invalid', 'expected a comparison operator');
    }
    const literal = this.parseLiteral(field, opToken.value);
    return { kind: 'cmp', field, operator: opToken.value, literal };
  }

  private parseLiteral(field: string, operator: Comparison['operator']): Literal {
    const token = this.next();
    switch (token.kind) {
      case 'string':
        return { kind: 'string', value: token.value };
      case 'number':
        return { kind: 'number', value: token.value };
      case 'date':
        return { kind: 'date', value: token.value };
      case 'datetime':
        return { kind: 'datetime', value: token.value };
      case 'ident': {
        const upper = token.value.toUpperCase();
        if (upper === 'TRUE' || upper === 'FALSE') {
          return { kind: 'boolean', value: upper === 'TRUE' };
        }
        if (upper === 'NULL') {
          if (operator !== '=' && operator !== '!=') {
            invalid('query_predicate_invalid', 'NULL only supports = and !=');
          }
          return { kind: 'null' };
        }
        if (UNSUPPORTED_KEYWORDS.has(token.value.toLowerCase())) {
          unsupported(
            'query_unsupported_clause',
            `${UNSUPPORTED_KEYWORDS.get(token.value.toLowerCase())} is not supported`,
          );
        }
        return invalid('query_predicate_invalid', 'expected a literal value');
      }
      case 'punct':
        if (token.value === '*') unsupported('query_wildcard', 'wildcards are not supported');
        return invalid('query_predicate_invalid', 'expected a literal value');
      default:
        return invalid('query_predicate_invalid', `expected a literal for ${field}`);
    }
  }
}

// ── Rendering ──────────────────────────────────────────────────────────────

function renderString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function renderLiteral(literal: Literal): string {
  switch (literal.kind) {
    case 'string':
      return renderString(literal.value);
    case 'number':
      return literal.value;
    case 'boolean':
      return literal.value ? 'TRUE' : 'FALSE';
    case 'null':
      return 'NULL';
    case 'date':
    case 'datetime':
      return literal.value;
  }
}

function collectPredicateFields(node: Predicate, into: Set<string>): void {
  if (node.kind === 'cmp') {
    into.add(node.field);
    return;
  }
  collectPredicateFields(node.left, into);
  collectPredicateFields(node.right, into);
}

function readsRelationship(node: Predicate, relationship: string): boolean {
  const prefix = `${relationship.toLowerCase()}.`;
  if (node.kind === 'cmp') return node.field.toLowerCase().startsWith(prefix);
  return readsRelationship(node.left, relationship) || readsRelationship(node.right, relationship);
}

/**
 * Drop the filter terms a changed parent can flip while keeping the rest. An AND
 * keeps its unaffected side; an OR that reads the parent goes whole, because
 * keeping one side would skip the rows the other side matched.
 */
function prunePredicateForParent(node: Predicate, relationship: string): Predicate | null {
  if (!readsRelationship(node, relationship)) return node;
  if (node.kind !== 'and') return null;
  const left = prunePredicateForParent(node.left, relationship);
  const right = prunePredicateForParent(node.right, relationship);
  if (left && right) return { kind: 'and', left, right };
  return left ?? right;
}

function renderPredicate(node: Predicate): string {
  if (node.kind === 'cmp') {
    return `${node.field} ${node.operator} ${renderLiteral(node.literal)}`;
  }
  const operator = node.kind === 'and' ? ' AND ' : ' OR ';
  return `(${renderPredicate(node.left)}${operator}${renderPredicate(node.right)})`;
}

/** Bytes a `q=` parameter adds to the request line, including the path prefix. */
function wireBytes(soql: string, apiVersion: string): number {
  // `https://` + (max My Domain host) + `/services/data/` + version + `/query?q=`
  const overhead =
    'https://'.length + 128 + '/services/data/'.length + apiVersion.length + '/query?q='.length;
  return overhead + encodeURIComponent(soql).length;
}

const SYNTHETIC_ID = '001000000000000AAA';

/**
 * The opaque compiled query. Callers get only the render methods Headways owns;
 * there is no accessor for the parse tree, so pagination and ID predicates
 * cannot be influenced from outside.
 */
export interface CheckedSalesforceQuery {
  readonly version: 1;
  readonly object: string;
  /** Canonical projection, including `Id` and `SystemModstamp`. */
  readonly fields: readonly string[];
  /**
   * Fields the filter compares against — Describe must confirm each one is a
   * readable, filterable stored field. The predicate shape itself stays private.
   */
  readonly predicateFields: readonly string[];
  /** The admin's bounded draft, persisted for recompilation and never echoed. */
  readonly text: string;
  /** Parent relationships the query names (`Account`), first appearance first. */
  readonly relationships: readonly string[];
  /** Bytes the hydration request adds to the wire for this many ids. */
  hydrationWireBytes(ids: readonly string[]): number;
  /** Largest candidate batch that fits the encoded request budget. */
  maxHydrationIds(): number;
  /**
   * `SELECT … [WHERE …] LIMIT n` — the Check preview. Deliberately unordered:
   * ordering is only needed for keyset paging, and the sort is the slow part.
   */
  renderPreviewQuery(limit: number): string;
  /** One bounded `Id` keyset page of the bootstrap scan. */
  renderBackfillQuery(afterId: string | null, limit: number): string;
  /** Current matches for a candidate-id batch: `(filter) AND Id IN (…)`. */
  renderHydrationQuery(ids: readonly string[]): string;
  /**
   * Root rows a changed parent expands to: `<lookup> IN (…) [AND Id > afterId]`.
   * The admin's filter is kept only when it cannot be flipped by that parent.
   */
  renderRelatedRowsQuery(
    relationship: string,
    lookupField: string,
    parentIds: readonly string[],
    afterId: string | null,
    limit: number,
  ): string;
}

function assertRecordIds(ids: readonly string[]): void {
  if (ids.length === 0) {
    throw new SalesforceSyncQueryError(
      'QUERY_INVALID',
      'query_predicate_invalid',
      'a hydration batch needs at least one id',
    );
  }
  for (const id of ids) {
    if (!SALESFORCE_RECORD_ID_PATTERN.test(id)) {
      throw new SalesforceSyncQueryError(
        'QUERY_INVALID',
        'query_predicate_invalid',
        'candidate id is not a Salesforce record id',
      );
    }
  }
}

export type CompileSalesforceQueryOptions = {
  /** Pinned REST version — only used to size the wire budget. */
  apiVersion?: string;
};

/**
 * Compile a bounded draft SOQL statement into the opaque checked query.
 * Throws `SalesforceSyncQueryError` for anything outside the v1 subset or over
 * the encoded request budget.
 */
export function compileSalesforceSyncQueryV1(
  draft: string,
  options: CompileSalesforceQueryOptions = {},
): CheckedSalesforceQuery {
  const apiVersion = options.apiVersion ?? SALESFORCE_DEFAULT_API_VERSION;
  if (typeof draft !== 'string') {
    invalid('query_unparseable', 'query must be a string');
  }
  const text = draft.trim();
  if (!text) invalid('query_empty', 'a query is required');
  if (Buffer.byteLength(text, 'utf8') > SALESFORCE_SYNC_QUERY_V1_MAX_BYTES) {
    invalid(
      'query_too_large',
      `query text exceeds ${SALESFORCE_SYNC_QUERY_V1_MAX_BYTES} bytes of UTF-8`,
    );
  }

  const tokens = tokenize(text);
  for (const token of tokens) {
    if (token.kind === 'ident' && UNSUPPORTED_KEYWORDS.has(token.value.toLowerCase())) {
      unsupported(
        'query_unsupported_clause',
        `${UNSUPPORTED_KEYWORDS.get(token.value.toLowerCase())} is not supported`,
      );
    }
  }

  const parsed = new Parser(tokens).parse();

  if (parsed.fields.length > SALESFORCE_SYNC_QUERY_V1_MAX_FIELDS) {
    unsupported(
      'query_too_many_fields',
      `at most ${SALESFORCE_SYNC_QUERY_V1_MAX_FIELDS} fields may be selected`,
    );
  }
  const seen = new Set<string>();
  for (const field of parsed.fields) {
    const key = field.toLowerCase();
    if (seen.has(key)) {
      invalid('query_field_duplicate', 'a field is selected more than once');
    }
    seen.add(key);
  }
  if (!seen.has('id')) {
    invalid('query_missing_required_field', 'Id is required in the projection');
  }
  if (!seen.has('systemmodstamp')) {
    invalid('query_missing_required_field', 'SystemModstamp is required in the projection');
  }

  const predicateFieldsSet = new Set<string>();
  if (parsed.predicate) collectPredicateFields(parsed.predicate, predicateFieldsSet);

  // Parent relationships the query touches, in first-appearance order.
  const relationships: string[] = [];
  const addRelationship = (path: string): void => {
    const dot = path.indexOf('.');
    if (dot < 1) return;
    const relationship = path.slice(0, dot);
    if (!relationships.some((known) => known.toLowerCase() === relationship.toLowerCase())) {
      relationships.push(relationship);
    }
  };
  for (const field of parsed.fields) addRelationship(field);
  for (const field of predicateFieldsSet) addRelationship(field);

  const selectClause = `SELECT ${parsed.fields.join(', ')} FROM ${parsed.object}`;
  const whereClause = parsed.predicate ? renderPredicate(parsed.predicate) : null;

  const withFilter = (suffix: string): string =>
    whereClause ? `${selectClause} WHERE ${whereClause} ${suffix}` : `${selectClause} ${suffix}`;

  const hydrationSoql = (ids: readonly string[]): string => {
    const idPredicate = `Id IN (${ids.map(renderString).join(', ')})`;
    return whereClause
      ? `${selectClause} WHERE (${whereClause}) AND ${idPredicate}`
      : `${selectClause} WHERE ${idPredicate}`;
  };

  // A changed parent can flip the terms that read it, so the expansion re-reads
  // the row without them; terms it cannot flip still bound what is ingested.
  const relatedRowsSoql = (
    relationship: string,
    lookupField: string,
    parentIds: readonly string[],
    afterId: string | null,
    limit: number,
  ): string => {
    const conditions: string[] = [];
    const kept = parsed.predicate ? prunePredicateForParent(parsed.predicate, relationship) : null;
    if (kept) conditions.push(`(${renderPredicate(kept)})`);
    conditions.push(`${lookupField} IN (${parentIds.map(renderString).join(', ')})`);
    if (afterId) conditions.push(`Id > ${renderString(afterId)}`);
    return `${selectClause} WHERE ${conditions.join(' AND ')} ORDER BY Id LIMIT ${limit}`;
  };

  // The smallest possible page still has to fit one candidate id, and the
  // bootstrap page has to fit its own ordering/limit suffix.
  const probe = withFilter('LIMIT 1');
  if (wireBytes(probe, apiVersion) > SALESFORCE_SYNC_REQUEST_BUDGET_BYTES) {
    unsupported('query_budget_exceeded', 'the query is too long to send to Salesforce');
  }
  const minHydration = hydrationSoql([SYNTHETIC_ID]);
  if (wireBytes(minHydration, apiVersion) > SALESFORCE_SYNC_REQUEST_BUDGET_BYTES) {
    unsupported(
      'query_budget_exceeded',
      'the query cannot fit a candidate id within the request budget',
    );
  }

  const maxHydrationIds = (): number => {
    let low = 1;
    let high = SALESFORCE_SYNC_QUERY_V1_MAX_HYDRATION_IDS;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const ids = Array.from({ length: mid }, () => SYNTHETIC_ID);
      if (wireBytes(hydrationSoql(ids), apiVersion) <= SALESFORCE_SYNC_REQUEST_BUDGET_BYTES) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low;
  };

  return {
    version: 1,
    object: parsed.object,
    fields: parsed.fields,
    predicateFields: [...predicateFieldsSet],
    relationships,
    text,
    hydrationWireBytes(ids) {
      assertRecordIds(ids);
      return wireBytes(hydrationSoql(ids), apiVersion);
    },
    maxHydrationIds,
    renderPreviewQuery(limit) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 2000) {
        invalid('query_predicate_invalid', 'preview size must be an integer between 1 and 2000');
      }
      const soql = withFilter(`LIMIT ${limit}`);
      if (wireBytes(soql, apiVersion) > SALESFORCE_SYNC_REQUEST_BUDGET_BYTES) {
        unsupported('query_budget_exceeded', 'the preview request exceeds the request budget');
      }
      return soql;
    },
    renderBackfillQuery(afterId, limit) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 2000) {
        invalid('query_predicate_invalid', 'page size must be an integer between 1 and 2000');
      }
      const keyset = afterId ? `Id > ${renderString(afterId)} ` : '';
      const soql = whereClause
        ? `${selectClause} WHERE ${keyset ? `${keyset}AND ` : ''}${whereClause} ORDER BY Id LIMIT ${limit}`
        : `${selectClause} ${keyset ? `WHERE ${keyset}` : ''}ORDER BY Id LIMIT ${limit}`;
      if (wireBytes(soql, apiVersion) > SALESFORCE_SYNC_REQUEST_BUDGET_BYTES) {
        unsupported('query_budget_exceeded', 'the page request exceeds the request budget');
      }
      return soql;
    },
    renderHydrationQuery(ids) {
      assertRecordIds(ids);
      if (ids.length > SALESFORCE_SYNC_QUERY_V1_MAX_HYDRATION_IDS) {
        unsupported(
          'query_budget_exceeded',
          `at most ${SALESFORCE_SYNC_QUERY_V1_MAX_HYDRATION_IDS} ids per hydration request`,
        );
      }
      const soql = hydrationSoql(ids);
      if (wireBytes(soql, apiVersion) > SALESFORCE_SYNC_REQUEST_BUDGET_BYTES) {
        unsupported('query_budget_exceeded', 'the hydration request exceeds the request budget');
      }
      return soql;
    },
    renderRelatedRowsQuery(relationship, lookupField, parentIds, afterId, limit) {
      if (!relationships.some((known) => known.toLowerCase() === relationship.toLowerCase())) {
        invalid('query_predicate_invalid', 'relationship is not part of this query');
      }
      if (!FIELD_NAME.test(lookupField)) {
        invalid('query_predicate_invalid', 'lookup field is not a Salesforce API name');
      }
      assertRecordIds(parentIds);
      if (parentIds.length > SALESFORCE_SYNC_QUERY_V1_MAX_HYDRATION_IDS) {
        unsupported(
          'query_budget_exceeded',
          `at most ${SALESFORCE_SYNC_QUERY_V1_MAX_HYDRATION_IDS} ids per parent request`,
        );
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 2000) {
        invalid('query_predicate_invalid', 'page size must be an integer between 1 and 2000');
      }
      if (afterId !== null && !SALESFORCE_RECORD_ID_PATTERN.test(afterId)) {
        invalid('query_predicate_invalid', 'keyset position is not a Salesforce record id');
      }
      const soql = relatedRowsSoql(relationship, lookupField, parentIds, afterId, limit);
      if (wireBytes(soql, apiVersion) > SALESFORCE_SYNC_REQUEST_BUDGET_BYTES) {
        unsupported('query_budget_exceeded', 'the parent request exceeds the request budget');
      }
      return soql;
    },
  };
}

/** Reads `Account.FirstName` out of the nested REST row; unreadable paths become null. */
export function readSalesforceProjectionPath(row: Record<string, unknown>, path: string): unknown {
  let current: unknown = row;
  for (const segment of path.split('.')) {
    if (current == null || typeof current !== 'object' || Array.isArray(current)) return null;
    const record = current as Record<string, unknown>;
    const key =
      segment in record
        ? segment
        : Object.keys(record).find(
            (candidate) => candidate.toLowerCase() === segment.toLowerCase(),
          );
    if (!key) return null;
    current = record[key];
  }
  return current ?? null;
}

// ── Persisted scope ────────────────────────────────────────────────────────
/** The Salesforce `SyncPipeline.scope` shape, versioned at ingress. */
export type SalesforceSyncQueryScopeV1 = {
  kind: 'query';
  version: 1;
  query: string;
  salesforceOrgId: string;
  salesforceUserId: string;
};

export type SalesforceSyncQueryScopeDraft = {
  kind: 'query';
  version: 1;
  query: string;
};

/**
 * Read the caller-supplied scope. Only `{ kind, version, query }` is accepted
 * here — the attested Salesforce ids are worker-supplied and must never come
 * from a request body.
 */
export function parseSalesforceSyncQueryScopeV1(input: unknown): SalesforceSyncQueryScopeDraft {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    unsupported('query_not_a_select', 'scope must be a Salesforce query selection');
  }
  const scope = input as Record<string, unknown>;
  if (scope.kind !== 'query' || scope.version !== 1) {
    unsupported('query_not_a_select', 'scope must be a version 1 query selection');
  }
  if (typeof scope.query !== 'string') {
    invalid('query_unparseable', 'scope.query must be a string');
  }
  if (scope.salesforceOrgId !== undefined || scope.salesforceUserId !== undefined) {
    invalid(
      'query_not_a_select',
      'the Salesforce identity is attested by the server, not supplied',
    );
  }
  return { kind: 'query', version: 1, query: scope.query };
}

/**
 * Read a persisted scope for execution. Fails closed when the bound identity is
 * missing — a pipeline must never run against an unattested connection.
 */
export function readPersistedSalesforceSyncQueryScopeV1(
  input: unknown,
): SalesforceSyncQueryScopeV1 | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const scope = input as Record<string, unknown>;
  if (scope.kind !== 'query' || scope.version !== 1) return null;
  if (typeof scope.query !== 'string') return null;
  if (typeof scope.salesforceOrgId !== 'string' || !scope.salesforceOrgId) return null;
  if (typeof scope.salesforceUserId !== 'string' || !scope.salesforceUserId) return null;
  return {
    kind: 'query',
    version: 1,
    query: scope.query,
    salesforceOrgId: scope.salesforceOrgId,
    salesforceUserId: scope.salesforceUserId,
  };
}
