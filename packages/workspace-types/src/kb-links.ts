/**
 * Pure knowledge-base link resolution and page classification.
 *
 * Extracted from the web app so the API, worker, and web resolve a stored
 * destination exactly the same way. No I/O: callers pass the current
 * view-filtered tree, and hidden nodes look exactly like missing ones.
 */

export interface KbTreeFolder {
  id: string;
  name: string;
  parentFolderId: string | null;
  description?: string | null;
  depth?: number;
  canEdit: boolean;
  updatedAt: string;
}

export interface KbTreePage {
  id: string;
  name: string;
  folderId: string;
  version: number;
  restoredFromVersion?: number | null;
  lastAuthorKind: 'human' | 'agent';
  canEdit: boolean;
  updatedAt: string;
}

export interface KbTree {
  folders: KbTreeFolder[];
  pages: KbTreePage[];
  maxFolderDepth?: number;
}

/** A resolved KB link target: the page plus (when known) the KB it lives in. */
export interface RelativeLinkTarget {
  id: string;
  kbId?: string | null;
  name: string;
}

/**
 * A resolved cross-KB link target: the page plus the KB it lives in. `kbId`
 * is the target KB's id — a cross-KB link navigates to a different `?kb=`
 * than the page containing the link, so it must be carried, not defaulted.
 */
export type KbLinkTarget = RelativeLinkTarget & { kbId: string };

/** Slug → target KB id + view-filtered tree: everything a link resolver needs. */
export type KbTreeBySlug = Record<string, { kbId: string; tree: KbTree }>;

/**
 * `kb:<slug>/<path>` — a cross-KB link. `<slug>` names the target KB (slugs
 * are lowercase; the match is case-insensitive and normalized), `<path>` is a
 * KB-rooted page path. Everything after `?` or `#` is dropped.
 */
const KB_HREF_RE = /^kb:([^/?#]+)(?:\/([^?#]*))?(?:[?#].*)?$/i;

export function parseKbHref(href: string): { slug: string; path: string } | null {
  const m = KB_HREF_RE.exec(href);
  const slug = m?.[1]?.toLowerCase();
  if (!m || !slug) return null;
  return { slug, path: m[2] ?? '' };
}

/**
 * True when a destination is one the graph can resolve inside a single KB:
 * a same-KB relative path or a `kb:` link. External URLs, root-absolute paths,
 * fragments, and other schemes never become graph edges.
 */
export function isKbRelativeDestination(href: string): boolean {
  const value = href.trim();
  if (!value) return false;
  if (value.startsWith('#')) return false;
  if (value.startsWith('/') || value.startsWith('\\')) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !parseKbHref(value)) return false;
  return true;
}

/**
 * Slugs of all `kb:` links in a markdown body — the set of KBs whose trees a
 * resolver needs. Must accept every destination form remark renders (inline
 * bare/angle-bracket, titled, and reference-style definitions), else the
 * prefetch set diverges from what the renderer can resolve.
 */
export function extractKbLinkSlugs(source: string): string[] {
  const out: string[] = [];
  // Inline `[text](<dest> "title")` — bare or angle-wrapped destination.
  for (const m of source.matchAll(/\[[^\]]*\]\(\s*<?(kb:[^)\s>]+)/gi)) {
    const slug = parseKbHref(m[1] ?? '')?.slug;
    if (slug) out.push(slug);
  }
  // Reference definitions: `[ref]: kb:slug/path` (usages resolve to these).
  for (const m of source.matchAll(/^[ \t]{0,3}\[[^\]]+\]:\s*<?(kb:[^)\s>]+)/gim)) {
    const slug = parseKbHref(m[1] ?? '')?.slug;
    if (slug) out.push(slug);
  }
  return [...new Set(out)];
}

interface KbTreeIndex {
  folderById: Map<string, KbTreeFolder>;
  childrenOf: Map<string, KbTreeFolder[]>;
  /** Folders whose parent isn't in the (view-filtered) list — the tree's top level. */
  topLevel: KbTreeFolder[];
  pagesIn: Map<string, KbTreePage[]>;
  /** Pages whose folder isn't in the list — root-level (the endpoint omits the KB's own root node). */
  rootPages: KbTreePage[];
}

// Memoized per tree: resolution runs per link per render, and rebuilding the
// indexes each time made link rendering the dominant cost on large trees.
const treeIndexCache = new WeakMap<KbTree, KbTreeIndex>();

function kbTreeIndex(tree: KbTree): KbTreeIndex {
  const cached = treeIndexCache.get(tree);
  if (cached) return cached;
  const folderIds = new Set(tree.folders.map((f) => f.id));
  const index: KbTreeIndex = {
    folderById: new Map(),
    childrenOf: new Map(),
    topLevel: [],
    pagesIn: new Map(),
    rootPages: [],
  };
  for (const f of tree.folders) {
    index.folderById.set(f.id, f);
    // topLevel mirrors buildKbTree's root definition (parent not in the
    // view-filtered list); childrenOf is keyed for every folder so relative
    // links from a page whose folder isn't listed (the omitted KB root, or a
    // gated folder around an individually-viewable page) still find siblings.
    if (!f.parentFolderId || !folderIds.has(f.parentFolderId)) index.topLevel.push(f);
    const bucket = index.childrenOf.get(f.parentFolderId ?? '');
    if (bucket) bucket.push(f);
    else index.childrenOf.set(f.parentFolderId ?? '', [f]);
  }
  for (const p of tree.pages) {
    if (p.folderId) {
      const bucket = index.pagesIn.get(p.folderId);
      if (bucket) bucket.push(p);
      else index.pagesIn.set(p.folderId, [p]);
    }
    // Virtual-root pages: folder not in the list (omitted KB root, or gated).
    if (!p.folderId || !folderIds.has(p.folderId)) index.rootPages.push(p);
  }
  treeIndexCache.set(tree, index);
  return index;
}

/**
 * Walk a `/`-separated path to a page. `atRoot` starts from the tree's virtual
 * root (a KB-rooted path); otherwise resolution starts at `fromFolderId` (a
 * same-KB relative path). `..` clamps at the KB root. The final segment matches
 * a page name with or without `.md`. Returns null when any segment misses —
 * the tree is already view-filtered by the API, so a page the viewer can't see
 * looks exactly like a missing one; neither may leak the other's existence.
 */
function walkKbPath(
  tree: KbTree,
  fromFolderId: string | null,
  atRoot: boolean,
  href: string,
): KbTreePage | null {
  const idx = kbTreeIndex(tree);
  const segments = (href.split(/[?#]/)[0] ?? '').split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0) return null;

  let folderId = fromFolderId;
  let atVirtualRoot = atRoot;
  for (const seg of segments.slice(0, -1)) {
    if (seg === '..') {
      if (atVirtualRoot) continue;
      const parent = folderId ? (idx.folderById.get(folderId)?.parentFolderId ?? null) : null;
      atVirtualRoot = !parent || !idx.folderById.has(parent);
      folderId = atVirtualRoot ? null : parent;
      continue;
    }
    const siblings = atVirtualRoot ? idx.topLevel : (idx.childrenOf.get(folderId ?? '') ?? []);
    const child = siblings.find((f) => f.name === seg);
    if (!child) return null;
    folderId = child.id;
    atVirtualRoot = false;
  }
  const filename = segments[segments.length - 1] ?? '';
  const bare = filename.replace(/\.md$/i, '');
  const candidates = atVirtualRoot ? idx.rootPages : (idx.pagesIn.get(folderId ?? '') ?? []);
  return candidates.find((p) => p.name === filename || p.name === `${bare}.md`) ?? null;
}

/**
 * Resolve a cross-KB link's KB-rooted path against a target KB's tree. Returns
 * null when any segment doesn't exist (or the tree hides it — see walkKbPath).
 */
export function resolveKbRootedPath(tree: KbTree, path: string): KbTreePage | null {
  return walkKbPath(tree, null, true, path);
}

/**
 * Resolve a `kb:<slug>/<path>` link against `treeBySlug` (slug → target KB id
 * + view-filtered tree). Null when the slug has no tree (KB not fetched / not
 * viewable) or the path misses — indistinguishable, so gated targets never leak.
 */
export function resolveKbCrossLink(treeBySlug: KbTreeBySlug, href: string): KbLinkTarget | null {
  const parsed = parseKbHref(href);
  if (!parsed) return null;
  const entry = treeBySlug[parsed.slug];
  if (!entry) return null;
  const page = resolveKbRootedPath(entry.tree, parsed.path);
  return page ? { id: page.id, kbId: entry.kbId, name: page.name } : null;
}

/**
 * Resolve a relative wiki-style link (e.g. `./spec.md`, `../other/plan.md`)
 * against a page's folder, walking `..` segments up the folder tree and
 * matching the remaining path against sibling folder/page names (with or
 * without `.md`). Returns null if any segment can't be found (link is scoped
 * to this KB only — ingested markdown never links across KBs by relative
 * path).
 */
export function resolveRelativeKbLink(
  tree: KbTree,
  fromFolderId: string | null,
  href: string,
): KbTreePage | null {
  return walkKbPath(tree, fromFolderId, false, href);
}

/**
 * Full link-resolution precedence shared by every surface that renders KB
 * markdown: a `kb:` cross-KB link wins, then a same-KB `./`-relative link
 * resolved against the current page's folder, then null (renders unresolved).
 * `current` is the KB page the link lives in — null (a plain workstream file)
 * only resolves `kb:` links, which are self-describing anywhere. Stamps the
 * target's `kbId` so callers can navigate without their own slug lookup.
 */
export function resolveKbLink(
  treeBySlug: KbTreeBySlug,
  href: string,
  current: { kbId: string; slug: string; folderId: string | null } | null,
): RelativeLinkTarget | null {
  const cross = resolveKbCrossLink(treeBySlug, href);
  if (cross) return cross;
  if (!current || parseKbHref(href)) return null;
  const entry = treeBySlug[current.slug];
  if (!entry) return null;
  const page = resolveRelativeKbLink(entry.tree, current.folderId, href);
  return page ? { id: page.id, kbId: entry.kbId, name: page.name } : null;
}

/**
 * Pick a renderer kind for a KB page by MIME + filename extension. The html
 * extension test runs before the markdown mime test on purpose: pages created
 * before mimeType derivation existed carry a hardcoded `text/markdown`, so a
 * legacy `*.html` page must classify by its name to self-heal.
 */
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function classifyPage(
  mime: string,
  name: string,
): 'markdown' | 'html' | 'csv' | 'pdf' | 'docx' | 'image' | 'text' | 'unknown' {
  if (mime === 'text/html' || /\.html?$/i.test(name)) return 'html';
  if (mime === 'text/markdown' || /\.(md|markdown)$/i.test(name)) return 'markdown';
  if (mime === 'text/csv' || mime === 'application/csv' || /\.csv$/i.test(name)) return 'csv';
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (mime === DOCX_MIME || /\.docx$/i.test(name)) return 'docx';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('text/')) return 'text';
  return 'unknown';
}

/** Markdown pages are the only eligible graph sources. */
export function isEligibleKbMarkdown(mime: string, name: string): boolean {
  return classifyPage(mime, name) === 'markdown';
}

/**
 * The KB-rooted path of a page from its visible folder chain, joined by `/`.
 * Hidden ancestors are absent from the tree, so the result starts at the
 * virtual root — the same root the resolver walks.
 */
export function kbPagePath(tree: KbTree, page: KbTreePage): string {
  const byId: Map<string, KbTreeFolder> = new Map(tree.folders.map((f) => [f.id, f] as const));
  const names: string[] = [];
  let folderId: string | null = page.folderId;
  const seen = new Set<string>();
  while (folderId && byId.has(folderId) && !seen.has(folderId)) {
    seen.add(folderId);
    const folder: KbTreeFolder = byId.get(folderId)!;
    names.unshift(folder.name);
    folderId = folder.parentFolderId;
  }
  return [...names, page.name].join('/');
}
