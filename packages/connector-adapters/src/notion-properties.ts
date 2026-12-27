/**
 * Pure converters between LLM-ergonomic flattened property maps and Notion's
 * property-value / property-schema JSON. No fetch, no credential — errors are
 * thrown with agent-correctable messages (the tool layer surfaces them as
 * BAD_REQUEST tool results, so the model can self-correct in one retry).
 *
 * The write contract is fetch-first: the agent reads the data source schema
 * (get_database / get_data_source) to learn each property's name and type,
 * then passes typed values here. Bare scalars are accepted where the type is
 * unambiguous (number, boolean, string[]); bare strings coerce to rich_text.
 */

// Notion caps a single rich-text object's text.content at 2000 chars.
export const RICH_TEXT_MAX = 2000;

// Notion object ids are UUIDs (32 hex, with or without dashes). Path ids are
// SSRF-guarded (a prompt-injected id like `../../../v1/pages/<id>` could
// traverse to another Notion endpoint); body ids (people/relation) share the
// check so a bad id fails here with a correctable error, not an opaque 400.
export const NOTION_ID =
  /^[0-9a-fA-F]{32}$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function assertNotionId(id: string): string {
  if (!NOTION_ID.test(id)) throw new Error(`invalid notion id: ${JSON.stringify(id)}`);
  return id;
}

// A key named __proto__/constructor/prototype hits the prototype setter when
// assigned onto a plain object, so it silently vanishes from the JSON body —
// the op would no-op that property with no error.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export function assertSafeKey(name: string): string {
  if (UNSAFE_KEYS.has(name)) throw new Error(`property name ${JSON.stringify(name)} is not allowed`);
  return name;
}

/** Split text into rich-text objects at Notion's 2000-char content cap. */
export function toRichText(text: string): Array<{ type: 'text'; text: { content: string } }> {
  if (text.length === 0) return [];
  const out: Array<{ type: 'text'; text: { content: string } }> = [];
  for (let i = 0; i < text.length; i += RICH_TEXT_MAX) {
    out.push({ type: 'text', text: { content: text.slice(i, i + RICH_TEXT_MAX) } });
  }
  return out;
}

const VALUE_TYPES = [
  'title',
  'rich_text',
  'number',
  'select',
  'multi_select',
  'status',
  'date',
  'checkbox',
  'url',
  'email',
  'phone_number',
  'people',
  'relation',
  'files',
] as const;
type ValueType = (typeof VALUE_TYPES)[number];

export type NotionPropertyInput =
  | string
  | number
  | boolean
  | string[]
  | null
  | { type: string; value: unknown };

function fail(name: string, message: string): never {
  throw new Error(`property "${name}": ${message}`);
}

function asString(name: string, type: string, v: unknown): string {
  if (typeof v !== 'string') fail(name, `type "${type}" expects a string value`);
  return v;
}

function asStringArray(name: string, type: string, v: unknown): string[] {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? [v] : null;
  if (!arr || !arr.every((x) => typeof x === 'string')) {
    fail(name, `type "${type}" expects an array of strings`);
  }
  return arr;
}

/** One typed value → the Notion property-value object. */
function coerceTyped(name: string, type: ValueType, value: unknown): unknown {
  // A null value clears the property (Notion accepts null for every clearable type).
  if (value === null) return null;
  switch (type) {
    case 'title':
      return { title: toRichText(asString(name, type, value)) };
    case 'rich_text':
      return { rich_text: toRichText(asString(name, type, value)) };
    case 'number': {
      // Number('') and Number('  ') are 0 — reject instead of writing a silent 0.
      if (typeof value === 'string' && value.trim() === '') {
        fail(name, 'type "number" expects a number, got an empty string');
      }
      const n = typeof value === 'string' ? Number(value) : value;
      if (typeof n !== 'number' || Number.isNaN(n)) fail(name, 'type "number" expects a number');
      return { number: n };
    }
    case 'select':
      return { select: { name: asString(name, type, value) } };
    case 'status':
      return { status: { name: asString(name, type, value) } };
    case 'multi_select':
      return { multi_select: asStringArray(name, type, value).map((n) => ({ name: n })) };
    case 'date': {
      if (typeof value === 'string') return { date: { start: value } };
      if (typeof value === 'object' && value !== null && 'start' in value) return { date: value };
      fail(name, 'type "date" expects an ISO-8601 string or { start, end? }');
      break;
    }
    case 'checkbox':
      if (typeof value !== 'boolean') fail(name, 'type "checkbox" expects true or false');
      return { checkbox: value };
    case 'url':
      return { url: asString(name, type, value) };
    case 'email':
      return { email: asString(name, type, value) };
    case 'phone_number':
      return { phone_number: asString(name, type, value) };
    case 'people':
      return {
        people: asStringArray(name, type, value).map((id) => {
          if (!NOTION_ID.test(id)) {
            fail(name, `type "people" expects Notion user ids (UUIDs) — resolve them with list_users`);
          }
          return { object: 'user', id };
        }),
      };
    case 'relation':
      return {
        relation: asStringArray(name, type, value).map((id) => {
          if (!NOTION_ID.test(id)) fail(name, 'type "relation" expects Notion page ids (UUIDs)');
          return { id };
        }),
      };
    case 'files':
      return {
        files: asStringArray(name, type, value).map((url) => ({
          name: url.slice(0, 100),
          external: { url },
        })),
      };
  }
}

/**
 * Flattened property map → Notion `properties` object for page create/update.
 * Values are either typed (`{ type: "select", value: "Tier 1" }`) or bare
 * scalars inferred as: boolean → checkbox, number → number, string[] →
 * multi_select, string → rich_text, null → clear.
 */
export function toNotionProperties(
  props: Record<string, NotionPropertyInput>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, input] of Object.entries(props)) {
    assertSafeKey(name);
    if (input === null) {
      out[name] = null;
    } else if (typeof input === 'object' && !Array.isArray(input)) {
      const type = input.type as ValueType;
      if (!VALUE_TYPES.includes(type)) {
        fail(
          name,
          `unknown property type "${input.type}" — supported: ${VALUE_TYPES.join(', ')}`,
        );
      }
      out[name] = coerceTyped(name, type, input.value);
    } else if (typeof input === 'boolean') {
      out[name] = coerceTyped(name, 'checkbox', input);
    } else if (typeof input === 'number') {
      out[name] = coerceTyped(name, 'number', input);
    } else if (Array.isArray(input)) {
      out[name] = coerceTyped(name, 'multi_select', input);
    } else {
      out[name] = coerceTyped(name, 'rich_text', input);
    }
  }
  return out;
}

// ── Schema (create_database / update_data_source) ───────────────────────────

const SCHEMA_TYPES = [
  'title',
  'rich_text',
  'number',
  'select',
  'multi_select',
  'date',
  'checkbox',
  'url',
  'email',
  'phone_number',
  'people',
  'files',
  'relation',
] as const;
type SchemaType = (typeof SCHEMA_TYPES)[number];

export type NotionSchemaInput =
  | string
  | { type: string; options?: string[]; format?: string; dataSourceId?: string };

/** One schema entry → the Notion property-schema object. */
function coerceSchema(name: string, input: NotionSchemaInput): unknown {
  const spec = typeof input === 'string' ? { type: input } : input;
  const type = spec.type as SchemaType;
  if (type === ('status' as string)) {
    fail(name, 'the Notion API cannot create status properties — create them in the Notion UI');
  }
  if (!SCHEMA_TYPES.includes(type)) {
    fail(name, `unknown schema type "${spec.type}" — supported: ${SCHEMA_TYPES.join(', ')}`);
  }
  switch (type) {
    case 'number':
      return { number: { format: spec.format ?? 'number' } };
    case 'select':
      return { select: { options: (spec.options ?? []).map((n) => ({ name: n })) } };
    case 'multi_select':
      return { multi_select: { options: (spec.options ?? []).map((n) => ({ name: n })) } };
    case 'relation': {
      if (!spec.dataSourceId || !NOTION_ID.test(spec.dataSourceId)) {
        fail(name, 'schema type "relation" requires dataSourceId (the related data source id, a UUID)');
      }
      return {
        relation: {
          data_source_id: spec.dataSourceId,
          type: 'single_property',
          single_property: {},
        },
      };
    }
    default:
      return { [type]: {} };
  }
}

/**
 * Simplified schema map → Notion property-schema `properties` object.
 * `{"Name": "title", "Tier": {"type": "select", "options": ["1", "2"]}}`.
 * When `requireTitle` (database creation), exactly one title property must be present.
 */
export function toNotionSchemaProperties(
  schema: Record<string, NotionSchemaInput>,
  opts: { requireTitle?: boolean } = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let titles = 0;
  for (const [name, input] of Object.entries(schema)) {
    assertSafeKey(name);
    const type = typeof input === 'string' ? input : input.type;
    if (type === 'title') titles += 1;
    out[name] = coerceSchema(name, input);
  }
  if (opts.requireTitle && titles !== 1) {
    throw new Error(
      `a database needs exactly one "title" property in its schema (got ${titles}) — e.g. {"Name": "title"}`,
    );
  }
  return out;
}
