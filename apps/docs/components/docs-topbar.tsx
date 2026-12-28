'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ActionBar } from '@repo/ui/action-bar';
import { ThemeToggle } from '@repo/ui/theme-toggle';
import { SearchButton } from './search/search-button';

const SECTIONS = [
  { label: 'Platform', href: '/docs' },
  { label: 'Design System', href: '/design' },
];

export function DocsTopBar() {
  const pathname = usePathname();
  const sections = SECTIONS;

  // ThemeToggle's trigger icon depends on the resolved theme, which the server
  // can't know (localStorage). Render it only after mount so the SSR and first
  // client render agree; otherwise dark-mode visitors get a hydration mismatch.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    // Structural bar (h-topbar, border-b, surface) comes from @repo/ui's
    // ActionBar so the docs chrome matches the web app shell by
    // construction. This file keeps full ownership of the bar's content.
    // The sidebar collapse toggle lives in the sidebar's header cell now
    // (SidebarShellToggle via PageSidebar's collapseToggle slot); the
    // `leading` slot stays available for other uses.
    <ActionBar
      actions={
        <>
          <SearchButton />
          {mounted ? <ThemeToggle /> : <span aria-hidden className="size-8" />}
        </>
      }
    >
      {/* Section tabs */}
      <nav className="flex items-center gap-1">
        {sections.map((section) => {
          const isActive = pathname.startsWith(section.href);
          return (
            <Link
              key={section.href}
              href={section.href}
              className={`rounded-md px-3 py-1.5 text-sm font-semibold no-underline transition-colors ${
                isActive ? 'text-foreground' : 'text-foreground-lighter hover:text-foreground'
              }`}
            >
              {section.label}
            </Link>
          );
        })}
      </nav>
    </ActionBar>
  );
}
