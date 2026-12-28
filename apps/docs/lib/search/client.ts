import { Document } from 'flexsearch';
import type { SearchRecord } from './types';

export type SearchGroup = { section: string; items: SearchRecord[] };

export type SearchClient = {
  search: (query: string) => SearchGroup[];
};

/** Field priority: title matches outrank heading matches outrank body matches. */
const FIELDS = ['page', 'heading', 'content'] as const;
const RESULT_LIMIT = 12;

function groupBySection(records: SearchRecord[]): SearchGroup[] {
  const groups: SearchGroup[] = [];
  const byName = new Map<string, SearchGroup>();
  for (const record of records) {
    let group = byName.get(record.section);
    if (!group) {
      group = { section: record.section, items: [] };
      byName.set(record.section, group);
      groups.push(group);
    }
    group.items.push(record);
  }
  return groups;
}

async function create(): Promise<SearchClient> {
  const res = await fetch('/api/search-index');
  if (!res.ok) throw new Error(`Search index request failed (${res.status})`);
  const records = (await res.json()) as SearchRecord[];

  const byId = new Map<number, SearchRecord>();
  const index = new Document({
    tokenize: 'forward',
    document: { id: 'id', index: [...FIELDS] },
  });
  for (const record of records) {
    byId.set(record.id, record);
    index.add(record);
  }

  return {
    search(query: string): SearchGroup[] {
      const trimmed = query.trim();
      if (!trimmed) return [];

      const hits = index.search(trimmed, { limit: 24 });
      const seen = new Set<number>();
      const ordered: SearchRecord[] = [];

      for (const field of FIELDS) {
        const ids = hits.find((hit) => hit.field === field)?.result ?? [];
        for (const id of ids) {
          const record = byId.get(id as number);
          if (!record || seen.has(record.id)) continue;
          seen.add(record.id);
          ordered.push(record);
          if (ordered.length >= RESULT_LIMIT) return groupBySection(ordered);
        }
      }
      return groupBySection(ordered);
    },
  };
}

let clientPromise: Promise<SearchClient> | null = null;

/**
 * Lazily fetch the index payload and build the in-memory FlexSearch index.
 * Memoized; a failed load clears the cache so the next open retries.
 */
export function loadSearchClient(): Promise<SearchClient> {
  clientPromise ??= create().catch((error: unknown) => {
    clientPromise = null;
    throw error;
  });
  return clientPromise;
}
