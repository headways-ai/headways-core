import { DocsSidebar } from './docs-sidebar';
import { DocsShell } from './docs-shell';
import { DocsPrevNext } from './docs-prev-next';
import { DocsBreadcrumbs } from './docs-breadcrumbs';
import { cookies } from 'next/headers';
import type { Root } from 'fumadocs-core/page-tree';
import type { ReactNode } from 'react';

export async function DocsLayoutWrapper({
  children,
  tree,
  section,
}: {
  children: ReactNode;
  tree: Root;
  section?: string;
}) {
  const cookieStore = await cookies();
  const initialCollapsed = cookieStore.get('docs-sidebar-collapsed')?.value === '1';

  return (
    <DocsShell
      sidebar={<DocsSidebar key="sidebar" tree={tree} />}
      header={<DocsBreadcrumbs key="breadcrumbs" tree={tree} section={section} />}
      footer={<DocsPrevNext key="prev-next" tree={tree} />}
      initialCollapsed={initialCollapsed}
    >
      {children}
    </DocsShell>
  );
}
