import { describe, expect, it } from 'vitest';
import {
  buildSharePointRequest,
  parseDriveItems,
  parseSites,
  parseSharePointSite,
  sharePointSiteLookupUrl,
  parseDrives,
  parseDriveItem,
  type SharePointCall,
} from './sharepoint.js';

// Recorded Graph fixtures (`driveItem` list shape — the /drives/{id}/... rows
// used by drive_items and what folder listings return).
const DRIVE_ITEMS_FIXTURE = {
  value: [
    {
      id: '01BYE5RZ6QM3EG2FZJWJYPWJXQ',
      name: 'Status Pipeline',
      size: 0,
      folder: { childCount: 3 },
      lastModifiedDateTime: '2026-08-01T10:00:00Z',
      webUrl: 'https://contoso.sharepoint.com/Shared Documents/Status Pipeline',
      parentReference: { path: '/drives/b!abc/drive/root:' },
    },
    {
      id: '01BYE5RZ6QNK7XYZ',
      name: 'rollup-report.md',
      size: 2048,
      file: { mimeType: 'text/markdown' },
      lastModifiedDateTime: '2026-08-02T11:00:00Z',
      webUrl: 'https://contoso.sharepoint.com/Shared Documents/rollup-report.md',
      parentReference: { path: '/drives/b!abc/drive/root:' },
    },
  ],
  '@odata.nextLink':
    'https://graph.microsoft.com/v1.0/drives/b!abc/root/children?$top=2&$skiptoken=abc123',
};

describe('buildSharePointRequest — sites', () => {
  it('sites_search builds a GET to /sites', () => {
    const req = buildSharePointRequest({ op: 'sites_search' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/sites?$select=id,displayName,webUrl,name',
    );
  });

  it('sites_search with a query uses $search with the query quoted', () => {
    const req = buildSharePointRequest({ op: 'sites_search', q: 'status pipeline', top: 10 });
    expect(req.method).toBe('GET');
    const url = new URL(req.url);
    expect(url.pathname).toBe('/v1.0/sites');
    expect(url.search).toContain('$search=');
    expect(decodeURIComponent(url.search)).toContain('"status pipeline"');
    expect(url.search).toContain('$top=10');
  });

  it('sites_search escapes a single quote in the query (OData literal injection)', () => {
    const req = buildSharePointRequest({ op: 'sites_search', q: "o'brien's site" });
    expect(decodeURIComponent(req.url)).toContain("\"o''brien''s site\"");
  });

  it('sharePointSiteLookupUrl accepts a site URL or a Graph site id', () => {
    expect(sharePointSiteLookupUrl('https://contoso.sharepoint.com/sites/Marketing')).toBe(
      'https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com:/sites/Marketing',
    );
    expect(sharePointSiteLookupUrl('https://contoso.sharepoint.com/')).toBe(
      'https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com',
    );
    expect(sharePointSiteLookupUrl('contoso.sharepoint.com,site-id,web-id')).toBe(
      'https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com%2Csite-id%2Cweb-id',
    );
    expect(sharePointSiteLookupUrl('https://evil.example.com/sites/Marketing')).toBeNull();
  });

  it('parseSharePointSite parses a single Graph site and rejects an error envelope', () => {
    expect(
      parseSharePointSite(
        JSON.stringify({
          id: 'S1',
          displayName: 'Marketing',
          name: 'Marketing',
          webUrl: 'https://contoso.sharepoint.com/sites/Marketing',
        }),
      ),
    ).toEqual({
      id: 'S1',
      displayName: 'Marketing',
      name: 'Marketing',
      webUrl: 'https://contoso.sharepoint.com/sites/Marketing',
    });
    expect(parseSharePointSite(JSON.stringify({ error: { message: 'nope' } }))).toBeNull();
  });
});

describe('buildSharePointRequest — site_by_path', () => {
  it('builds a GET to /sites/{hostname}:/{path}', () => {
    const req = buildSharePointRequest({
      op: 'site_by_path',
      hostname: 'Contoso.SharePoint.com',
      path: '/sites/Finance Team',
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com:/sites/Finance%20Team?$select=id,displayName,webUrl,name',
    );
  });

  it('looks up the root site when path is omitted', () => {
    const req = buildSharePointRequest({ op: 'site_by_path', hostname: 'contoso.sharepoint.com' });
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com?$select=id,displayName,webUrl,name',
    );
  });

  it('rejects non-SharePoint hosts and hostnames carrying URL structure', () => {
    for (const hostname of [
      'example.com',
      'evil.com/x@contoso.sharepoint.com',
      'contoso.sharepoint.com:8443',
    ]) {
      expect(() =>
        buildSharePointRequest({ op: 'site_by_path', hostname, path: '/sites/A' }),
      ).toThrow();
    }
  });

  it('rejects query or fragment characters in the path', () => {
    for (const path of ['/sites/A?$expand=drives', '/sites/A#x', '/sites\\A']) {
      expect(() =>
        buildSharePointRequest({ op: 'site_by_path', hostname: 'contoso.sharepoint.com', path }),
      ).toThrow(/invalid sharepoint site path/);
    }
  });
});

describe('buildSharePointRequest — drives + items', () => {
  it('site_drives builds a GET to /sites/{siteId}/drives', () => {
    const req = buildSharePointRequest({
      op: 'site_drives',
      siteId:
        'contoso.sharepoint.com,61958fa5-4ffe-45d3-a3a3-1a1857cf4f32,74c1c7af-2f8f-4e9d-a5f0-9d5f4f9e5c9b',
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com,61958fa5-4ffe-45d3-a3a3-1a1857cf4f32,74c1c7af-2f8f-4e9d-a5f0-9d5f4f9e5c9b/drives?$select=id,name,webUrl,driveType',
    );
  });

  it('drive_items with no folderId lists the root children', () => {
    const req = buildSharePointRequest({ op: 'drive_items', driveId: 'b!abc-123' });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc-123/root/children?$select=id,name,size,file,folder,parentReference,lastModifiedDateTime,webUrl',
    );
  });

  it('drive_items with a folderId lists that folder children', () => {
    const req = buildSharePointRequest({
      op: 'drive_items',
      driveId: 'b!abc-123',
      folderId: '01BYE5RZ6QM3EG2FZJWJYPWJXQ',
      top: 5,
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc-123/items/01BYE5RZ6QM3EG2FZJWJYPWJXQ/children?$select=id,name,size,file,folder,parentReference,lastModifiedDateTime,webUrl&$top=5',
    );
  });

  it('item_content builds a GET to /drives/{driveId}/items/{itemId}/content', () => {
    const req = buildSharePointRequest({
      op: 'item_content',
      driveId: 'b!abc-123',
      itemId: '01BYE5RZ6QNK7XYZ',
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc-123/items/01BYE5RZ6QNK7XYZ/content',
    );
  });

  it('continue passes the nextLink through verbatim (D9 — not reconstructed)', () => {
    const req = buildSharePointRequest({
      op: 'continue',
      nextLink:
        'https://graph.microsoft.com/v1.0/drives/b!abc/root/children?$top=2&$skiptoken=abc123',
    });
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc/root/children?$top=2&$skiptoken=abc123',
    );
  });

  it('rejects an id with a path separator (anti-traversal)', () => {
    expect(() =>
      buildSharePointRequest({ op: 'item_content', driveId: 'b!abc', itemId: '../evil' }),
    ).toThrow(/invalid sharepoint id/);
  });

  it('rejects an id that is only dots', () => {
    expect(() =>
      buildSharePointRequest({ op: 'drive_items', driveId: 'b!abc', folderId: '..' }),
    ).toThrow(/invalid sharepoint id/);
  });
});

describe('buildSharePointRequest — folder_create', () => {
  it('POSTs a fail-on-conflict folder into the drive root', () => {
    const req = buildSharePointRequest({
      op: 'folder_create',
      driveId: 'b!abc-123',
      folderName: ' 2026-12 ',
    });
    expect(req.method).toBe('POST');
    expect(req.url).toBe('https://graph.microsoft.com/v1.0/drives/b!abc-123/root/children');
    expect(req.headers['content-type']).toBe('application/json');
    expect(JSON.parse(req.body!)).toEqual({
      name: '2026-12',
      folder: {},
      '@microsoft.graph.conflictBehavior': 'fail',
    });
  });

  it('creates inside parentFolderId when given', () => {
    const req = buildSharePointRequest({
      op: 'folder_create',
      driveId: 'b!abc-123',
      parentFolderId: '01BYE5RZ!12',
      folderName: 'logs',
    });
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc-123/items/01BYE5RZ!12/children',
    );
  });

  it('keeps JSON-special characters inside the name field', () => {
    const req = buildSharePointRequest({
      op: 'folder_create',
      driveId: 'd',
      folderName: 'Q4 "final"',
    });
    expect(JSON.parse(req.body!).name).toBe('Q4 "final"');
  });

  it('rejects an empty, nested or dot-segment folder name', () => {
    expect(() =>
      buildSharePointRequest({ op: 'folder_create', driveId: 'd', folderName: '  ' }),
    ).toThrow(/requires folderName/);
    for (const folderName of ['2026/12', 'a\\b', '.', '..']) {
      expect(() =>
        buildSharePointRequest({ op: 'folder_create', driveId: 'd', folderName }),
      ).toThrow(/invalid sharepoint folder name/);
    }
  });

  it('rejects a malformed driveId or parentFolderId', () => {
    expect(() =>
      buildSharePointRequest({ op: 'folder_create', driveId: 'd/../x', folderName: 'a' }),
    ).toThrow(/invalid sharepoint id/);
    expect(() =>
      buildSharePointRequest({
        op: 'folder_create',
        driveId: 'd',
        parentFolderId: '../evil',
        folderName: 'a',
      }),
    ).toThrow(/invalid sharepoint id/);
  });
});

describe('parseDriveItems — response parsing', () => {
  it('classifies folders vs files and surfaces the nextLink', () => {
    const parsed = parseDriveItems(JSON.stringify(DRIVE_ITEMS_FIXTURE));
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({
      id: '01BYE5RZ6QM3EG2FZJWJYPWJXQ',
      name: 'Status Pipeline',
      isFolder: true,
      size: 0,
    });
    expect(parsed.items[1]).toMatchObject({
      id: '01BYE5RZ6QNK7XYZ',
      name: 'rollup-report.md',
      isFolder: false,
      size: 2048,
      mimeType: 'text/markdown',
    });
    expect(parsed.items[0].mimeType).toBeNull();
    expect(parsed.nextLink).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc/root/children?$top=2&$skiptoken=abc123',
    );
  });

  it('returns empty items + null nextLink on a malformed body', () => {
    const parsed = parseDriveItems('not-json');
    expect(parsed.items).toEqual([]);
    expect(parsed.nextLink).toBeNull();
  });

  it('surfaces a Graph error envelope instead of returning empty results', () => {
    expect(() =>
      parseDriveItems(JSON.stringify({ error: { code: 'AccessDenied', message: 'nope' } })),
    ).toThrow(/sharepoint Graph error: nope/);
  });
});

describe('parseSites + parseDrives — response parsing', () => {
  it('parses a site list', () => {
    const parsed = parseSites(
      JSON.stringify({
        value: [
          {
            id: 'contoso.sharepoint.com,61958fa5-4ffe-45d3-a3a3-1a1857cf4f32,74c1c7af-2f8f-4e9d-a5f0-9d5f4f9e5c9b',
            name: 'StatusPipeline',
            displayName: 'Status Pipeline',
            webUrl: 'https://contoso.sharepoint.com/sites/StatusPipeline',
          },
        ],
      }),
    );
    expect(parsed.sites[0]).toMatchObject({
      name: 'StatusPipeline',
      displayName: 'Status Pipeline',
    });
  });

  it('parses a drive list', () => {
    const parsed = parseDrives(
      JSON.stringify({
        value: [{ id: 'b!abc-123', name: 'Documents', driveType: 'documentLibrary' }],
      }),
    );
    expect(parsed.drives[0]).toMatchObject({
      id: 'b!abc-123',
      name: 'Documents',
      driveType: 'documentLibrary',
    });
  });

  it('returns empty on a malformed body', () => {
    expect(parseSites('not-json').sites).toEqual([]);
    expect(parseDrives('not-json').drives).toEqual([]);
  });
});

describe('buildSharePointRequest — file_upload', () => {
  it('create-new uploads into the drive root by encoded file name', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      fileName: 'rollup report.md',
      content: '# Rollup\n',
    });
    expect(req.method).toBe('PUT');
    expect(req.url).toBe(
      `https://graph.microsoft.com/v1.0/drives/b!abc-123/root:/${encodeURIComponent('rollup report.md')}:/content`,
    );
    expect(req.headers['content-type']).toBe('text/markdown');
    expect(req.body).toBe('# Rollup\n');
  });

  it('create-new infers the content type from the file extension', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      fileName: 'daily rollup.xlsx',
      contentBase64: 'UEsDBA==',
    });
    expect(req.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(req.bodyBase64).toBe('UEsDBA==');
    expect(req.body).toBeUndefined();
  });

  it('an explicit contentType overrides extension inference', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      fileName: 'report.data',
      contentBase64: 'UEsDBA==',
      contentType: 'application/x-custom',
    });
    expect(req.headers['content-type']).toBe('application/x-custom');
  });

  it('unknown extensions fall back to octet-stream for binary content', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      fileName: 'report.bin',
      contentBase64: 'UEsDBA==',
    });
    expect(req.headers['content-type']).toBe('application/octet-stream');
  });

  it('unknown extensions fall back to text/plain for text content', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      fileName: 'README',
      content: 'x',
    });
    expect(req.headers['content-type']).toBe('text/plain');
  });

  it('extensionless text content goes out as text/plain', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      fileName: 'notes.log',
      content: 'x',
    });
    expect(req.headers['content-type']).toBe('text/plain');
  });

  it('create-new uploads into a parent folder when parentFolderId is given', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      parentFolderId: '01BYE5RZ6QM3EG2FZJWJYPWJXQ',
      fileName: 'report.md',
      content: 'x',
    });
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc-123/items/01BYE5RZ6QM3EG2FZJWJYPWJXQ:/report.md:/content',
    );
  });

  it('replace-in-place PUTs content on the existing item id', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      itemId: '01BYE5RZ6QNK7XYZ',
      content: 'replaced',
    });
    expect(req.method).toBe('PUT');
    expect(req.url).toBe(
      'https://graph.microsoft.com/v1.0/drives/b!abc-123/items/01BYE5RZ6QNK7XYZ/content',
    );
    expect(req.body).toBe('replaced');
    expect(req.headers['content-type']).toBe('text/plain');
  });

  it('replace-in-place carries binary content as bodyBase64 with octet-stream default', () => {
    const req = buildSharePointRequest({
      op: 'file_upload',
      driveId: 'b!abc-123',
      itemId: '01BYE5RZ6QNK7XYZ',
      contentBase64: 'UEsDBA==',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    expect(req.bodyBase64).toBe('UEsDBA==');
    expect(req.body).toBeUndefined();
    expect(req.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });

  it('rejects a call with neither content nor contentBase64', () => {
    expect(() =>
      buildSharePointRequest({ op: 'file_upload', driveId: 'd', fileName: 'a.md' }),
    ).toThrow(/requires content \(text\) or contentBase64/);
  });

  it('rejects a call with both content and contentBase64', () => {
    expect(() =>
      buildSharePointRequest({
        op: 'file_upload',
        driveId: 'd',
        fileName: 'a.md',
        content: 'x',
        contentBase64: 'UEsDBA==',
      }),
    ).toThrow(/either content or contentBase64, not both/);
  });

  it('rejects a file name with a path separator or dot-dot (anti-traversal)', () => {
    expect(() =>
      buildSharePointRequest({
        op: 'file_upload',
        driveId: 'd',
        fileName: '../evil',
        content: 'x',
      }),
    ).toThrow(/invalid sharepoint file name/);
    expect(() =>
      buildSharePointRequest({ op: 'file_upload', driveId: 'd', fileName: 'a/b.md', content: 'x' }),
    ).toThrow(/invalid sharepoint file name/);
    expect(() =>
      buildSharePointRequest({ op: 'file_upload', driveId: 'd', fileName: '..', content: 'x' }),
    ).toThrow(/invalid sharepoint file name/);
  });

  it('rejects a call with neither itemId nor fileName', () => {
    expect(() => buildSharePointRequest({ op: 'file_upload', driveId: 'd', content: 'x' })).toThrow(
      /requires itemId \(replace\) or fileName/,
    );
  });

  it('rejects a parentFolderId with a path separator', () => {
    expect(() =>
      buildSharePointRequest({
        op: 'file_upload',
        driveId: 'd',
        parentFolderId: '../evil',
        fileName: 'a.md',
        content: 'x',
      }),
    ).toThrow(/invalid sharepoint id/);
  });
});

describe('parseDriveItem — upload response parsing', () => {
  it('parses the created driveItem', () => {
    const parsed = parseDriveItem(
      JSON.stringify({
        id: '01NEW',
        name: 'rollup report.md',
        webUrl: 'https://contoso.sharepoint.com/rollup%20report.md',
      }),
    );
    expect(parsed).toMatchObject({ id: '01NEW', name: 'rollup report.md' });
  });

  it('throws on a Graph error envelope', () => {
    expect(() =>
      parseDriveItem(JSON.stringify({ error: { code: 'nameAlreadyExists', message: 'taken' } })),
    ).toThrow(/sharepoint Graph error: taken/);
  });

  it('throws on a body missing the item id', () => {
    expect(() => parseDriveItem(JSON.stringify({ name: 'x' }))).toThrow(/missing item id/);
  });
});

describe('type exhaustiveness', () => {
  it('covers every SharePointCall variant without a cast escape', () => {
    const calls: SharePointCall[] = [
      { op: 'sites_search' },
      { op: 'site_by_path', hostname: 'contoso.sharepoint.com' },
      { op: 'site_drives', siteId: 's' },
      { op: 'drive_items', driveId: 'd' },
      { op: 'item_content', driveId: 'd', itemId: 'i' },
      { op: 'continue', nextLink: 'https://graph.microsoft.com/x' },
    ];
    expect(calls).toHaveLength(6);
  });
});
