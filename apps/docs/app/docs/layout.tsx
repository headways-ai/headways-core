import { DocsLayoutWrapper } from '@/components/docs-layout';
import { docsSource } from '@/lib/source';
import type { ReactNode } from 'react';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayoutWrapper tree={docsSource.pageTree} section="docs">
      {children}
    </DocsLayoutWrapper>
  );
}
