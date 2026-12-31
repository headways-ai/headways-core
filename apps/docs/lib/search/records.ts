import { docsSource, designSource } from '@/lib/source';
import type { StructuredData } from 'fumadocs-core/mdx-plugins';
import type { SearchRecord } from './types';

/** Cap per-record body text so the full index payload stays small (<300KB). */
const SNIPPET_LIMIT = 200;

const DOCS_SECTIONS: Record<string, string> = {
  'getting-started': 'Getting Started',
  'api-reference': 'API Reference',
};

type IndexablePage = {
  url: string;
  slugs: string[];
  data: {
    title?: string;
    description?: string;
    structuredData?: StructuredData;
  };
};

function humanize(segment: string): string {
  return segment
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function trim(text: string): string {
  // Strip markdown emphasis/code markers left in the structured text, then
  // collapse whitespace.
  const collapsed = text
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (collapsed.length <= SNIPPET_LIMIT) return collapsed;
  return `${collapsed.slice(0, SNIPPET_LIMIT - 1).trimEnd()}…`;
}

function docsSection(slugs: string[]): string {
  const top = slugs[0];
  if (!top) return 'Platform';
  return DOCS_SECTIONS[top] ?? humanize(top);
}

function recordsForPage(
  page: IndexablePage,
  section: string,
  nextId: () => number,
): SearchRecord[] {
  const title = page.data.title ?? humanize(page.slugs[page.slugs.length - 1] ?? 'Overview');
  const structured = page.data.structuredData;
  const records: SearchRecord[] = [];

  // Page-level record: description plus any text before the first heading.
  const intro = [
    page.data.description ?? '',
    ...(structured?.contents.filter((c) => !c.heading).map((c) => c.content) ?? []),
  ]
    .join(' ')
    .trim();
  records.push({ id: nextId(), url: page.url, page: title, content: trim(intro), section });

  // One record per heading, carrying the text beneath it.
  for (const heading of structured?.headings ?? []) {
    const body =
      structured?.contents
        .filter((c) => c.heading === heading.id)
        .map((c) => c.content)
        .join(' ') ?? '';
    records.push({
      id: nextId(),
      url: `${page.url}#${heading.id}`,
      page: title,
      heading: heading.content,
      content: trim(body),
      section,
    });
  }

  return records;
}

const cache = new Map<string, SearchRecord[]>();

/** Build the flat search index over the public MDX corpus. */
export function buildSearchRecords(): SearchRecord[] {
  const cached = cache.get('all');
  if (cached) return cached;

  let id = 0;
  const nextId = () => id++;
  const records: SearchRecord[] = [];

  for (const page of docsSource.getPages() as IndexablePage[]) {
    records.push(...recordsForPage(page, docsSection(page.slugs), nextId));
  }
  for (const page of designSource.getPages() as IndexablePage[]) {
    records.push(...recordsForPage(page, 'Design System', nextId));
  }

  cache.set('all', records);
  return records;
}
