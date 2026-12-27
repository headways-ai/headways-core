import { describe, expect, it } from 'vitest';
import { CONNECTOR_OPERATION_CATALOG, operationsForConnector } from './catalog.js';

const READS = ['soql_query', 'soql_continue', 'sosl_search', 'record_get', 'describe_object', 'list_objects', 'apex_list'];
const WRITES = ['record_create', 'record_update', 'record_delete', 'flow_invoke', 'apex_invoke'];

describe('CONNECTOR_OPERATION_CATALOG — salesforce', () => {
  const ops = CONNECTOR_OPERATION_CATALOG.salesforce;

  it('contains exactly the 12 cataloged operations', () => {
    expect(ops).toHaveLength(12);
    expect(ops.map((o) => o.providerAction).sort()).toEqual([...READS, ...WRITES].sort());
  });

  it('marks every read op as not requiring approval', () => {
    for (const action of READS) {
      const op = ops.find((o) => o.providerAction === action);
      expect(op, action).toBeDefined();
      expect(op!.requiresApproval, action).toBe(false);
      expect(op!.actionClass, action).toBe('read');
    }
  });

  it('requires approval for every write/action op', () => {
    for (const action of WRITES) {
      const op = ops.find((o) => o.providerAction === action);
      expect(op, action).toBeDefined();
      expect(op!.requiresApproval, action).toBe(true);
    }
  });

  it('classes record mutation ops by their HTTP action', () => {
    const byAction = Object.fromEntries(ops.map((o) => [o.providerAction, o.actionClass]));
    expect(byAction.record_create).toBe('create');
    expect(byAction.record_update).toBe('update');
    expect(byAction.record_delete).toBe('delete');
    expect(byAction.flow_invoke).toBe('update');
    expect(byAction.apex_invoke).toBe('update');
  });

  it('serves the same agent operations for the org JWT variant', () => {
    // The org credential is the organization's; the egress gateway mints its
    // bearer token, so the tool surface matches the personal connector.
    expect(operationsForConnector('salesforce-org')).toEqual(ops);
  });
});
