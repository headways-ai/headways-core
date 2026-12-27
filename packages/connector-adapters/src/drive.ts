import type { ProviderRequest } from './types.js';

/**
 * Google Drive **read** request builders for the connector sync engine. Pure —
 * no fetch, no credential (the egress gateway injects the user token and forbids
 * any non-GET). Separate from `google-drive.ts` (the CRM adapter) because the
 * sync fetcher needs a `file_export` op (Docs/Sheets → text/plain) that the CRM
 * read path doesn't.
 */
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3';

/** Fields we page back for each file — enough for provenance + list→export. */
const FILE_FIELDS = 'id,name,mimeType,modifiedTime,webViewLink';

export type DriveCall =
  | { op: 'files_list'; pageSize?: number; pageToken?: string; q?: string }
  | { op: 'file_export'; id: string; mimeType: string };

/** A single Drive file as returned by files.list (the fields we request). */
export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink: string;
};

// File ids are URL-safe tokens interpolated into the request path; reject a path
// separator (or other non-id char) to prevent traversal to another endpoint.
const FILE_ID = /^[A-Za-z0-9_-]+$/;
function assertFileId(id: string): string {
  if (!FILE_ID.test(id)) throw new Error(`invalid drive file id: ${JSON.stringify(id)}`);
  return id;
}

export function buildDriveRequest(call: DriveCall): ProviderRequest {
  switch (call.op) {
    case 'files_list': {
      const u = new URL(`${DRIVE_BASE}/files`);
      if (call.q) u.searchParams.set('q', call.q);
      // Drive caps pageSize at 1000; a larger value 400s the whole request.
      if (call.pageSize != null)
        u.searchParams.set('pageSize', String(Math.min(call.pageSize, 1000)));
      if (call.pageToken) u.searchParams.set('pageToken', call.pageToken);
      u.searchParams.set('orderBy', 'modifiedTime desc');
      u.searchParams.set('fields', `nextPageToken,files(${FILE_FIELDS})`);
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'file_export': {
      // Google-native types (Docs/Sheets/Slides) have no downloadable bytes; the
      // export endpoint renders them to a requested MIME. We always export to
      // text/plain — the sync engine stores plain text as provenance content. The
      // source `mimeType` is accepted for symmetry/logging but the target is fixed.
      void call.mimeType;
      const u = new URL(`${DRIVE_BASE}/files/${assertFileId(call.id)}/export`);
      u.searchParams.set('mimeType', 'text/plain');
      return { method: 'GET', url: u.toString(), headers: {} };
    }
  }
}

/** Parse a files.list response body into the typed file list (tolerant of junk). */
export function parseDriveFiles(body: string): DriveFile[] {
  try {
    const b = JSON.parse(body) as { files?: Array<Partial<DriveFile>> };
    return (b.files ?? [])
      .filter((f): f is DriveFile => typeof f.id === 'string' && typeof f.name === 'string')
      .map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType ?? '',
        modifiedTime: f.modifiedTime ?? '',
        webViewLink: f.webViewLink ?? '',
      }));
  } catch {
    return [];
  }
}

/** Extract the `nextPageToken` from a files.list response, or null when exhausted. */
export function parseDriveNextPageToken(body: string): string | null {
  try {
    const b = JSON.parse(body) as { nextPageToken?: string };
    return b.nextPageToken ?? null;
  } catch {
    return null;
  }
}
