import { DocsLayoutWrapper } from '@/components/docs-layout';
import { designSource } from '@/lib/source';
import type { ReactNode } from 'react';

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <DocsLayoutWrapper tree={designSource.pageTree} section="design">
      {children}
    </DocsLayoutWrapper>
  );
}
