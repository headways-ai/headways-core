/**
 * Salesforce Data Sync compiler contract. The compiler is the one
 * grammar for setup and ingestion: these cases pin acceptance, rejection, and
 * the sync-owned query shapes that carry the admin's filter unchanged.
 */
import { describe, expect, it } from 'vitest';
import {
  compileSalesforceSyncQueryV1,
  isSalesforceSyncQueryError,
  parseSalesforceSyncQueryScopeV1,
  readPersistedSalesforceSyncQueryScopeV1,
  readSalesforceProjectionPath,
  SALESFORCE_SYNC_QUERY_V1_MAX_BYTES,
  SALESFORCE_SYNC_QUERY_V1_MAX_FIELDS,
  type SalesforceSyncQueryError,
} from './salesforce-sync-query.js';
import { SALESFORCE_SYNC_REQUEST_BUDGET_BYTES } from './salesforce-sync-limits.js';

const EXAMPLE = "SELECT Id, SystemModstamp, Name FROM Account WHERE Industry = 'Technology'";

function reasonOf(fn: () => unknown): SalesforceSyncQueryError {
  try {
    fn();
  } catch (err) {
    if (isSalesforceSyncQueryError(err)) return err;
    throw err;
  }
  throw new Error('expected a SalesforceSyncQueryError');
}

describe('compileSalesforceSyncQueryV1 — accepted subset', () => {
  it('compiles the documented example into an object, projection, and filter', () => {
    const q = compileSalesforceSyncQueryV1(EXAMPLE);
    expect(q.object).toBe('Account');
    expect(q.fields).toEqual(['Id', 'SystemModstamp', 'Name']);
    expect(q.predicateFields).toEqual(['Industry']);
    expect(q.text).toBe(EXAMPLE);
    expect(q.renderPreviewQuery(1)).toBe(
      "SELECT Id, SystemModstamp, Name FROM Account WHERE Industry = 'Technology' LIMIT 1",
    );
  });

  it('renders a bounded, unordered preview page', () => {
    const q = compileSalesforceSyncQueryV1(EXAMPLE);
    expect(q.renderPreviewQuery(5)).toBe(
      "SELECT Id, SystemModstamp, Name FROM Account WHERE Industry = 'Technology' LIMIT 5",
    );
    expect(() => q.renderPreviewQuery(0)).toThrow(/preview size/);
  });

  it('preserves OR grouping when it appends the id predicate', () => {
    const q = compileSalesforceSyncQueryV1(
      "SELECT Id, SystemModstamp FROM Account WHERE (Industry = 'Tech' OR Industry = 'Fin')",
    );
    expect(q.renderHydrationQuery(['001000000000000AAA'])).toBe(
      "SELECT Id, SystemModstamp FROM Account WHERE ((Industry = 'Tech' OR Industry = 'Fin')) AND Id IN ('001000000000000AAA')",
    );
  });

  it('hydrates on the id predicate alone when the admin has no filter', () => {
    const q = compileSalesforceSyncQueryV1('SELECT Id, SystemModstamp FROM Account');
    expect(q.renderHydrationQuery(['001000000000000AAA', '001000000000000BBB'])).toBe(
      "SELECT Id, SystemModstamp FROM Account WHERE Id IN ('001000000000000AAA', '001000000000000BBB')",
    );
    expect(q.renderBackfillQuery(null, 200)).toBe(
      'SELECT Id, SystemModstamp FROM Account ORDER BY Id LIMIT 200',
    );
  });

  it('keeps the filter on bootstrap pages and pages by Id keyset', () => {
    const q = compileSalesforceSyncQueryV1(EXAMPLE);
    expect(q.renderBackfillQuery('001000000000000AAA', 200)).toBe(
      "SELECT Id, SystemModstamp, Name FROM Account WHERE Id > '001000000000000AAA' AND Industry = 'Technology' ORDER BY Id LIMIT 200",
    );
  });

  it('accepts number, date, boolean, and datetime literals', () => {
    const q = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Amount FROM Opportunity WHERE (Amount >= 10.5 AND CloseDate < 2026-12-01) OR IsClosed = FALSE OR LastActivityDate > 2026-12-01T00:00:00Z',
    );
    expect(q.renderPreviewQuery(1)).toContain('Amount >= 10.5');
    expect(q.renderPreviewQuery(1)).toContain('CloseDate < 2026-12-01');
    expect(q.renderPreviewQuery(1)).toContain('IsClosed = FALSE');
  });

  it('accepts a grouped OR of comparisons on stored fields', () => {
    const q = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp FROM Account WHERE (NumberOfEmployees > 10 AND Active__c = TRUE) OR BillingCountry = NULL',
    );
    expect(q.renderHydrationQuery(['001000000000000AAA'])).toBe(
      "SELECT Id, SystemModstamp FROM Account WHERE (((NumberOfEmployees > 10 AND Active__c = TRUE) OR BillingCountry = NULL)) AND Id IN ('001000000000000AAA')",
    );
  });

  it('does not treat keywords inside a string literal as clauses', () => {
    const q = compileSalesforceSyncQueryV1(
      "SELECT Id, SystemModstamp FROM Account WHERE Name = 'ORDER BY LIMIT 1'",
    );
    expect(q.renderPreviewQuery(1)).toBe(
      "SELECT Id, SystemModstamp FROM Account WHERE Name = 'ORDER BY LIMIT 1' LIMIT 1",
    );
  });

  it('round-trips a safely escaped string literal', () => {
    const q = compileSalesforceSyncQueryV1(
      "SELECT Id, SystemModstamp FROM Account WHERE Name = 'O\\'Brien \\\\ Co'",
    );
    expect(q.renderPreviewQuery(1)).toBe(
      "SELECT Id, SystemModstamp FROM Account WHERE Name = 'O\\'Brien \\\\ Co' LIMIT 1",
    );
  });

  it('normalizes surrounding whitespace into the persisted text', () => {
    const q = compileSalesforceSyncQueryV1(`  ${EXAMPLE}\n`);
    expect(q.text).toBe(EXAMPLE);
  });
});

describe('compileSalesforceSyncQueryV1 — rejected input', () => {
  it('rejects an empty draft', () => {
    expect(reasonOf(() => compileSalesforceSyncQueryV1('   ')).reason).toBe('query_empty');
  });

  it('rejects a draft over the UTF-8 byte cap', () => {
    const padding = 'x'.repeat(SALESFORCE_SYNC_QUERY_V1_MAX_BYTES);
    const err = reasonOf(() =>
      compileSalesforceSyncQueryV1(
        `SELECT Id, SystemModstamp FROM Account WHERE Name = '${padding}'`,
      ),
    );
    expect(err.reason).toBe('query_too_large');
  });

  it('rejects a second statement', () => {
    const err = reasonOf(() =>
      compileSalesforceSyncQueryV1('SELECT Id, SystemModstamp FROM Account; DROP'),
    );
    expect(err.code).toBe('QUERY_INVALID');
  });

  it('requires Id and SystemModstamp in the projection', () => {
    expect(reasonOf(() => compileSalesforceSyncQueryV1('SELECT Id FROM Account')).reason).toBe(
      'query_missing_required_field',
    );
    expect(
      reasonOf(() => compileSalesforceSyncQueryV1('SELECT Id, Name FROM Account')).reason,
    ).toBe('query_missing_required_field');
  });

  it('rejects a user filter on SystemModstamp', () => {
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1(
          'SELECT Id, SystemModstamp FROM Account WHERE SystemModstamp > 2026-01-01',
        ),
      ).reason,
    ).toBe('query_filter_on_system_modstamp');
  });

  it('rejects sync-owned clauses the admin may not supply', () => {
    for (const clause of [
      'LIMIT 10',
      'ORDER BY Name',
      'OFFSET 5',
      'FOR VIEW',
      'WITH SECURITY_ENFORCED',
      'GROUP BY Name',
    ]) {
      const err = reasonOf(() =>
        compileSalesforceSyncQueryV1(`SELECT Id, SystemModstamp FROM Account ${clause}`),
      );
      expect(err.code).toBe('QUERY_UNSUPPORTED');
      expect(err.reason).toBe('query_unsupported_clause');
    }
  });

  it('rejects unsupported operators and functions', () => {
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1("SELECT Id, SystemModstamp FROM Account WHERE Name LIKE 'a%'"),
      ).code,
    ).toBe('QUERY_UNSUPPORTED');
    expect(
      reasonOf(() => compileSalesforceSyncQueryV1('SELECT COUNT(Id), Id FROM Account')).code,
    ).toBe('QUERY_UNSUPPORTED');
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1('SELECT Id, SystemModstamp FROM Account WHERE Name <> 1'),
      ).code,
    ).toBe('QUERY_UNSUPPORTED');
  });

  it('accepts one level of parent fields', () => {
    expect(reasonOf(() => compileSalesforceSyncQueryV1('SELECT * FROM Account')).reason).toBe(
      'query_wildcard',
    );

    const compiled = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Account.FirstName, Account.Hh_Date_Of_Birth__pc ' +
        'FROM Opportunity WHERE Account.IsPersonAccount = TRUE',
    );
    expect(compiled.relationships).toEqual(['Account']);
    expect(compiled.fields).toContain('Account.FirstName');
    expect(compiled.predicateFields).toEqual(['Account.IsPersonAccount']);
    // The filter reads the parent, so the expansion leaves it out.
    expect(
      compiled.renderRelatedRowsQuery('Account', 'AccountId', ['001000000000001AAA'], null, 200),
    ).toBe(
      'SELECT Id, SystemModstamp, Account.FirstName, Account.Hh_Date_Of_Birth__pc ' +
        "FROM Opportunity WHERE AccountId IN ('001000000000001AAA') ORDER BY Id LIMIT 200",
    );
  });

  it('keeps a root-only filter when expanding a changed parent', () => {
    const compiled = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Account.FirstName FROM Opportunity ' +
        "WHERE StageName = 'Closed Won'",
    );
    expect(
      compiled.renderRelatedRowsQuery('Account', 'AccountId', ['001000000000001AAA'], null, 200),
    ).toBe(
      'SELECT Id, SystemModstamp, Account.FirstName FROM Opportunity ' +
        "WHERE (StageName = 'Closed Won') AND AccountId IN ('001000000000001AAA') " +
        'ORDER BY Id LIMIT 200',
    );
  });

  it('keeps the terms a parent cannot flip', () => {
    const compiled = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Account.FirstName FROM Opportunity ' +
        "WHERE StageName = 'Closed Won' AND Account.IsPersonAccount = TRUE",
    );
    // Only the parent-reading conjunct goes; the root condition still bounds the rows.
    expect(
      compiled.renderRelatedRowsQuery('Account', 'AccountId', ['001000000000001AAA'], null, 200),
    ).toBe(
      'SELECT Id, SystemModstamp, Account.FirstName FROM Opportunity ' +
        "WHERE (StageName = 'Closed Won') AND AccountId IN ('001000000000001AAA') " +
        'ORDER BY Id LIMIT 200',
    );
  });

  it('drops a whole OR when one side reads the parent', () => {
    const compiled = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Account.FirstName FROM Opportunity ' +
        "WHERE StageName = 'Closed Won' OR Account.IsPersonAccount = TRUE",
    );
    // Keeping one side would skip rows the other side matched.
    expect(
      compiled.renderRelatedRowsQuery('Account', 'AccountId', ['001000000000001AAA'], null, 200),
    ).toBe(
      'SELECT Id, SystemModstamp, Account.FirstName FROM Opportunity ' +
        "WHERE AccountId IN ('001000000000001AAA') ORDER BY Id LIMIT 200",
    );
  });

  it('traverses a custom lookup by its __r relationship name', () => {
    const compiled = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Custom_Parent__r.Name FROM Thing__c',
    );
    expect(compiled.relationships).toEqual(['Custom_Parent__r']);
    // Only the first segment may be a relationship name.
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1(
          'SELECT Id, SystemModstamp, Account.Owner__r FROM Opportunity',
        ),
      ).reason,
    ).toBe('query_field_invalid');
  });

  it('rejects deeper paths, __r names and parent-stamp filters', () => {
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1('SELECT Id, SystemModstamp, Owner.Profile.Name FROM Account'),
      ).reason,
    ).toBe('query_field_invalid');
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1('SELECT Id, SystemModstamp, Owner__r FROM Account'),
      ).reason,
    ).toBe('query_field_invalid');
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1(
          'SELECT Id, SystemModstamp FROM Opportunity ' +
            'WHERE Account.SystemModstamp > 2026-01-01T00:00:00Z',
        ),
      ).reason,
    ).toBe('query_filter_on_system_modstamp');
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1('SELECT Account.Id, Account.SystemModstamp FROM Opportunity'),
      ).reason,
    ).toBe('query_missing_required_field');
  });

  it('reads nested parent entries out of a REST row', () => {
    const row = {
      Id: '001000000000001AAA',
      SystemModstamp: '2026-12-01T11:30:00.000+0000',
      Account: { FirstName: 'Ada', BillingCity: null },
    };
    expect(readSalesforceProjectionPath(row, 'Id')).toBe('001000000000001AAA');
    expect(readSalesforceProjectionPath(row, 'Account.FirstName')).toBe('Ada');
    expect(readSalesforceProjectionPath(row, 'Account.BillingCity')).toBeNull();
    expect(readSalesforceProjectionPath(row, 'Account.Missing')).toBeNull();
    expect(readSalesforceProjectionPath(row, 'Account.FirstName.Deep')).toBeNull();
  });

  it('rejects duplicate and over-limit projections', () => {
    expect(
      reasonOf(() => compileSalesforceSyncQueryV1('SELECT Id, Id, SystemModstamp FROM Account'))
        .reason,
    ).toBe('query_field_duplicate');

    const fields = Array.from(
      { length: SALESFORCE_SYNC_QUERY_V1_MAX_FIELDS },
      (_, i) => `Field${i}__c`,
    );
    const err = reasonOf(() =>
      compileSalesforceSyncQueryV1(`SELECT Id, SystemModstamp, ${fields.join(', ')} FROM Account`),
    );
    expect(err.reason).toBe('query_too_many_fields');
  });

  it('bounds predicate nesting', () => {
    const nested = `${'('.repeat(9)}Name = 'x'${')'.repeat(9)}`;
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1(`SELECT Id, SystemModstamp FROM Account WHERE ${nested}`),
      ).reason,
    ).toBe('query_predicate_too_deep');
  });

  it('rejects malformed literals and unbalanced parentheses', () => {
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1("SELECT Id, SystemModstamp FROM Account WHERE Name = 'oops"),
      ).reason,
    ).toBe('query_unparseable');
    expect(
      reasonOf(() =>
        compileSalesforceSyncQueryV1('SELECT Id, SystemModstamp FROM Account WHERE (Name = 1'),
      ).reason,
    ).toBe('query_predicate_invalid');
  });

  it('rejects a query that cannot fit one candidate id in the request budget', () => {
    // A wide string literal is valid syntax but percent-encodes past the wire
    // budget once Headways adds its own clauses.
    const wide = ' '.repeat(3000);
    const err = reasonOf(() =>
      compileSalesforceSyncQueryV1(`SELECT Id, SystemModstamp FROM Account WHERE Name = '${wide}'`),
    );
    expect(err.reason).toBe('query_budget_exceeded');
  });
});

describe('compileSalesforceSyncQueryV1 — encoded request budget', () => {
  it('uses the full 200-id batch when the query is short', () => {
    const q = compileSalesforceSyncQueryV1('SELECT Id, SystemModstamp FROM Account');
    expect(q.maxHydrationIds()).toBe(200);
    const ids = Array.from(
      { length: 200 },
      (_, i) => `0010000000000${String(i).padStart(3, '0')}A`,
    );
    expect(q.hydrationWireBytes(ids)).toBeLessThanOrEqual(SALESFORCE_SYNC_REQUEST_BUDGET_BYTES);
  });

  it('shrinks the batch when the encoded filter is long', () => {
    const long = Array.from({ length: 70 }, () => `Name = '${'a'.repeat(30)}'`).join(' AND ');
    const q = compileSalesforceSyncQueryV1(
      `SELECT Id, SystemModstamp FROM Account WHERE (${long})`,
    );
    const max = q.maxHydrationIds();
    expect(max).toBeGreaterThanOrEqual(1);
    expect(max).toBeLessThan(200);
    const ids = Array.from({ length: max }, () => '001000000000000AAA');
    expect(q.hydrationWireBytes(ids)).toBeLessThanOrEqual(SALESFORCE_SYNC_REQUEST_BUDGET_BYTES);
  });

  it('refuses a non-Salesforce record id in a batch', () => {
    const q = compileSalesforceSyncQueryV1(EXAMPLE);
    expect(reasonOf(() => q.renderHydrationQuery(["' OR Id != '"]))).toBeTruthy();
  });
});

describe('parseSalesforceSyncQueryScopeV1', () => {
  it('accepts the caller-supplied draft shape', () => {
    expect(parseSalesforceSyncQueryScopeV1({ kind: 'query', version: 1, query: EXAMPLE })).toEqual({
      kind: 'query',
      version: 1,
      query: EXAMPLE,
    });
  });

  it('rejects a caller-supplied identity binding', () => {
    expect(
      reasonOf(() =>
        parseSalesforceSyncQueryScopeV1({
          kind: 'query',
          version: 1,
          query: EXAMPLE,
          salesforceOrgId: '00D000000000001',
        }),
      ).code,
    ).toBe('QUERY_INVALID');
  });

  it('fails closed when a persisted scope has no attested identity', () => {
    expect(
      readPersistedSalesforceSyncQueryScopeV1({ kind: 'query', version: 1, query: EXAMPLE }),
    ).toBeNull();
    expect(
      readPersistedSalesforceSyncQueryScopeV1({
        kind: 'query',
        version: 1,
        query: EXAMPLE,
        salesforceOrgId: '00D000000000001',
        salesforceUserId: '005000000000001',
      }),
    ).toEqual({
      kind: 'query',
      version: 1,
      query: EXAMPLE,
      salesforceOrgId: '00D000000000001',
      salesforceUserId: '005000000000001',
    });
  });
});
