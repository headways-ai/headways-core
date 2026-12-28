'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Breadcrumbs, type BreadcrumbItem } from '@repo/ui/breadcrumbs';
import type { Root, Item, Folder, Separator as SeparatorNode } from 'fumadocs-core/page-tree';
import type { ReactNode } from 'react';

type TreeNode = Item | Folder | SeparatorNode;

// Page-tree names are ReactNode; breadcrumbs need plain strings. Fall back
// to a title-cased final URL segment when the name isn't a string.
function nodeLabel(name: ReactNode, url?: string): string {
  if (typeof name === 'string' && name.length > 0) {
    // Match the sidebar's category formatting: organizational folders like
    // "_shared" display as "Shared".
    return name.replace(/^_/, '').replace(/^./, (c) => c.toUpperCase());
  }
  const last = url?.split('/').filter(Boolean).pop() ?? '';
  return decodeURIComponent(last)
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// Walk the tree for the page matching `pathname`, accumulating folder
// ancestors along the way. Returns null for orphan pages not in the tree.
function findTrail(nodes: TreeNode[], pathname: string): { folders: Folder[]; page: Item } | null {
  for (const node of nodes) {
    if (node.type === 'page' && node.url === pathname) {
      return { folders: [], page: node };
    }
    if (node.type === 'folder') {
      if (node.index?.url === pathname) {
        // The folder's own index page is current: the folder is represented
        // by the final crumb, not a parent link.
        return { folders: [], page: node.index };
      }
      const sub = findTrail(node.children, pathname);
      if (sub) return { folders: [node, ...sub.folders], page: sub.page };
    }
  }
  return null;
}

function CrumbLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={to} className={`${className ?? ''} no-underline`}>
      {children}
    </Link>
  );
}

const SECTION_LABELS: Record<string, string> = {
  docs: 'Docs',
  design: 'Design',
};

/**
 * Breadcrumb trail derived from the fumadocs page tree. Rendered in the
 * content column above the article (not the top bar). Hidden on section
 * root pages and on orphan pages that aren't part of the tree.
 */
export function DocsBreadcrumbs({ tree, section }: { tree: Root; section?: string }) {
  const pathname = usePathname();
  // The section root page is its own landmark; a "Docs / Welcome" trail
  // adds no navigation value there.
  if (section && pathname === `/${section}`) return null;

  const trail = findTrail(tree.children, pathname);
  if (!trail) return null;

  const pageLabel = nodeLabel(trail.page.name, trail.page.url);
  const items: BreadcrumbItem[] = [];
  if (section && SECTION_LABELS[section]) {
    items.push({ label: SECTION_LABELS[section], to: `/${section}` });
  }
  for (const folder of trail.folders) {
    const label = nodeLabel(folder.name, folder.index?.url);
    // When meta ordering lists "index" as a child, the index page is a
    // child item rather than folder.index, so the folder and the current
    // page would render as duplicate crumbs ("API Reference / API
    // Reference"). Collapse the pair into the final page crumb.
    if (folder === trail.folders[trail.folders.length - 1] && label === pageLabel) continue;
    // Folders without an index page get a plain-text crumb (no `to`).
    items.push({ label, to: folder.index?.url });
  }
  items.push({ label: pageLabel });

  // A lone crumb (section root) carries no navigation value.
  if (items.length < 2) return null;

  return <Breadcrumbs items={items} linkComponent={CrumbLink} size="sm" className="mb-6" />;
}
