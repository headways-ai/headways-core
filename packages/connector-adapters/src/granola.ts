import type { ProviderRequest } from './types.js';

/**
 * Granola REST request builders (`https://public-api.granola.ai/v1`) for the
 * org data-sync pipeline (002/D2). Bearer `grn_` workspace API key — the worker
 * holds it in memory only (the gateway is not in this path per Constitution IX
 * v6.0.0). Pure builders, no fetch, no credential — the same shape as gmail.ts.
 *
 * Watermark: `GET /v1/notes?updated_after=<ISO>&cursor=<c>&page_size<=30` →
 * `{ notes, hasMore, cursor }`; every note carries `created_at`/`updated_at`.
 * Reads are `notes_list`/`notes_get`; large transcripts fall back to
 * `/notes/:id/transcript` when a full note GET overflows (HTTP 413).
 */

const GRANOLA_BASE = 'https://public-api.granola.ai/v1';
const NOTES_PATH = `${GRANOLA_BASE}/notes`;

/** Granola's hard page cap (docs) — list requests above it are rejected. */
export const GRANOLA_MAX_PAGE_SIZE = 30;

const NOTE_ID = /^[A-Za-z0-9_-]+$/;
function assertNoteId(id: string): string {
  if (!NOTE_ID.test(id)) throw new Error(`invalid granola note id: ${JSON.stringify(id)}`);
  return id;
}

export type GranolaCall =
  | {
      op: 'notes_list';
      /** ISO timestamp — return notes with `updated_at` at/after this. */
      updatedAfter?: string;
      cursor?: string;
      pageSize?: number;
    }
  | { op: 'notes_get'; id: string; includeTranscript?: boolean }
  | { op: 'note_transcript_get'; id: string };

/** Build a Granola REST request. `bearer` is the workspace API key (`grn_…`). */
export function buildGranolaRequest(call: GranolaCall, bearer: string): ProviderRequest {
  const headers: Record<string, string> = {
    authorization: `Bearer ${bearer}`,
    accept: 'application/json',
  };
  switch (call.op) {
    case 'notes_list': {
      const u = new URL(NOTES_PATH);
      if (call.updatedAfter) u.searchParams.set('updated_after', call.updatedAfter);
      if (call.cursor) u.searchParams.set('cursor', call.cursor);
      // Server caps at GRANOLA_MAX_PAGE_SIZE; never send more.
      u.searchParams.set('page_size', String(Math.min(call.pageSize ?? GRANOLA_MAX_PAGE_SIZE, GRANOLA_MAX_PAGE_SIZE)));
      return { method: 'GET', url: u.toString(), headers };
    }
    case 'notes_get': {
      const u = new URL(`${NOTES_PATH}/${assertNoteId(call.id)}`);
      if (call.includeTranscript) u.searchParams.set('include', 'transcript');
      return { method: 'GET', url: u.toString(), headers };
    }
    case 'note_transcript_get': {
      const u = new URL(`${NOTES_PATH}/${assertNoteId(call.id)}/transcript`);
      return { method: 'GET', url: u.toString(), headers };
    }
  }
}

export type GranolaNote = {
  id?: string;
  title?: string;
  content?: string;
  transcript?: string;
  url?: string;
  created_at?: string;
  updated_at?: string;
};

export type GranolaNotesPage = {
  notes: GranolaNote[];
  hasMore: boolean;
  cursor: string | null;
};

/** Parse a `GET /v1/notes` response body, tolerating junk. */
export function parseGranolaNotesPage(body: string): GranolaNotesPage {
  try {
    const b = JSON.parse(body) as Partial<GranolaNotesPage>;
    return {
      notes: Array.isArray(b.notes) ? b.notes : [],
      hasMore: b.hasMore === true,
      cursor: typeof b.cursor === 'string' && b.cursor.length > 0 ? b.cursor : null,
    };
  } catch {
    return { notes: [], hasMore: false, cursor: null };
  }
}

export type GranolaNoteDetail = GranolaNote & { transcript?: string | null };

/** Parse a `GET /v1/notes/:id` (or `/transcript`) response body. */
export function parseGranolaNote(body: string): GranolaNoteDetail | null {
  try {
    return JSON.parse(body) as GranolaNoteDetail;
  } catch {
    return null;
  }
}