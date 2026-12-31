import { DocsToc } from './docs-toc';
import { HeadingAnchor } from './heading-anchor';
import type { ReactNode } from 'react';

interface TocItem {
  title: ReactNode;
  url: string;
  depth: number;
}

export function DocsContent({
  title,
  description,
  toc,
  tocSlot,
  children,
}: {
  title: string;
  description?: string;
  toc: TocItem[];
  tocSlot?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-16">
      <article className="min-w-0 flex-1">
        <HeadingAnchor as="h1">
          <span style={{ fontFamily: 'var(--font-heading)' }}>{title}</span>
        </HeadingAnchor>
        {description && <p className="text-foreground-lighter mb-6 text-lg">{description}</p>}
        {children}
      </article>
      {tocSlot ?? <DocsToc items={toc} />}
    </div>
  );
}
