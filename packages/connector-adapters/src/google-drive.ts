import * as oauth from './oauth.js';
import type { ConnectorAdapter, ProviderRequest } from './types.js';

const DRIVE_BASE = 'https://www.googleapis.com/drive/v3';

export type GoogleDriveCall =
  | { op: 'files_list'; q?: string; pageSize?: number; pageToken?: string; orderBy?: string }
  | { op: 'file_get'; fileId: string };

const FILE_ID = /^[A-Za-z0-9_-]+$/;
function assertFileId(id: string): string {
  if (!FILE_ID.test(id)) throw new Error(`invalid drive file id: ${JSON.stringify(id)}`);
  return id;
}

const FILE_FIELDS = 'id,name,mimeType,modifiedTime,owners(displayName,emailAddress),webViewLink';

export function buildGoogleDriveRequest(call: GoogleDriveCall): ProviderRequest {
  switch (call.op) {
    case 'files_list': {
      const u = new URL(`${DRIVE_BASE}/files`);
      if (call.q) u.searchParams.set('q', call.q);
      u.searchParams.set('pageSize', String(call.pageSize ?? 25));
      u.searchParams.set('orderBy', call.orderBy ?? 'modifiedTime desc');
      u.searchParams.set('fields', `nextPageToken,files(${FILE_FIELDS})`);
      if (call.pageToken) u.searchParams.set('pageToken', call.pageToken);
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'file_get': {
      const u = new URL(`${DRIVE_BASE}/files/${assertFileId(call.fileId)}`);
      u.searchParams.set('fields', FILE_FIELDS);
      return { method: 'GET', url: u.toString(), headers: {} };
    }
  }
}

const adapter: ConnectorAdapter = {
  key: 'google-drive',
  oauth,
  async ingestEvent() {
    throw new Error('google-drive.ingestEvent not implemented');
  },
  async send() {
    throw new Error('google-drive is read-only via the egress gateway; use buildGoogleDriveRequest()');
  },
};

export default adapter;
