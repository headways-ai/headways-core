'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Root, Item, Folder, Separator as SeparatorNode } from 'fumadocs-core/page-tree';

type TreeNode = Item | Folder | SeparatorNode;

// Flatten the page tree into reading order: a folder's index page comes
// before its children, matching the sidebar's visual order. Deduplicates by
// URL so a page listed twice (e.g. a folder index that also appears in meta
// ordering) can never become its own prev/next neighbour.
function flattenPages(nodes: TreeNode[]): Item[] {
  const pages: Item[] = [];
  const seen = new Set<string>();
  const push = (page: Item) => {
    if (seen.has(page.url)) return;
    seen.add(page.url);
    pages.push(page);
  };
  const walk = (children: TreeNode[]) => {
    for (const node of children) {
      if (node.type === 'page') {
        push(node);
      } else if (node.type === 'folder') {
        if (node.index) push(node.index);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return pages;
}

function ArrowIcon({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      className="text-foreground-muted group-hover:text-foreground shrink-0 transition-colors"
      aria-hidden
    >
      <path
        d={direction === 'left' ? 'M10 4L6 8l4 4' : 'M6 4l4 4-4 4'}
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Prev/next pagination footer. Walks the fumadocs page tree in sidebar
 * order and links to the neighbouring pages of the current route.
 */
export function DocsPrevNext({ tree }: { tree: Root }) {
  const pathname = usePathname();
  const pages = flattenPages(tree.children);
  const index = pages.findIndex((page) => page.url === pathname);

  // Orphan pages (not in the tree / meta ordering) have no defined position,
  // so we hide pagination entirely rather than guessing at neighbours. Same
  // skip-or-hide decision as the breadcrumb trail.
  if (index === -1) return null;

  const prev = index > 0 ? pages[index - 1] : null;
  const next = index < pages.length - 1 ? pages[index + 1] : null;

  if (!prev && !next) return null;

  return (
    <nav
      aria-label="Pagination"
      className="border-border mt-12 grid grid-cols-2 gap-4 border-t pt-6"
      style={{ fontFamily: 'var(--font-heading)' }}
    >
      {prev ? (
        <Link
          href={prev.url}
          className="group border-border hover:border-border-strong hover:bg-surface-100 flex flex-col gap-1 rounded-lg border p-4 no-underline transition-colors"
        >
          <span className="text-foreground-lighter text-2xs flex items-center gap-1 tracking-[0.08em] uppercase">
            <ArrowIcon direction="left" />
            Previous
          </span>
          <span className="text-foreground truncate text-sm font-semibold">{prev.name}</span>
        </Link>
      ) : (
        <span aria-hidden />
      )}
      {next ? (
        <Link
          href={next.url}
          className="group border-border hover:border-border-strong hover:bg-surface-100 flex flex-col items-end gap-1 rounded-lg border p-4 no-underline transition-colors"
        >
          <span className="text-foreground-lighter text-2xs flex items-center gap-1 tracking-[0.08em] uppercase">
            Next
            <ArrowIcon direction="right" />
          </span>
          <span className="text-foreground truncate text-sm font-semibold">{next.name}</span>
        </Link>
      ) : (
        <span aria-hidden />
      )}
    </nav>
  );
}
