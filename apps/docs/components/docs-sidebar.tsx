'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PageSidebar } from '@repo/ui/page-sidebar';
import { SidebarShellToggle } from '@repo/ui/sidebar-shell';
import type { Root, Item, Folder, Separator as SeparatorNode } from 'fumadocs-core/page-tree';

type TreeNode = Item | Folder | SeparatorNode;

// True if this folder or any descendant (folder/page) matches the current
// path. `hasActiveChild` only looked one level deep, which collapsed
// ancestors when the active page sat in a nested subfolder.
function folderContainsPath(folder: Folder, pathname: string): boolean {
  if (folder.index?.url === pathname) return true;
  return folder.children.some((child) => {
    if (child.type === 'page') return child.url === pathname;
    if (child.type === 'folder') return folderContainsPath(child, pathname);
    return false;
  });
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 16 16"
      fill="none"
      className={`text-foreground-muted shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
    >
      <path
        d="M6 4l4 4-4 4"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FolderNode({
  folder,
  pathname,
  defaultOpen = false,
}: {
  folder: Folder;
  pathname: string;
  defaultOpen?: boolean;
}) {
  const isActive = folder.index?.url === pathname;
  const containsActivePage = folderContainsPath(folder, pathname);
  const [open, setOpen] = useState(defaultOpen || isActive || containsActivePage);

  // `useState`'s initializer only runs at mount, so without this, navigating
  // into a fresh branch later in the session leaves the ancestor collapsed.
  useEffect(() => {
    if (isActive || containsActivePage) setOpen(true);
  }, [isActive, containsActivePage]);

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors ${
          isActive
            ? 'bg-surface-200 text-foreground'
            : 'text-foreground-light hover:bg-surface-100 hover:text-foreground'
        }`}
      >
        <ChevronIcon open={open} />
        {folder.index ? (
          <Link
            href={folder.index.url}
            aria-current={isActive ? 'page' : undefined}
            className="flex-1 truncate text-left no-underline"
          >
            {folder.name}
          </Link>
        ) : (
          <span className="flex-1 truncate text-left">{folder.name}</span>
        )}
      </button>
      {open && (
        <div className="border-border ml-3 border-l pl-2">
          {folder.children
            // The folder label above already links to the index page, so a
            // child entry for the same URL would render as a duplicate item
            // (e.g. Components > Components).
            .filter((child) => !(child.type === 'page' && child.url === folder.index?.url))
            .map((child, i) => (
              <TreeNodeComponent key={i} node={child} pathname={pathname} />
            ))}
        </div>
      )}
    </div>
  );
}

// Folder names rendered as top-level categories (uppercase label, no
// collapsible chevron, children always visible). Matches the visual
// pattern used for separators in the page tree.
const CATEGORY_FOLDERS = new Set(['_shared', 'shared']);

// Top-level folders that should be rendered INSIDE the Shared category
// rather than at the Teams root. Keeps their URL path intact — only the
// nav placement moves.
const SHARED_ADDITIONS = new Set(['questions']);

function isCategoryFolder(folder: Folder): boolean {
  const name = typeof folder.name === 'string' ? folder.name.toLowerCase() : '';
  return CATEGORY_FOLDERS.has(name);
}

function isSharedAddition(node: TreeNode): boolean {
  if (node.type !== 'folder') return false;
  const name = typeof node.name === 'string' ? node.name.toLowerCase() : '';
  return SHARED_ADDITIONS.has(name);
}

function CategoryNode({
  folder,
  pathname,
  extraChildren = [],
}: {
  folder: Folder;
  pathname: string;
  extraChildren?: TreeNode[];
}) {
  // Display name: drop a leading underscore, title-case the rest.
  const raw = typeof folder.name === 'string' ? folder.name : '';
  const label = raw.replace(/^_/, '').replace(/^./, (c) => c.toUpperCase());
  const children = [...folder.children, ...extraChildren];

  return (
    <div>
      <div className="bg-border my-3 h-px" />
      <p className="text-foreground px-2 pt-2 pb-3 text-xs font-semibold tracking-[0.08em] uppercase">
        {label}
      </p>
      <div>
        {children.map((child, i) => (
          <TreeNodeComponent key={i} node={child} pathname={pathname} />
        ))}
      </div>
    </div>
  );
}

function TreeNodeComponent({
  node,
  pathname,
  isFirst,
  defaultOpen,
}: {
  node: TreeNode;
  pathname: string;
  isFirst?: boolean;
  defaultOpen?: boolean;
}) {
  switch (node.type) {
    case 'page': {
      const isActive = node.url === pathname;
      return (
        <Link
          href={node.url}
          aria-current={isActive ? 'page' : undefined}
          className={`block truncate rounded-md px-2 py-1.5 text-sm no-underline transition-colors ${
            isActive
              ? 'bg-surface-200 text-foreground'
              : 'text-foreground-light hover:bg-surface-100 hover:text-foreground'
          }`}
        >
          {node.name}
        </Link>
      );
    }
    case 'folder':
      return isCategoryFolder(node) ? (
        <CategoryNode folder={node} pathname={pathname} />
      ) : (
        <FolderNode folder={node} pathname={pathname} defaultOpen={defaultOpen} />
      );
    case 'separator':
      return (
        <div>
          {!isFirst && <div className="bg-border my-3 h-px" />}
          {typeof node.name === 'string' && (
            <p className="text-foreground px-2 pt-2 pb-3 text-xs font-semibold tracking-[0.08em] uppercase">
              {node.name}
            </p>
          )}
        </div>
      );
    default:
      return null;
  }
}

export function DocsSidebar({ tree }: { tree: Root }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null);

  // Keep the active item visible: on deep-link load (and after client nav)
  // the matching section is expanded by FolderNode, but the item itself may
  // sit below the fold of the scrollable nav. `block: 'nearest'` scrolls
  // only the nav container, never the page.
  useEffect(() => {
    const active = navRef.current?.querySelector('[aria-current="page"]');
    if (active instanceof HTMLElement) active.scrollIntoView({ block: 'nearest' });
  }, [pathname]);

  return (
    // Structural shell (surface, full-height right border, h-topbar logo
    // cell with bottom border, scroll area) comes from @repo/ui's
    // PageSidebar so it matches the web app shell by construction. This
    // file keeps full ownership of the docs nav content (recursive page
    // tree, category groups, active states).
    <aside className="h-full min-h-0" style={{ fontFamily: 'var(--font-heading)' }}>
      <PageSidebar
        className="w-full"
        contentClassName="min-h-0 [scrollbar-gutter:stable] px-4"
        // Collapse/pin control, right-aligned in the logo cell. Wired to the
        // SidebarShell controller that DocsShell wraps this sidebar with.
        collapseToggle={<SidebarShellToggle />}
        headerSlot={
          <>
            <Link href="/" className="ml-2 no-underline">
              <span className="text-foreground font-sans text-base font-semibold">
                Headways Docs
              </span>
            </Link>
            {/* Mobile toggle */}
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="text-foreground-light hover:bg-surface-100 hover:text-foreground ml-auto rounded-md p-1.5 lg:hidden"
              aria-label="Toggle navigation"
            >
              <svg
                width={20}
                height={20}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path d="M3 12h18M3 6h18M3 18h18" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </>
        }
      >
        <div ref={navRef} className={mobileOpen ? 'block' : 'hidden lg:block'}>
          {(() => {
            // Partition top-level nodes into three buckets:
            //   - categoryNodes: rendered as their own category groups (e.g. _shared)
            //   - sharedAdditions: top-level folders moved INTO the Shared category
            //     (e.g. questions) without changing their URL path
            //   - mainNodes: everything else, rendered under the "Teams" header
            const categoryNodes: Folder[] = [];
            const sharedAdditions: TreeNode[] = [];
            const mainNodes: TreeNode[] = [];
            for (const node of tree.children) {
              if (node.type === 'folder' && isCategoryFolder(node)) {
                categoryNodes.push(node);
              } else if (isSharedAddition(node)) {
                sharedAdditions.push(node);
              } else {
                mainNodes.push(node);
              }
            }

            if (categoryNodes.length === 0) {
              return mainNodes.map((node, i) => (
                <TreeNodeComponent key={i} node={node} pathname={pathname} isFirst={i === 0} />
              ));
            }

            return (
              <>
                <p className="text-foreground px-2 pt-2 pb-3 text-xs font-semibold tracking-[0.08em] uppercase">
                  Wiki
                </p>
                {mainNodes.map((node, i) => (
                  <TreeNodeComponent key={`main-${i}`} node={node} pathname={pathname} />
                ))}
                {categoryNodes.map((node, i) => (
                  <CategoryNode
                    key={`cat-${i}`}
                    folder={node}
                    pathname={pathname}
                    extraChildren={sharedAdditions}
                  />
                ))}
              </>
            );
          })()}
        </div>
      </PageSidebar>
    </aside>
  );
}
