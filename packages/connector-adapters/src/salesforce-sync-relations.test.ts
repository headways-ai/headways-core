/**
 * Relationship resolution contract. Nothing here is specific to Account or
 * Opportunity: the resolver reads the root's Describe, follows the field whose
 * `relationshipName` matches what the admin wrote, and takes the parent object
 * from `referenceTo`. Any standard or custom pair resolves the same way.
 */
import { describe, expect, it } from 'vitest';
import { resolveSalesforceQueryRelations } from './salesforce-sync-relations.js';
import { compileSalesforceSyncQueryV1 } from './salesforce-sync-query.js';
import type { SalesforceObjectDescribe, SalesforceSyncReader } from './salesforce-sync-read.js';

type Field = {
  name: string;
  relationshipName?: string;
  referenceTo?: string[];
  queryable?: boolean;
  filterable?: boolean;
  calculated?: boolean;
};

function readerFor(objects: Record<string, { fields: Field[]; replicateable?: boolean }>) {
  const described: string[] = [];
  const reader = {
    apiVersion: 'v62.0',
    instanceHost: 'acme.my.salesforce.com',
    async describeObject(object: string): Promise<SalesforceObjectDescribe> {
      described.push(object);
      const entry = objects[object];
      if (!entry) throw new Error(`no describe for ${object}`);
      return {
        name: object,
        queryable: true,
        replicateable: entry.replicateable ?? true,
        fields: entry.fields.map((field) => ({
          name: field.name,
          type: 'string',
          queryable: field.queryable ?? true,
          filterable: field.filterable ?? true,
          calculated: field.calculated ?? false,
          referenceTo: field.referenceTo ?? [],
          relationshipName: field.relationshipName ?? null,
        })),
      };
    },
  } as unknown as SalesforceSyncReader;
  return { reader, described };
}

const ANY_ROOT = {
  fields: [
    { name: 'Id' },
    { name: 'SystemModstamp' },
    {
      name: 'Custom_Parent__c',
      relationshipName: 'Custom_Parent__r',
      referenceTo: ['Thing__c'],
    },
    {
      name: 'Who__c',
      relationshipName: 'Who__r',
      referenceTo: ['Contact', 'Lead'],
    },
  ],
};

describe('resolveSalesforceQueryRelations', () => {
  it('resolves any root object and a custom __r lookup to its parent', async () => {
    const { reader, described } = readerFor({
      Application__c: ANY_ROOT,
      Thing__c: { fields: [{ name: 'Name' }] },
    });
    const query = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Custom_Parent__r.Name FROM Application__c',
    );

    const resolved = await resolveSalesforceQueryRelations(reader, query);

    expect(resolved).toEqual({
      ok: true,
      relations: [
        { relationship: 'Custom_Parent__r', object: 'Thing__c', lookupField: 'Custom_Parent__c' },
      ],
    });
    expect(described).toEqual(['Application__c', 'Thing__c']);
  });

  it('refuses a polymorphic parent', async () => {
    const query = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Who__r.Name FROM Application__c',
    );
    const resolved = await resolveSalesforceQueryRelations(
      readerFor({ Application__c: ANY_ROOT, Contact: { fields: [{ name: 'Name' }] } }).reader,
      query,
    );
    expect(resolved).toEqual({
      ok: false,
      reason: 'parent_relationship_ambiguous',
      detail: 'Who__r',
    });
  });

  it('refuses a parent that cannot be change-tracked', async () => {
    const query = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Custom_Parent__r.Name FROM Application__c',
    );
    const resolved = await resolveSalesforceQueryRelations(
      readerFor({
        Application__c: ANY_ROOT,
        Thing__c: { fields: [{ name: 'Name' }], replicateable: false },
      }).reader,
      query,
    );
    expect(resolved).toEqual({
      ok: false,
      reason: 'parent_not_change_tracked',
      detail: 'Thing__c',
    });
  });

  it('refuses an unknown parent field', async () => {
    const query = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Custom_Parent__r.No_Such_Field__c FROM Application__c',
    );
    const resolved = await resolveSalesforceQueryRelations(
      readerFor({
        Application__c: ANY_ROOT,
        Thing__c: { fields: [{ name: 'Name' }] },
      }).reader,
      query,
    );
    expect(resolved).toEqual({
      ok: false,
      reason: 'parent_field_unknown',
      detail: 'Custom_Parent__r.No_Such_Field__c',
    });
  });

  it('refuses a parent field that exists but cannot be read', async () => {
    const query = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Custom_Parent__r.Total__c FROM Application__c',
    );
    const resolved = await resolveSalesforceQueryRelations(
      readerFor({
        Application__c: ANY_ROOT,
        Thing__c: { fields: [{ name: 'Total__c', calculated: true }] },
      }).reader,
      query,
    );
    expect(resolved).toEqual({
      ok: false,
      reason: 'parent_field_not_queryable',
      detail: 'Custom_Parent__r.Total__c',
    });
  });

  it('refuses a lookup the expansion cannot filter on', async () => {
    const query = compileSalesforceSyncQueryV1(
      'SELECT Id, SystemModstamp, Custom_Parent__r.Name FROM Application__c',
    );
    const resolved = await resolveSalesforceQueryRelations(
      readerFor({
        Application__c: {
          fields: [
            { name: 'Id' },
            { name: 'SystemModstamp' },
            {
              name: 'Custom_Parent__c',
              relationshipName: 'Custom_Parent__r',
              referenceTo: ['Thing__c'],
              filterable: false,
            },
          ],
        },
        Thing__c: { fields: [{ name: 'Name' }] },
      }).reader,
      query,
    );
    expect(resolved).toEqual({
      ok: false,
      reason: 'parent_lookup_not_filterable',
      detail: 'Custom_Parent__c',
    });
  });
});
