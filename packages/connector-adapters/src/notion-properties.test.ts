import { describe, it, expect } from 'vitest';
import {
  assertNotionId,
  toNotionProperties,
  toNotionSchemaProperties,
  toRichText,
} from './notion-properties.js';

const USER_ID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';
const PAGE_A = '11111111111111111111111111111111';
const PAGE_B = '22222222222222222222222222222222';
const DS_ID = '33333333333333333333333333333333';

describe('toRichText', () => {
  it('splits at the 2000-char rich text cap', () => {
    const rt = toRichText('x'.repeat(4500));
    expect(rt.map((r) => r.text.content.length)).toEqual([2000, 2000, 500]);
  });

  it('returns [] for empty text', () => {
    expect(toRichText('')).toEqual([]);
  });
});

describe('assertNotionId', () => {
  it('accepts dashed and undashed UUIDs, rejects traversal strings', () => {
    expect(assertNotionId(USER_ID)).toBe(USER_ID);
    expect(assertNotionId(PAGE_A)).toBe(PAGE_A);
    expect(() => assertNotionId('../v1/users')).toThrow(/invalid notion id/);
  });
});

describe('toNotionProperties — typed values', () => {
  it('coerces each supported type to its Notion property object', () => {
    const out = toNotionProperties({
      Name: { type: 'title', value: 'Jane Doe' },
      Firm: { type: 'rich_text', value: 'Sequoia' },
      'Check Size': { type: 'number', value: 250000 },
      Tier: { type: 'select', value: '1' },
      Stage: { type: 'status', value: 'Open' },
      Tags: { type: 'multi_select', value: ['fintech', 'ai'] },
      Due: { type: 'date', value: '2026-08-01' },
      Won: { type: 'checkbox', value: true },
      LinkedIn: { type: 'url', value: 'https://linkedin.com/in/jane' },
      Email: { type: 'email', value: 'jane@firm.com' },
      Phone: { type: 'phone_number', value: '+1 555 0100' },
      Owner: { type: 'people', value: [USER_ID] },
      Deal: { type: 'relation', value: [PAGE_A, PAGE_B] },
      Deck: { type: 'files', value: ['https://x.com/deck.pdf'] },
    });
    expect(out).toMatchObject({
      Name: { title: [{ text: { content: 'Jane Doe' } }] },
      Firm: { rich_text: [{ text: { content: 'Sequoia' } }] },
      'Check Size': { number: 250000 },
      Tier: { select: { name: '1' } },
      Stage: { status: { name: 'Open' } },
      Tags: { multi_select: [{ name: 'fintech' }, { name: 'ai' }] },
      Due: { date: { start: '2026-08-01' } },
      Won: { checkbox: true },
      LinkedIn: { url: 'https://linkedin.com/in/jane' },
      Email: { email: 'jane@firm.com' },
      Phone: { phone_number: '+1 555 0100' },
      Owner: { people: [{ object: 'user', id: USER_ID }] },
      Deal: { relation: [{ id: PAGE_A }, { id: PAGE_B }] },
      Deck: { files: [{ external: { url: 'https://x.com/deck.pdf' } }] },
    });
  });

  it('accepts a date range object', () => {
    expect(
      toNotionProperties({ Due: { type: 'date', value: { start: '2026-08-01', end: '2026-08-05' } } }),
    ).toMatchObject({ Due: { date: { start: '2026-08-01', end: '2026-08-05' } } });
  });

  it('coerces a numeric string for number', () => {
    expect(toNotionProperties({ N: { type: 'number', value: '42' } })).toMatchObject({
      N: { number: 42 },
    });
  });

  it('rejects empty and whitespace strings for number instead of writing 0', () => {
    expect(() => toNotionProperties({ N: { type: 'number', value: '' } })).toThrow(
      /property "N".*empty string/,
    );
    expect(() => toNotionProperties({ N: { type: 'number', value: '   ' } })).toThrow(
      /property "N".*empty string/,
    );
  });

  it('rejects non-UUID people and relation ids with a pointer to the resolver', () => {
    expect(() => toNotionProperties({ Owner: { type: 'people', value: ['jane@firm.com'] } })).toThrow(
      /property "Owner".*list_users/,
    );
    expect(() => toNotionProperties({ Deal: { type: 'relation', value: ['not-an-id'] } })).toThrow(
      /property "Deal".*page ids/,
    );
  });
});

describe('toNotionProperties — scalar inference + clearing', () => {
  it('infers rich_text / number / checkbox / multi_select from bare scalars', () => {
    const out = toNotionProperties({
      Notes: 'met at dinner',
      Score: 9,
      Active: false,
      Tags: ['a', 'b'],
    });
    expect(out).toMatchObject({
      Notes: { rich_text: [{ text: { content: 'met at dinner' } }] },
      Score: { number: 9 },
      Active: { checkbox: false },
      Tags: { multi_select: [{ name: 'a' }, { name: 'b' }] },
    });
  });

  it('passes null through to clear a property (bare and typed)', () => {
    const out = toNotionProperties({
      Tier: null,
      Due: { type: 'date', value: null },
    });
    expect(out.Tier).toBeNull();
    expect(out.Due).toBeNull();
  });
});

describe('toNotionProperties — agent-correctable errors', () => {
  it('rejects an unknown type, listing the supported ones', () => {
    expect(() => toNotionProperties({ X: { type: 'formula', value: '1' } })).toThrow(
      /unknown property type "formula".*title, rich_text, number/,
    );
  });

  it('names the property and expected shape on a bad value', () => {
    expect(() => toNotionProperties({ Won: { type: 'checkbox', value: 'yes' } })).toThrow(
      /property "Won".*true or false/,
    );
    expect(() => toNotionProperties({ N: { type: 'number', value: 'lots' } })).toThrow(
      /property "N".*expects a number/,
    );
  });

  it('rejects prototype-clobbering property names instead of silently dropping them', () => {
    expect(() =>
      toNotionProperties(JSON.parse('{"__proto__": {"type": "rich_text", "value": "x"}}')),
    ).toThrow(/"__proto__" is not allowed/);
    expect(() => toNotionSchemaProperties({ constructor: 'rich_text' })).toThrow(
      /"constructor" is not allowed/,
    );
  });
});

describe('toNotionSchemaProperties', () => {
  it('builds a full schema from type strings and specs', () => {
    const out = toNotionSchemaProperties(
      {
        Name: 'title',
        Notes: 'rich_text',
        'Check Size': { type: 'number', format: 'dollar' },
        Tier: { type: 'select', options: ['1', '2', '3'] },
        Tags: { type: 'multi_select', options: ['ai'] },
        Due: 'date',
        Won: 'checkbox',
        Deal: { type: 'relation', dataSourceId: DS_ID },
      },
      { requireTitle: true },
    );
    expect(out).toMatchObject({
      Name: { title: {} },
      Notes: { rich_text: {} },
      'Check Size': { number: { format: 'dollar' } },
      Tier: { select: { options: [{ name: '1' }, { name: '2' }, { name: '3' }] } },
      Tags: { multi_select: { options: [{ name: 'ai' }] } },
      Due: { date: {} },
      Won: { checkbox: {} },
      Deal: { relation: { data_source_id: DS_ID, type: 'single_property', single_property: {} } },
    });
  });

  it('requires exactly one title property when requireTitle', () => {
    expect(() => toNotionSchemaProperties({ Notes: 'rich_text' }, { requireTitle: true })).toThrow(
      /exactly one "title"/,
    );
    expect(() =>
      toNotionSchemaProperties({ A: 'title', B: 'title' }, { requireTitle: true }),
    ).toThrow(/got 2/);
  });

  it('rejects status creation with a pointer to the Notion UI', () => {
    expect(() => toNotionSchemaProperties({ S: 'status' })).toThrow(/cannot create status/);
  });

  it('requires a UUID dataSourceId for relations', () => {
    expect(() => toNotionSchemaProperties({ Deal: 'relation' })).toThrow(/requires dataSourceId/);
    expect(() =>
      toNotionSchemaProperties({ Deal: { type: 'relation', dataSourceId: 'ds-1' } }),
    ).toThrow(/requires dataSourceId/);
  });
});
