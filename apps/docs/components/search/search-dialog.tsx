'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@repo/ui/dialog';
import type { SearchClient, SearchGroup } from '@/lib/search/client';

type Status = 'loading' | 'ready' | 'error';

export function SearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [client, setClient] = useState<SearchClient | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Lazy-load the search client (and index payload) on first open only.
  useEffect(() => {
    if (!open || client) return;
    let cancelled = false;
    setStatus('loading');
    import('@/lib/search/client')
      .then((mod) => mod.loadSearchClient())
      .then((loaded) => {
        if (cancelled) return;
        setClient(loaded);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [open, client]);

  // Reset transient state whenever the dialog closes.
  useEffect(() => {
    if (!open) {
      setQuery('');
      setSelected(0);
    }
  }, [open]);

  const groups: SearchGroup[] = useMemo(() => {
    if (!client || !query.trim()) return [];
    return client.search(query);
  }, [client, query]);

  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  // Clamp selection when results change.
  useEffect(() => {
    setSelected(0);
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, flat]);

  const navigate = useCallback(
    (url: string) => {
      onOpenChange(false);
      router.push(url);
    },
    [onOpenChange, router],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((current) => (flat.length ? (current + 1) % flat.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((current) => (flat.length ? (current - 1 + flat.length) % flat.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const record = flat[selected];
      if (record) navigate(record.url);
    }
  };

  let resultIndex = -1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="top-24 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Search documentation</DialogTitle>

        {/* Query input */}
        <div className="border-border flex items-center gap-2.5 border-b px-3.5">
          <svg
            width={16}
            height={16}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            className="text-foreground-muted shrink-0"
            aria-hidden
          >
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.5" y2="16.5" />
          </svg>
          <input
            // eslint-disable-next-line jsx-a11y/no-autofocus -- search dialogs focus their input on open by convention
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search documentation..."
            aria-label="Search documentation"
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls="docs-search-results"
            aria-autocomplete="list"
            className="text-foreground placeholder:text-foreground-muted h-12 w-full bg-transparent text-sm outline-none"
          />
        </div>

        {/* Results */}
        <div
          ref={listRef}
          id="docs-search-results"
          // A listbox may only own option/group children, so the role is
          // applied only while results exist; status messages render in a
          // plain region (axe: aria-required-children).
          role={flat.length > 0 ? 'listbox' : undefined}
          aria-label="Search results"
          className="max-h-[55vh] overflow-y-auto p-2"
        >
          {status === 'loading' && (
            <p className="text-foreground-muted px-3 py-8 text-center text-sm">Loading index...</p>
          )}
          {status === 'error' && (
            <p className="text-foreground-muted px-3 py-8 text-center text-sm">
              Search is unavailable right now. Close and try again.
            </p>
          )}
          {status === 'ready' && !query.trim() && (
            <p className="text-foreground-muted px-3 py-8 text-center text-sm">
              Type to search the docs.
            </p>
          )}
          {status === 'ready' && query.trim() && flat.length === 0 && (
            <p className="text-foreground-muted px-3 py-8 text-center text-sm">
              No results for &ldquo;{query.trim()}&rdquo;
            </p>
          )}
          {groups.map((group) => (
            <div key={group.section} role="group" aria-label={group.section}>
              <div
                aria-hidden
                className="text-foreground-muted text-2xs px-3 pt-3 pb-1 font-semibold tracking-wide uppercase"
              >
                {group.section}
              </div>
              {group.items.map((record) => {
                resultIndex += 1;
                const index = resultIndex;
                const active = index === selected;
                return (
                  <button
                    key={record.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-selected={active}
                    onClick={() => navigate(record.url)}
                    onMouseMove={() => setSelected(index)}
                    className={`flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-left transition-colors ${
                      active ? 'bg-selection' : ''
                    }`}
                  >
                    <span className="text-foreground text-sm font-semibold">
                      {record.heading ?? record.page}
                    </span>
                    {record.heading && (
                      <span className="text-foreground-lighter text-2xs">{record.page}</span>
                    )}
                    {record.content && (
                      <span className="text-foreground-light line-clamp-1 text-xs">
                        {record.content}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Keyboard hints */}
        <div className="border-border text-foreground-muted text-2xs flex items-center gap-3 border-t px-3.5 py-2">
          <span>
            <kbd className="border-border bg-surface-100 rounded border px-1 py-px">↑</kbd>{' '}
            <kbd className="border-border bg-surface-100 rounded border px-1 py-px">↓</kbd> navigate
          </span>
          <span>
            <kbd className="border-border bg-surface-100 rounded border px-1 py-px">↵</kbd> open
          </span>
          <span>
            <kbd className="border-border bg-surface-100 rounded border px-1 py-px">esc</kbd> close
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
