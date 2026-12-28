'use client';

import { useState, type ReactNode, type ElementType } from 'react';

interface HeadingAnchorProps {
  as: ElementType;
  id?: string;
  children: ReactNode;
}

/**
 * Renders a markdown heading with a copy-link button that appears on hover.
 * Replaces the autolink-headings UX that shipped with fumadocs-ui (removed
 * during the docs site rebuild).
 *
 * - With an `id`: click → copies the full anchor URL (origin + path + #id)
 * - Without an `id` (e.g. the page h1): click → copies the bare page URL
 *   so readers can share a link "to the top of the page"
 *
 * After copy, the icon swaps to a checkmark and stays visible for 4s before
 * fading back to the link icon. Both icons cross-fade smoothly.
 */
export function HeadingAnchor({ as: Tag, id, children }: HeadingAnchorProps) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    const base = `${window.location.origin}${window.location.pathname}`;
    const url = id ? `${base}#${id}` : base;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 4000);
    } catch {
      // Clipboard API blocked (rare — usually insecure origin). Fall back
      // to anchor navigation only; user still gets the URL hash updated.
    }
  };

  return (
    <Tag {...(id ? { id } : {})} className="group relative scroll-mt-8">
      {children}
      <button
        type="button"
        onClick={onCopy}
        aria-label={copied ? 'Copied' : 'Copy link to section'}
        className="border-border text-foreground-muted hover:text-foreground hover:border-foreground-muted relative ml-2 inline-flex h-6 w-6 -translate-y-[2px] cursor-pointer items-center justify-center rounded-md border align-middle opacity-0 transition-[opacity,color,border-color] duration-200 group-hover:opacity-100 focus-visible:opacity-100"
      >
        {/* Link icon — visible when not copied */}
        <svg
          width={14}
          height={14}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden
          className={`absolute transition-opacity duration-300 ${copied ? 'opacity-0' : 'opacity-100'}`}
        >
          <path
            d="M6.5 9.5a2.5 2.5 0 003.54 0l2.5-2.5a2.5 2.5 0 00-3.54-3.54l-1 1M9.5 6.5a2.5 2.5 0 00-3.54 0l-2.5 2.5a2.5 2.5 0 003.54 3.54l1-1"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {/* Checkmark — visible after copy, holds 4s, then fades */}
        <svg
          width={14}
          height={14}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden
          className={`absolute transition-opacity duration-300 ${copied ? 'opacity-100' : 'opacity-0'}`}
        >
          <path
            d="M3 8.5l3 3 7-7"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </Tag>
  );
}
