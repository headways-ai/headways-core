'use client';

import * as React from 'react';
import { SidebarShell } from '@repo/ui/sidebar-shell';
import { DocsTopBar } from './docs-topbar';

export function DocsShell({
  sidebar,
  header,
  footer,
  initialCollapsed,
  children,
}: {
  sidebar: React.ReactNode;
  /** Rendered above the prose column (breadcrumb trail). */
  header?: React.ReactNode;
  /** Rendered below the prose column (prev/next pagination). */
  footer?: React.ReactNode;
  initialCollapsed: boolean;
  children: React.ReactNode;
}) {
  // Collapse/peek state machine, cookie persistence (SSR no-flash via
  // `initialCollapsed`), edge-strip hover peek, and reduced-motion handling
  // all live in the shared SidebarShell controller. The toggle renders
  // inside the sidebar's header cell (see DocsSidebar's `collapseToggle`).
  return (
    <SidebarShell
      cookieName="docs-sidebar-collapsed"
      initialCollapsed={initialCollapsed}
      width="269px"
      sidebar={sidebar}
      label="Show docs navigation"
      className="h-screen overflow-hidden"
    >
      <DocsTopBar />
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto motion-safe:scroll-smooth">
        <div className="flex-1">
          {/* Single content column, matching the reference platform's docs shell. */}
          <div className="px-10 py-10">
            <div className="mx-auto max-w-[64rem]">
              {header}
              <div className="prose docs-body">{children}</div>
              {footer}
            </div>
          </div>
        </div>
      </main>
    </SidebarShell>
  );
}
