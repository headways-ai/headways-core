import * as oauth from './oauth.js';
import { markdownToNotionBlocks } from './notion-markdown.js';
import {
  assertNotionId,
  assertSafeKey,
  toNotionProperties,
  toNotionSchemaProperties,
  toRichText,
  type NotionPropertyInput,
  type NotionSchemaInput,
} from './notion-properties.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

export type { ProviderRequest };

const NOTION_BASE = 'https://api.notion.com/v1';
// 2025-09-03 is the data-sources API: row queries moved to /data_sources/{id}/query
// (resolve the id via get_database or search). Bumping this changes that contract.
const NOTION_VERSION = '2025-09-03';

/** The CRM write operations a per-change OutboundAction maps to. */
export type NotionWrite =
  | { op: 'create_page'; databaseId: string; customer: string }
  | { op: 'log_append'; pageId: string; ts: string; source: string; summary: string }
  | { op: 'todo'; pageId: string; todo: string }
  | {
      op: 'create_database_page';
      dataSourceId: string;
      properties: Record<string, NotionPropertyInput>;
      content?: string;
      iconEmoji?: string;
    }
  | {
      op: 'update_page_properties';
      pageId: string;
      properties?: Record<string, NotionPropertyInput>;
      inTrash?: boolean;
      iconEmoji?: string;
    }
  | { op: 'append_content'; blockId: string; content: string }
  | {
      op: 'create_database';
      parentPageId: string;
      title: string;
      properties: Record<string, NotionSchemaInput>;
    }
  | {
      op: 'update_data_source';
      dataSourceId: string;
      title?: string;
      addProperties?: Record<string, NotionSchemaInput>;
      renameProperties?: Record<string, string>;
      removeProperties?: string[];
    }
  | { op: 'create_comment'; pageId?: string; discussionId?: string; text: string };

export type NotionRead =
  | { op: 'get_page'; pageId: string }
  | { op: 'get_page_markdown'; pageId: string; includeTranscript?: boolean }
  | { op: 'get_block_children'; blockId: string; pageSize?: number; startCursor?: string }
  | { op: 'get_database'; databaseId: string }
  | { op: 'get_data_source'; dataSourceId: string }
  | {
      op: 'query_data_source';
      dataSourceId: string;
      pageSize?: number;
      filter?: unknown;
      sorts?: Array<{ property?: string; timestamp?: string; direction: string }>;
      startCursor?: string;
    }
  | { op: 'list_users'; pageSize?: number; startCursor?: string }
  | { op: 'get_comments'; pageId: string; pageSize?: number; startCursor?: string }
  | {
      op: 'search';
      query?: string;
      filter?: 'page' | 'data_source';
      pageSize?: number;
      startCursor?: string;
    };

export type NotionCall = NotionWrite | NotionRead;

function headers(): Record<string, string> {
  return { 'content-type': 'application/json', 'Notion-Version': NOTION_VERSION };
}

/**
 * Build the Notion API request for a CRM write. Pure (no fetch, no credential) —
 * the egress gateway injects the Authorization header and forwards it.
 */
export function buildNotionRequest(w: NotionCall): ProviderRequest {
  switch (w.op) {
    case 'get_page':
      return {
        method: 'GET',
        url: `${NOTION_BASE}/pages/${assertNotionId(w.pageId)}`,
        headers: headers(),
      };
    case 'get_page_markdown': {
      const u = new URL(`${NOTION_BASE}/pages/${assertNotionId(w.pageId)}/markdown`);
      if (w.includeTranscript) u.searchParams.set('include_transcript', 'true');
      return { method: 'GET', url: u.toString(), headers: headers() };
    }
    case 'get_block_children': {
      // A page id IS a block id; this returns the page body. Notion caps
      // page_size at 100 and paginates nested blocks via has_children — the
      // agent recurses by calling this again with a child block id.
      const u = new URL(`${NOTION_BASE}/blocks/${assertNotionId(w.blockId)}/children`);
      u.searchParams.set('page_size', String(w.pageSize ?? 100));
      if (w.startCursor) u.searchParams.set('start_cursor', w.startCursor);
      return { method: 'GET', url: u.toString(), headers: headers() };
    }
    case 'get_database':
      return {
        method: 'GET',
        url: `${NOTION_BASE}/databases/${assertNotionId(w.databaseId)}`,
        headers: headers(),
      };
    case 'get_data_source':
      return {
        method: 'GET',
        url: `${NOTION_BASE}/data_sources/${assertNotionId(w.dataSourceId)}`,
        headers: headers(),
      };
    case 'query_data_source':
      return {
        method: 'POST',
        url: `${NOTION_BASE}/data_sources/${assertNotionId(w.dataSourceId)}/query`,
        headers: headers(),
        body: JSON.stringify({
          page_size: w.pageSize ?? 25,
          ...(w.filter ? { filter: w.filter } : {}),
          ...(w.sorts && w.sorts.length > 0 ? { sorts: w.sorts } : {}),
          ...(w.startCursor ? { start_cursor: w.startCursor } : {}),
        }),
      };
    case 'list_users': {
      const u = new URL(`${NOTION_BASE}/users`);
      u.searchParams.set('page_size', String(Math.min(w.pageSize ?? 100, 100)));
      if (w.startCursor) u.searchParams.set('start_cursor', w.startCursor);
      return { method: 'GET', url: u.toString(), headers: headers() };
    }
    case 'get_comments': {
      const u = new URL(`${NOTION_BASE}/comments`);
      u.searchParams.set('block_id', assertNotionId(w.pageId));
      u.searchParams.set('page_size', String(Math.min(w.pageSize ?? 100, 100)));
      if (w.startCursor) u.searchParams.set('start_cursor', w.startCursor);
      return { method: 'GET', url: u.toString(), headers: headers() };
    }
    case 'search':
      // No id in the path, so no traversal risk — `query` is a title search and
      // `filter` narrows to pages vs data sources. The id-first read ops
      // (get_page, get_database, query_data_source) consume the ids this returns.
      return {
        method: 'POST',
        url: `${NOTION_BASE}/search`,
        headers: headers(),
        body: JSON.stringify({
          ...(w.query ? { query: w.query } : {}),
          ...(w.filter ? { filter: { value: w.filter, property: 'object' } } : {}),
          page_size: w.pageSize ?? 25,
          ...(w.startCursor ? { start_cursor: w.startCursor } : {}),
        }),
      };
    case 'create_page':
      return {
        method: 'POST',
        url: `${NOTION_BASE}/pages`,
        headers: headers(),
        body: JSON.stringify({
          parent: { database_id: assertNotionId(w.databaseId) },
          properties: { Name: { title: toRichText(w.customer) } },
        }),
      };
    case 'log_append':
      return {
        method: 'PATCH',
        url: `${NOTION_BASE}/blocks/${assertNotionId(w.pageId)}/children`,
        headers: headers(),
        body: JSON.stringify({
          children: [
            {
              object: 'block',
              type: 'paragraph',
              paragraph: {
                rich_text: toRichText(`[${w.ts}] (${w.source}) ${w.summary}`),
              },
            },
          ],
        }),
      };
    case 'todo':
      return {
        method: 'PATCH',
        url: `${NOTION_BASE}/blocks/${assertNotionId(w.pageId)}/children`,
        headers: headers(),
        body: JSON.stringify({
          children: [
            {
              object: 'block',
              type: 'to_do',
              to_do: { rich_text: toRichText(w.todo), checked: false },
            },
          ],
        }),
      };
    case 'create_database_page': {
      if (!w.properties || Object.keys(w.properties).length === 0) {
        throw new Error(
          'create_database_page needs a non-empty properties map — read the schema first (get_database / get_data_source) and include the title property, e.g. {"Name": {"type": "title", "value": "Acme"}}',
        );
      }
      const properties = toNotionProperties(w.properties);
      // Every data source row needs its title property, and a bare string
      // infers rich_text — catch the miss locally instead of an upstream 400.
      const hasTitle = Object.values(properties).some(
        (v) => v !== null && typeof v === 'object' && 'title' in v,
      );
      if (!hasTitle) {
        throw new Error(
          'create_database_page needs the title property passed as {"<name of the title property>": {"type": "title", "value": "..."}} — read the schema (get_data_source) to learn its name',
        );
      }
      return {
        method: 'POST',
        url: `${NOTION_BASE}/pages`,
        headers: headers(),
        body: JSON.stringify({
          parent: { type: 'data_source_id', data_source_id: assertNotionId(w.dataSourceId) },
          properties,
          ...(w.content ? { children: markdownToNotionBlocks(w.content) } : {}),
          ...(w.iconEmoji ? { icon: { type: 'emoji', emoji: w.iconEmoji } } : {}),
        }),
      };
    }
    case 'update_page_properties': {
      const hasProps = w.properties && Object.keys(w.properties).length > 0;
      if (!hasProps && w.inTrash === undefined && !w.iconEmoji) {
        throw new Error(
          'update_page_properties needs at least one of: properties, inTrash, iconEmoji',
        );
      }
      return {
        method: 'PATCH',
        url: `${NOTION_BASE}/pages/${assertNotionId(w.pageId)}`,
        headers: headers(),
        body: JSON.stringify({
          ...(hasProps ? { properties: toNotionProperties(w.properties!) } : {}),
          ...(w.inTrash !== undefined ? { in_trash: w.inTrash } : {}),
          ...(w.iconEmoji ? { icon: { type: 'emoji', emoji: w.iconEmoji } } : {}),
        }),
      };
    }
    case 'append_content':
      return {
        method: 'PATCH',
        url: `${NOTION_BASE}/blocks/${assertNotionId(w.blockId)}/children`,
        headers: headers(),
        body: JSON.stringify({ children: markdownToNotionBlocks(w.content) }),
      };
    case 'create_database':
      return {
        method: 'POST',
        url: `${NOTION_BASE}/databases`,
        headers: headers(),
        body: JSON.stringify({
          parent: { type: 'page_id', page_id: assertNotionId(w.parentPageId) },
          title: toRichText(w.title),
          initial_data_source: {
            properties: toNotionSchemaProperties(w.properties, { requireTitle: true }),
          },
        }),
      };
    case 'update_data_source': {
      const properties: Record<string, unknown> = toNotionSchemaProperties(w.addProperties ?? {});
      for (const [oldName, newName] of Object.entries(w.renameProperties ?? {})) {
        properties[assertSafeKey(oldName)] = { name: newName };
      }
      for (const name of w.removeProperties ?? []) {
        properties[assertSafeKey(name)] = null;
      }
      if (Object.keys(properties).length === 0 && !w.title) {
        throw new Error(
          'update_data_source needs at least one of: addProperties, renameProperties, removeProperties, title',
        );
      }
      return {
        method: 'PATCH',
        url: `${NOTION_BASE}/data_sources/${assertNotionId(w.dataSourceId)}`,
        headers: headers(),
        body: JSON.stringify({
          ...(Object.keys(properties).length > 0 ? { properties } : {}),
          ...(w.title ? { title: toRichText(w.title) } : {}),
        }),
      };
    }
    case 'create_comment': {
      if (!w.pageId && !w.discussionId) {
        throw new Error('create_comment needs pageId (new discussion) or discussionId (reply)');
      }
      if (!w.text.trim()) throw new Error('create_comment needs non-empty text');
      return {
        method: 'POST',
        url: `${NOTION_BASE}/comments`,
        headers: headers(),
        body: JSON.stringify({
          ...(w.discussionId
            ? { discussion_id: assertNotionId(w.discussionId) }
            : { parent: { page_id: assertNotionId(w.pageId!) } }),
          rich_text: toRichText(w.text),
        }),
      };
    }
  }
}

// ── Read builders (sync-engine ingest) ──────────────────────────────────────
// These build the list/read requests the connector sync fetcher pages through
// the egress gateway. Pure like the write builders above (no fetch, no
// credential); the gateway injects Authorization and forwards.

/**
 * Search across all pages the integration can see, newest-edited first. Used by
 * the sync fetcher's `listSince` to page recently-changed pages. `start_cursor`
 * carries Notion's real pagination cursor; the engine persists `next_cursor`.
 */
export function buildNotionSearchRequest(
  args: { pageSize?: number; startCursor?: string } = {},
): ProviderRequest {
  return {
    method: 'POST',
    url: `${NOTION_BASE}/search`,
    headers: headers(),
    body: JSON.stringify({
      // Only pages (not data sources) carry the block body we extract to text.
      filter: { value: 'page', property: 'object' },
      sort: { direction: 'descending', timestamp: 'last_edited_time' },
      // Notion caps page_size at 100; a larger value 400s the whole request.
      page_size: Math.min(args.pageSize ?? 25, 100),
      ...(args.startCursor ? { start_cursor: args.startCursor } : {}),
    }),
  };
}

/**
 * Fetch a block's (or page's — a page id IS a block id) direct children. The
 * fetcher walks these to reconstruct page text. Notion caps page_size at 100.
 */
export function buildNotionBlockChildrenRequest(args: {
  blockId: string;
  startCursor?: string;
}): ProviderRequest {
  const u = new URL(`${NOTION_BASE}/blocks/${assertNotionId(args.blockId)}/children`);
  u.searchParams.set('page_size', '100');
  if (args.startCursor) u.searchParams.set('start_cursor', args.startCursor);
  return { method: 'GET', url: u.toString(), headers: headers() };
}

type NotionRichText = { plain_text?: string };
type NotionSearchResult = {
  id?: string;
  url?: string;
  last_edited_time?: string;
  properties?: Record<string, { type?: string; title?: NotionRichText[] }>;
};

/** Concatenate the plain_text of a rich_text array. */
function richTextToPlain(rich?: NotionRichText[]): string {
  if (!Array.isArray(rich)) return '';
  return rich.map((r) => r?.plain_text ?? '').join('');
}

/** Pull the title off a page's properties (the title-typed property, whatever it's named). */
function pageTitle(result: NotionSearchResult): string {
  const props = result.properties ?? {};
  for (const prop of Object.values(props)) {
    if (prop?.type === 'title') return richTextToPlain(prop.title);
  }
  return '';
}

/** Normalize a /search response body into the fields the sync fetcher maps to SourceItems. */
export function parseNotionSearchResults(
  body: string,
): { id: string; url: string; lastEditedTime: string; title: string }[] {
  let parsed: { results?: NotionSearchResult[] };
  try {
    parsed = JSON.parse(body) as { results?: NotionSearchResult[] };
  } catch {
    return [];
  }
  const results = parsed.results ?? [];
  return results
    .filter((r): r is NotionSearchResult & { id: string } => typeof r.id === 'string')
    .map((r) => ({
      id: r.id,
      url: r.url ?? '',
      lastEditedTime: r.last_edited_time ?? '',
      title: pageTitle(r),
    }));
}

// Block types whose payload carries a rich_text array we extract text from.
const TEXT_BLOCK_TYPES = [
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'quote',
  'callout',
  'code',
] as const;

type NotionBlock = {
  type?: string;
} & Record<string, { rich_text?: NotionRichText[] } | unknown>;

/**
 * Walk a /blocks/{id}/children response and concatenate the plain text across the
 * common text-bearing block types (paragraph, headings, list items, to_do, quote,
 * callout, code), one block per line. See notion-source.ts for the depth caveat:
 * this reads a single level of children only.
 */
export function notionBlocksToText(body: string): string {
  let parsed: { results?: NotionBlock[] };
  try {
    parsed = JSON.parse(body) as { results?: NotionBlock[] };
  } catch {
    return '';
  }
  const lines: string[] = [];
  for (const block of parsed.results ?? []) {
    const type = block?.type;
    if (!type || !TEXT_BLOCK_TYPES.includes(type as (typeof TEXT_BLOCK_TYPES)[number])) continue;
    const payload = block[type] as { rich_text?: NotionRichText[] } | undefined;
    const text = richTextToPlain(payload?.rich_text);
    if (text) lines.push(text);
  }
  return lines.join('\n');
}

/** Extract the created object id (page, or first appended block) from a Notion response. */
export function parseNotionId(responseBody: string): string | null {
  try {
    const b = JSON.parse(responseBody) as { id?: string; results?: Array<{ id?: string }> };
    return b.id ?? b.results?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

const adapter: ConnectorAdapter = {
  key: 'notion',
  oauth,
  async ingestEvent() {
    throw new Error('notion.ingestEvent not implemented');
  },
  async send() {
    throw new Error('notion.send is via the egress gateway; use buildNotionRequest()');
  },
};

export default adapter;
