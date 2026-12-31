'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

interface TocItem {
  title: ReactNode;
  url: string;
  depth: number;
}

// Right-column "On this page" TOC, styled to reference-platform parity:
// a left rail per entry where only the active heading shows a brand-colored
// indicator and brand text. Items come from fumadocs-mdx heading extraction
// (page.data.toc); only h2/h3 are rendered, matching the reference.
export function DocsToc({ items }: { items: TocItem[] }) {
  const visible = items.filter((item) => item.depth >= 2 && item.depth <= 3);
  const [activeId, setActiveId] = useState<string>('');

  useEffect(() => {
    const headings = visible
      .map((item) => document.getElementById(item.url.slice(1)))
      .filter((el): el is HTMLElement => el !== null);

    if (headings.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // First intersecting entry wins: that is the topmost visible heading.
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
            break;
          }
        }
      },
      // Top inset clears the 56px topbar; bottom inset keeps the highlight
      // tracking the heading near the top of the reading area.
      { rootMargin: '-80px 0px -70% 0px', threshold: 0 },
    );

    for (const heading of headings) observer.observe(heading);
    return () => observer.disconnect();
    // visible is derived from items; items is the stable prop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  if (visible.length === 0) return null;

  return (
    <aside
      className="sticky top-0 hidden max-h-[calc(100vh-var(--spacing-topbar))] w-[220px] shrink-0 self-start overflow-y-auto lg:block"
      style={{ fontFamily: 'var(--font-heading)' }}
    >
      <div className="py-8">
        <div className="text-foreground-lighter text-2xs mb-3 font-semibold tracking-[0.08em] uppercase">
          On this page
        </div>
        {/* `not-prose` on the anchors' direct parent opts the links out of the
            docs prose link styling (`.docs-body :not(.not-prose) > a`). Anchors
            are direct children (no ul/li) so prose list rules never apply. */}
        <nav aria-label="Table of contents" className="not-prose flex flex-col gap-0.5">
          {visible.map((item) => {
            const id = item.url.slice(1);
            const isActive = activeId === id;
            return (
              <a
                key={item.url}
                href={item.url}
                aria-current={isActive ? 'location' : undefined}
                className={`block border-l-2 py-1 text-[13px] leading-snug no-underline transition-colors motion-reduce:transition-none ${
                  item.depth === 3 ? 'pl-5' : 'pl-3'
                } ${
                  isActive
                    ? 'border-brand text-brand-link'
                    : 'text-foreground-lighter hover:text-foreground border-transparent'
                }`}
              >
                {item.title}
              </a>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
