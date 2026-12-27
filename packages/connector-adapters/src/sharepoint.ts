import * as oauth from './oauth.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

/**
 * SharePoint calls the egress gateway forwards (user token injected there).
 * Same Graph pagination shape as Teams/Outlook (research D9): a list response
 * carries a complete `@odata.nextLink` URL to continue, not a bare token, so
 * continuing a page is its own variant rather than a field on the original op.
 */
export type SharePointCall =
  | { op: 'sites_search'; q?: string; top?: number }
  | { op: 'site_by_path'; hostname: string; path?: string }
  | { op: 'site_drives'; siteId: string }
  | { op: 'drive_items'; driveId: string; folderId?: string; top?: number }
  | { op: 'item_content'; driveId: string; itemId: string }
  // Upload (create or replace) a file's content. `parentFolderId` + `fileName`
  // create a new file; omit `parentFolderId` and pass `itemId` to replace an
  // existing file's content in place. `fileName`/`filePath` are URL-encoded
  // segments, never raw path traversal — see the builder's encoding below.
  // `content` is plain text; `contentBase64` carries arbitrary binaries (an
  // .xlsx, a .pdf) byte-exact. The content type is inferred from the file
  // name's extension (explicit `contentType` wins).
  | {
      op: 'file_upload';
      driveId: string;
      itemId?: string;
      parentFolderId?: string;
      fileName?: string;
      content?: string;
      contentBase64?: string;
      contentType?: string;
    }
  | { op: 'folder_create'; driveId: string; parentFolderId?: string; folderName: string }
  | { op: 'continue'; nextLink: string };

// Ids are interpolated into the request path — reject path/query-structure
// characters so a malformed value can't traverse to another endpoint. Wider
// than a bare GUID charset on purpose: Graph drive-item ids are base64-ish
// composite tokens (`root`, `01BYE5...!123`) and site ids carry comma-separated
// segments (`host,guid,guid`), but none carry path or query structure.
const SHAREPOINT_ID = /^[A-Za-z0-9_.:@=!+,-]+$/;
function assertSharePointId(id: string): string {
  if (!SHAREPOINT_ID.test(id) || /^\.+$/.test(id))
    throw new Error(`invalid sharepoint id: ${JSON.stringify(id)}`);
  return id;
}

// One path segment only: a separator or dot-segment would address a different item.
function assertItemName(raw: string | undefined, kind: 'file' | 'folder'): string {
  const name = raw?.trim() ?? '';
  if (/[/\\]/.test(name) || name === '.' || name === '..') {
    throw new Error(`invalid sharepoint ${kind} name: ${JSON.stringify(raw)}`);
  }
  return name;
}

function parentSegment(parentFolderId: string | undefined): string {
  return parentFolderId ? `items/${assertSharePointId(parentFolderId)}` : 'root';
}

// Graph's list endpoints take `$top` with a literal `$` prefix — URLSearchParams
// would encode it to `%24top`, which Graph rejects. Append it literally and join
// multiple query params with `&`.
function withQuery(base: string, params: Array<string | undefined>): string {
  const qs = params.filter(Boolean).join('&');
  return qs ? `${base}?${qs}` : base;
}

// Free-text values are spliced into a `$search`/OData string literal. The value
// is single-quote-doubled for the literal, then percent-encoded so `&`/`#` in
// it can't be parsed as new query-string delimiters (injection).
function odataSearch(q: string): string {
  const escaped = q.replace(/'/g, "''");
  return `$search="${encodeURIComponent(escaped)}"`;
}

// Graph sniffs some extensions but not others; setting the real MIME type keeps
// the item's `file.mimeType` correct so SharePoint serves .xlsx as a workbook,
// not a download. Unknown/absent extensions fall back to a byte-stream type.
const MIME_BY_EXTENSION: Record<string, string> = {
  csv: 'text/csv',
  md: 'text/markdown',
  txt: 'text/plain',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};
function mimeTypeForFileName(fileName: string | undefined): string | undefined {
  if (!fileName) return undefined;
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (!ext || !(ext in MIME_BY_EXTENSION)) return undefined;
  return MIME_BY_EXTENSION[ext];
}

// Graph returns every field by default (long @odata.etag metadata, opaque id
// tokens, etc.). `$select` trims each row at the source to what list tools
// actually need — a `$select` request's @odata.nextLink carries the projection
// forward, so `continue` pagination keeps returning the same trimmed shape.
const SITE_FIELDS = '$select=id,displayName,webUrl,name';
const DRIVE_FIELDS = '$select=id,name,webUrl,driveType';
const ITEM_FIELDS = '$select=id,name,size,file,folder,parentReference,lastModifiedDateTime,webUrl';

/**
 * Build a SharePoint request for the egress gateway: site/drive/folder reads,
 * drive-item content reads, and file upload/create. The gateway injects the
 * token. Pure (no fetch, no credential).
 */
export function buildSharePointRequest(call: SharePointCall): ProviderRequest {
  switch (call.op) {
    case 'sites_search': {
      return {
        method: 'GET',
        url: withQuery(`${GRAPH_BASE}/sites`, [
          SITE_FIELDS,
          call.q ? odataSearch(call.q) : undefined,
          call.top != null ? `$top=${call.top}` : undefined,
        ]),
        headers: {},
      };
    }
    case 'site_by_path': {
      const hostname = call.hostname.trim().toLowerCase();
      const path = (call.path ?? '').trim();
      if (!/^[a-z0-9.-]+$/.test(hostname))
        throw new Error(`invalid sharepoint hostname: ${JSON.stringify(call.hostname)}`);
      if (/[?#\\]/.test(path))
        throw new Error(`invalid sharepoint site path: ${JSON.stringify(call.path)}`);
      const lookup = sharePointSiteLookupUrl(`https://${hostname}/${path.replace(/^\/+/, '')}`);
      if (!lookup)
        throw new Error(`not a sharepoint site: ${JSON.stringify(`${hostname}/${path}`)}`);
      return { method: 'GET', url: withQuery(lookup, [SITE_FIELDS]), headers: {} };
    }
    case 'site_drives':
      return {
        method: 'GET',
        url: withQuery(`${GRAPH_BASE}/sites/${assertSharePointId(call.siteId)}/drives`, [
          DRIVE_FIELDS,
        ]),
        headers: {},
      };
    case 'drive_items': {
      const base = call.folderId
        ? `${GRAPH_BASE}/drives/${assertSharePointId(call.driveId)}/items/${assertSharePointId(call.folderId)}/children`
        : `${GRAPH_BASE}/drives/${assertSharePointId(call.driveId)}/root/children`;
      return {
        method: 'GET',
        url: withQuery(base, [ITEM_FIELDS, call.top != null ? `$top=${call.top}` : undefined]),
        headers: {},
      };
    }
    case 'item_content':
      return {
        method: 'GET',
        url: `${GRAPH_BASE}/drives/${assertSharePointId(call.driveId)}/items/${assertSharePointId(call.itemId)}/content`,
        headers: {},
      };
    case 'file_upload': {
      // Replace-in-place: PUT content on an existing item. Create-new: PUT
      // into a parent folder by URL-encoded file name (`:/{name}:/content`).
      // encodeURIComponent blocks `..`/`/` traversal — a `%2F` in the encoded
      // value stays one path segment, and Graph treats it as the literal name.
      if (call.content == null && call.contentBase64 == null) {
        throw new Error('file_upload requires content (text) or contentBase64 (binary)');
      }
      if (call.content != null && call.contentBase64 != null) {
        throw new Error('file_upload accepts either content or contentBase64, not both');
      }
      // Text replacements historically went out as text/plain — keep that
      // default when there's no file name to infer from; binaries get
      // octet-stream unless an explicit contentType or extension says better.
      const contentType =
        call.contentType ??
        mimeTypeForFileName(call.fileName) ??
        (call.contentBase64 != null ? 'application/octet-stream' : 'text/plain');
      const bodyFields =
        call.contentBase64 != null ? { bodyBase64: call.contentBase64 } : { body: call.content };
      if (call.itemId) {
        return {
          method: 'PUT',
          url: `${GRAPH_BASE}/drives/${assertSharePointId(call.driveId)}/items/${assertSharePointId(call.itemId)}/content`,
          headers: { 'content-type': contentType },
          ...bodyFields,
        };
      }
      const parent = parentSegment(call.parentFolderId);
      if (!call.fileName?.trim())
        throw new Error('file_upload requires itemId (replace) or fileName (create)');
      const fileName = assertItemName(call.fileName, 'file');
      return {
        method: 'PUT',
        url: `${GRAPH_BASE}/drives/${assertSharePointId(call.driveId)}/${parent}:/${encodeURIComponent(fileName)}:/content`,
        headers: { 'content-type': contentType },
        ...bodyFields,
      };
    }
    case 'folder_create': {
      const folderName = assertItemName(call.folderName, 'folder');
      if (!folderName) throw new Error('folder_create requires folderName');
      return {
        method: 'POST',
        url: `${GRAPH_BASE}/drives/${assertSharePointId(call.driveId)}/${parentSegment(call.parentFolderId)}/children`,
        headers: { 'content-type': 'application/json' },
        // Pinned to `fail` so a rerun gets a 409, never a renamed duplicate ("Logs 1").
        body: JSON.stringify({
          name: folderName,
          folder: {},
          '@microsoft.graph.conflictBehavior': 'fail',
        }),
      };
    }
    case 'continue':
      // Pass Graph's complete next-page URL through verbatim (D9) — never
      // reconstruct it from a bare token.
      return { method: 'GET', url: call.nextLink, headers: {} };
  }
}

type GraphDriveItem = {
  id: string;
  name?: string;
  size?: number;
  webUrl?: string;
  file?: { mimeType?: string } | null;
  folder?: { childCount?: number } | null;
  lastModifiedDateTime?: string;
  parentReference?: { path?: string };
};

type ParsedItems = {
  items: {
    id: string;
    name: string;
    isFolder: boolean;
    size: number | null;
    mimeType: string | null;
    lastModified: string | null;
    webUrl: string | null;
  }[];
  nextLink: string | null;
};

// A Graph error is valid JSON with an `error` envelope — surface it instead of
// returning an empty list, so a failed call (expired token, missing scope,
// throttling) reads as a failure rather than "no results". Non-JSON still
// returns empty (the malformed-body case carries no signal worth propagating).
type GraphEnvelope = {
  value?: unknown;
  '@odata.nextLink'?: string;
  error?: { message?: string; code?: string };
};
function assertNoGraphError(b: GraphEnvelope): void {
  if (b.error)
    throw new Error(`sharepoint Graph error: ${b.error.message ?? b.error.code ?? 'unknown'}`);
}

/** Parse a Graph `driveItem` list response. */
export function parseDriveItems(responseBody: string): ParsedItems {
  let b: GraphEnvelope;
  try {
    b = JSON.parse(responseBody) as GraphEnvelope;
  } catch {
    return { items: [], nextLink: null };
  }
  assertNoGraphError(b);
  const items = ((b.value ?? []) as GraphDriveItem[]).map((i) => ({
    id: i.id,
    name: i.name ?? '',
    isFolder: Boolean(i.folder),
    size: i.size ?? null,
    mimeType: i.file?.mimeType ?? null,
    lastModified: i.lastModifiedDateTime ?? null,
    webUrl: i.webUrl ?? null,
  }));
  const nextLink =
    b['@odata.nextLink'] && b['@odata.nextLink'].length > 0 ? b['@odata.nextLink'] : null;
  return { items, nextLink };
}

type GraphSite = { id: string; name?: string; displayName?: string; webUrl?: string };

export type SharePointSite = {
  id: string;
  name: string;
  displayName: string;
  webUrl: string | null;
};

type ParsedSites = {
  sites: SharePointSite[];
};

/** Parse a Graph `site` list response. */
export function parseSites(responseBody: string): ParsedSites {
  let b: GraphEnvelope;
  try {
    b = JSON.parse(responseBody) as GraphEnvelope;
  } catch {
    return { sites: [] };
  }
  assertNoGraphError(b);
  const sites = ((b.value ?? []) as GraphSite[]).map((s) => ({
    id: s.id,
    name: s.name ?? '',
    displayName: s.displayName ?? '',
    webUrl: s.webUrl ?? null,
  }));
  return { sites };
}

const SITE_ID = /^[A-Za-z0-9_.:@=!+,-]+$/;

// URL pathnames arrive percent-encoded; decode first so re-encoding doesn't double it.
function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Accept a SharePoint site URL or Graph site id; return the Graph lookup URL. */
export function sharePointSiteLookupUrl(entry: string): string | null {
  const value = entry.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (!/\.sharepoint\.[a-z.]+$/i.test(host)) return null;
    const path = url.pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => encodeURIComponent(safeDecode(segment)))
      .join('/');
    return path ? `${GRAPH_BASE}/sites/${host}:/${path}` : `${GRAPH_BASE}/sites/${host}`;
  }
  if (!SITE_ID.test(value) || /^\.+$/.test(value)) return null;
  return `${GRAPH_BASE}/sites/${encodeURIComponent(value)}`;
}

/** Parse a single Graph `site` resource (the lookup-by-url/id response). */
export function parseSharePointSite(responseBody: string): SharePointSite | null {
  let body: {
    id?: unknown;
    name?: unknown;
    displayName?: unknown;
    webUrl?: unknown;
    error?: unknown;
  };
  try {
    body = JSON.parse(responseBody) as typeof body;
  } catch {
    return null;
  }
  if (body.error || typeof body.id !== 'string' || !body.id) return null;
  return {
    id: body.id,
    name: typeof body.name === 'string' ? body.name : '',
    displayName: typeof body.displayName === 'string' ? body.displayName : '',
    webUrl: typeof body.webUrl === 'string' ? body.webUrl : null,
  };
}

type GraphDrive = { id: string; name?: string; webUrl?: string; driveType?: string };

type ParsedDrives = {
  drives: { id: string; name: string; driveType: string | null; webUrl: string | null }[];
};

/** Parse a Graph `drive` list response. */
export function parseDrives(responseBody: string): ParsedDrives {
  let b: GraphEnvelope;
  try {
    b = JSON.parse(responseBody) as GraphEnvelope;
  } catch {
    return { drives: [] };
  }
  assertNoGraphError(b);
  const drives = ((b.value ?? []) as GraphDrive[]).map((d) => ({
    id: d.id,
    name: d.name ?? '',
    driveType: d.driveType ?? null,
    webUrl: d.webUrl ?? null,
  }));
  return { drives };
}

/** Parse a Graph `driveItem` create/replace (upload) response. */
export function parseDriveItem(responseBody: string): {
  id: string;
  name: string;
  webUrl: string | null;
} {
  let b: GraphDriveItem & GraphEnvelope;
  try {
    b = JSON.parse(responseBody) as GraphDriveItem & GraphEnvelope;
  } catch {
    throw new Error('sharepoint upload returned a malformed body');
  }
  assertNoGraphError(b);
  if (!b.id) throw new Error('sharepoint upload response missing item id');
  return { id: b.id, name: b.name ?? '', webUrl: b.webUrl ?? null };
}

const adapter: ConnectorAdapter = {
  key: 'sharepoint',
  oauth,
  async ingestEvent() {
    throw new Error('sharepoint.ingestEvent not implemented');
  },
  async send() {
    throw new Error('sharepoint.send is not implemented; use buildSharePointRequest() for sends');
  },
};

export default adapter;
