'use client';

import { useEffect, useState } from 'react';
import { SearchDialog } from './search-dialog';

export function SearchButton() {
  const [open, setOpen] = useState(false);
  // Platform-correct shortcut hint; resolved after mount to avoid a
  // server/client hydration mismatch (the server can't know the OS).
  const [shortcutHint, setShortcutHint] = useState<string | null>(null);

  useEffect(() => {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    setShortcutHint(isMac ? '⌘K' : 'Ctrl K');

    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search documentation"
        className="border-border bg-surface-100 text-foreground-lighter hover:bg-surface-200 hover:text-foreground flex h-8 items-center gap-2 rounded-md border px-2.5 text-[13px] transition-all"
      >
        <svg
          width={14}
          height={14}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          aria-hidden
        >
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.5" y2="16.5" />
        </svg>
        <span className="hidden sm:inline">Search</span>
        {shortcutHint && (
          <kbd className="border-border bg-background text-foreground-muted text-2xs hidden rounded border px-1 py-px font-sans sm:inline">
            {shortcutHint}
          </kbd>
        )}
      </button>
      <SearchDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
