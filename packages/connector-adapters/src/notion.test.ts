import { describe, it, expect } from 'vitest';
import { buildNotionRequest, parseNotionId } from './notion.js';

const DB_ID = '11111111111111111111111111111111';
const PAGE_ID = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9';

describe('buildNotionRequest', () => {
  it('create_page → POST /v1/pages under the target database', () => {
    const r = buildNotionRequest({ op: 'create_page', databaseId: DB_ID, customer: 'Acme' });
    expect(r.method).toBe('POST');
    expect(r.url).toBe('https://api.notion.com/v1/pages');
    expect(r.headers['Notion-Version']).toBeTruthy();
    const body = JSON.parse(r.body!);
    expect(body.parent.database_id).toBe(DB_ID);
    expect(body.properties.Name.title[0].text.content).toBe('Acme');
  });

  it('log_append → PATCH blocks/{pageId}/children with a paragraph block', () => {
    const r = buildNotionRequest({
      op: 'log_append',
      pageId: PAGE_ID,
      ts: '2026-06-20T00:00:00Z',
      source: 'gmail',
      summary: 'kickoff call',
    });
    expect(r.method).toBe('PATCH');
    expect(r.url).toBe(`https://api.notion.com/v1/blocks/${PAGE_ID}/children`);
    const body = JSON.parse(r.body!);
    expect(body.children[0].type).toBe('paragraph');
    expect(body.children[0].paragraph.rich_text[0].text.content).toContain('kickoff call');
    expect(body.children[0].paragraph.rich_text[0].text.content).toContain('gmail');
  });

  it('todo → PATCH blocks/{pageId}/children with an unchecked to_do block', () => {
    const r = buildNotionRequest({ op: 'todo', pageId: PAGE_ID, todo: 'send pricing' });
    expect(r.method).toBe('PATCH');
    const body = JSON.parse(r.body!);
    expect(body.children[0].type).toBe('to_do');
    expect(body.children[0].to_do.checked).toBe(false);
    expect(body.children[0].to_do.rich_text[0].text.content).toBe('send pricing');
  });

  it('search → POST /v1/search with query + object filter, no id in path', () => {
    const r = buildNotionRequest({ op: 'search', query: 'Acme', filter: 'data_source', pageSize: 10 });
    expect(r.method).toBe('POST');
    expect(r.url).toBe('https://api.notion.com/v1/search');
    const body = JSON.parse(r.body!);
    expect(body.query).toBe('Acme');
    expect(body.filter).toEqual({ value: 'data_source', property: 'object' });
    expect(body.page_size).toBe(10);
  });

  it('get_database → GET /v1/databases/{id} (resolves data_sources)', () => {
    const r = buildNotionRequest({ op: 'get_database', databaseId: DB_ID });
    expect(r.method).toBe('GET');
    expect(r.url).toBe(`https://api.notion.com/v1/databases/${DB_ID}`);
    expect(r.body).toBeUndefined();
  });

  it('query_data_source → POST /v1/data_sources/{id}/query with filter + page_size', () => {
    const r = buildNotionRequest({
      op: 'query_data_source',
      dataSourceId: DB_ID,
      pageSize: 10,
      filter: { property: 'Status', select: { equals: 'Open' } },
    });
    expect(r.method).toBe('POST');
    expect(r.url).toBe(`https://api.notion.com/v1/data_sources/${DB_ID}/query`);
    const body = JSON.parse(r.body!);
    expect(body.page_size).toBe(10);
    expect(body.filter).toEqual({ property: 'Status', select: { equals: 'Open' } });
  });

  it('pins every op to the 2025-09-03 data-sources API version', () => {
    for (const r of [
      buildNotionRequest({ op: 'get_page', pageId: PAGE_ID }),
      buildNotionRequest({ op: 'get_page_markdown', pageId: PAGE_ID }),
      buildNotionRequest({ op: 'query_data_source', dataSourceId: DB_ID }),
    ]) {
      expect(r.headers['Notion-Version']).toBe('2025-09-03');
    }
  });

  it('search → omits query/filter when absent (browse all)', () => {
    const r = buildNotionRequest({ op: 'search' });
    const body = JSON.parse(r.body!);
    expect(body.query).toBeUndefined();
    expect(body.filter).toBeUndefined();
    expect(body.page_size).toBe(25);
  });

  it('get_block_children → GET blocks/{id}/children with page_size', () => {
    const r = buildNotionRequest({ op: 'get_block_children', blockId: PAGE_ID });
    expect(r.method).toBe('GET');
    expect(r.url).toBe(
      `https://api.notion.com/v1/blocks/${PAGE_ID}/children?page_size=100`,
    );
    expect(r.body).toBeUndefined();
  });

  it('get_block_children → forwards start_cursor for pagination', () => {
    const r = buildNotionRequest({
      op: 'get_block_children',
      blockId: PAGE_ID,
      pageSize: 50,
      startCursor: 'cur_1',
    });
    expect(r.url).toContain('page_size=50');
    expect(r.url).toContain('start_cursor=cur_1');
  });

  it('get_page_markdown → GET pages/{id}/markdown', () => {
    const r = buildNotionRequest({ op: 'get_page_markdown', pageId: PAGE_ID });
    expect(r.method).toBe('GET');
    expect(r.url).toBe(`https://api.notion.com/v1/pages/${PAGE_ID}/markdown`);
  });

  it('get_page_markdown → adds include_transcript only when requested', () => {
    expect(buildNotionRequest({ op: 'get_page_markdown', pageId: PAGE_ID }).url).not.toContain(
      'include_transcript',
    );
    expect(
      buildNotionRequest({ op: 'get_page_markdown', pageId: PAGE_ID, includeTranscript: true }).url,
    ).toContain('include_transcript=true');
  });

  it('rejects a non-id (path-traversal) pageId instead of building a traversing URL', () => {
    expect(() =>
      buildNotionRequest({ op: 'todo', pageId: '../../../v1/pages/' + DB_ID, todo: 'x' }),
    ).toThrow(/invalid notion id/);
  });

  it('get_data_source → GET /v1/data_sources/{id}', () => {
    const r = buildNotionRequest({ op: 'get_data_source', dataSourceId: DB_ID });
    expect(r.method).toBe('GET');
    expect(r.url).toBe(`https://api.notion.com/v1/data_sources/${DB_ID}`);
    expect(r.body).toBeUndefined();
  });

  it('query_data_source → forwards sorts and start_cursor', () => {
    const r = buildNotionRequest({
      op: 'query_data_source',
      dataSourceId: DB_ID,
      sorts: [{ property: 'Tier', direction: 'ascending' }],
      startCursor: 'cur_2',
    });
    const body = JSON.parse(r.body!);
    expect(body.sorts).toEqual([{ property: 'Tier', direction: 'ascending' }]);
    expect(body.start_cursor).toBe('cur_2');
  });

  it('list_users → GET /v1/users with pagination', () => {
    const r = buildNotionRequest({ op: 'list_users', pageSize: 50, startCursor: 'cur_1' });
    expect(r.method).toBe('GET');
    expect(r.url).toContain('https://api.notion.com/v1/users?page_size=50');
    expect(r.url).toContain('start_cursor=cur_1');
  });

  it('get_comments → GET /v1/comments?block_id={pageId}', () => {
    const r = buildNotionRequest({ op: 'get_comments', pageId: PAGE_ID });
    expect(r.method).toBe('GET');
    expect(r.url).toContain(`block_id=${PAGE_ID}`);
  });

  it('create_database_page → POST /v1/pages with data_source parent, coerced properties, markdown body', () => {
    const r = buildNotionRequest({
      op: 'create_database_page',
      dataSourceId: DB_ID,
      properties: {
        Name: { type: 'title', value: 'Jane Doe' },
        Tier: { type: 'select', value: '1' },
        'Check Size': 250000,
      },
      content: '## Notes\n- met at dinner',
      iconEmoji: '🦄',
    });
    expect(r.method).toBe('POST');
    expect(r.url).toBe('https://api.notion.com/v1/pages');
    const body = JSON.parse(r.body!);
    expect(body.parent).toEqual({ type: 'data_source_id', data_source_id: DB_ID });
    expect(body.properties.Name.title[0].text.content).toBe('Jane Doe');
    expect(body.properties.Tier.select.name).toBe('1');
    expect(body.properties['Check Size'].number).toBe(250000);
    expect(body.children.map((b: { type: string }) => b.type)).toEqual([
      'heading_2',
      'bulleted_list_item',
    ]);
    expect(body.icon).toEqual({ type: 'emoji', emoji: '🦄' });
  });

  it('create_database_page → rejects an empty properties map with a fetch-first hint', () => {
    expect(() =>
      buildNotionRequest({ op: 'create_database_page', dataSourceId: DB_ID, properties: {} }),
    ).toThrow(/read the schema first/i);
  });

  it('create_database_page → rejects a property map with no title property', () => {
    // A bare string infers rich_text, so {"Name": "Acme"} would 400 upstream
    // against the title property — the builder catches it locally instead.
    expect(() =>
      buildNotionRequest({
        op: 'create_database_page',
        dataSourceId: DB_ID,
        properties: { Name: 'Acme' },
      }),
    ).toThrow(/title property.*get_data_source/);
  });

  it('legacy write ops chunk long text at the 2000-char rich text cap', () => {
    const long = 'x'.repeat(4100);
    const page = JSON.parse(
      buildNotionRequest({ op: 'create_page', databaseId: DB_ID, customer: long }).body!,
    );
    const todo = JSON.parse(buildNotionRequest({ op: 'todo', pageId: PAGE_ID, todo: long }).body!);
    for (const rich of [page.properties.Name.title, todo.children[0].to_do.rich_text]) {
      expect(rich.length).toBe(3);
      expect(rich.every((t: { text: { content: string } }) => t.text.content.length <= 2000)).toBe(
        true,
      );
    }
  });

  it('update_page_properties → PATCH /v1/pages/{id} with properties and in_trash', () => {
    const r = buildNotionRequest({
      op: 'update_page_properties',
      pageId: PAGE_ID,
      properties: { Tier: { type: 'select', value: '2' }, Notes: null },
      inTrash: false,
    });
    expect(r.method).toBe('PATCH');
    expect(r.url).toBe(`https://api.notion.com/v1/pages/${PAGE_ID}`);
    const body = JSON.parse(r.body!);
    expect(body.properties.Tier.select.name).toBe('2');
    expect(body.properties.Notes).toBeNull();
    expect(body.in_trash).toBe(false);
  });

  it('update_page_properties → rejects a no-op call', () => {
    expect(() => buildNotionRequest({ op: 'update_page_properties', pageId: PAGE_ID })).toThrow(
      /at least one of/,
    );
  });

  it('append_content → PATCH blocks/{id}/children with converted markdown', () => {
    const r = buildNotionRequest({
      op: 'append_content',
      blockId: PAGE_ID,
      content: '# Log\n- [ ] follow up',
    });
    expect(r.method).toBe('PATCH');
    expect(r.url).toBe(`https://api.notion.com/v1/blocks/${PAGE_ID}/children`);
    const body = JSON.parse(r.body!);
    expect(body.children.map((b: { type: string }) => b.type)).toEqual(['heading_1', 'to_do']);
  });

  it('create_database → POST /v1/databases with initial_data_source schema', () => {
    const r = buildNotionRequest({
      op: 'create_database',
      parentPageId: PAGE_ID,
      title: 'Investor CRM',
      properties: { Name: 'title', Tier: { type: 'select', options: ['1', '2'] } },
    });
    expect(r.method).toBe('POST');
    expect(r.url).toBe('https://api.notion.com/v1/databases');
    const body = JSON.parse(r.body!);
    expect(body.parent).toEqual({ type: 'page_id', page_id: PAGE_ID });
    expect(body.title[0].text.content).toBe('Investor CRM');
    expect(body.initial_data_source.properties.Name).toEqual({ title: {} });
    expect(body.initial_data_source.properties.Tier.select.options).toEqual([
      { name: '1' },
      { name: '2' },
    ]);
  });

  it('create_database → requires a title property in the schema', () => {
    expect(() =>
      buildNotionRequest({
        op: 'create_database',
        parentPageId: PAGE_ID,
        title: 'X',
        properties: { Notes: 'rich_text' },
      }),
    ).toThrow(/exactly one "title"/);
  });

  it('update_data_source → PATCH /v1/data_sources/{id} with add/rename/remove', () => {
    const r = buildNotionRequest({
      op: 'update_data_source',
      dataSourceId: DB_ID,
      addProperties: { Priority: { type: 'select', options: ['High', 'Low'] } },
      renameProperties: { 'Old Name': 'New Name' },
      removeProperties: ['Deprecated'],
      title: 'Investor CRM v2',
    });
    expect(r.method).toBe('PATCH');
    expect(r.url).toBe(`https://api.notion.com/v1/data_sources/${DB_ID}`);
    const body = JSON.parse(r.body!);
    expect(body.properties.Priority.select.options).toEqual([{ name: 'High' }, { name: 'Low' }]);
    expect(body.properties['Old Name']).toEqual({ name: 'New Name' });
    expect(body.properties.Deprecated).toBeNull();
    expect(body.title[0].text.content).toBe('Investor CRM v2');
  });

  it('update_data_source → rejects a no-op call', () => {
    expect(() => buildNotionRequest({ op: 'update_data_source', dataSourceId: DB_ID })).toThrow(
      /at least one of/,
    );
  });

  it('create_comment → POST /v1/comments on a page, or a discussion reply', () => {
    const page = buildNotionRequest({ op: 'create_comment', pageId: PAGE_ID, text: 'ship it' });
    expect(page.method).toBe('POST');
    expect(page.url).toBe('https://api.notion.com/v1/comments');
    const pageBody = JSON.parse(page.body!);
    expect(pageBody.parent).toEqual({ page_id: PAGE_ID });
    expect(pageBody.rich_text[0].text.content).toBe('ship it');

    const reply = buildNotionRequest({ op: 'create_comment', discussionId: DB_ID, text: 'done' });
    const replyBody = JSON.parse(reply.body!);
    expect(replyBody.discussion_id).toBe(DB_ID);
    expect(replyBody.parent).toBeUndefined();
  });

  it('create_comment → requires pageId or discussionId', () => {
    expect(() => buildNotionRequest({ op: 'create_comment', text: 'x' })).toThrow(
      /pageId .*or discussionId/,
    );
  });

  it('create_comment → rejects empty/whitespace text (Notion 400s an empty rich_text)', () => {
    expect(() => buildNotionRequest({ op: 'create_comment', pageId: PAGE_ID, text: '  ' })).toThrow(
      /non-empty text/,
    );
  });

  it('new write ops reject traversal ids too', () => {
    expect(() =>
      buildNotionRequest({
        op: 'create_database_page',
        dataSourceId: '../v1/users',
        properties: { Name: { type: 'title', value: 'x' } },
      }),
    ).toThrow(/invalid notion id/);
    expect(() =>
      buildNotionRequest({ op: 'append_content', blockId: 'not-an-id', content: 'x' }),
    ).toThrow(/invalid notion id/);
  });
});

describe('parseNotionId', () => {
  it('reads the created page id', () => {
    expect(parseNotionId(JSON.stringify({ id: 'page_new' }))).toBe('page_new');
  });
  it('reads the first appended block id from results', () => {
    expect(parseNotionId(JSON.stringify({ results: [{ id: 'block_1' }] }))).toBe('block_1');
  });
  it('returns null on unparseable body', () => {
    expect(parseNotionId('not json')).toBeNull();
  });
});
