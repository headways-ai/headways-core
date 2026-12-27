import * as React from 'react';
import { useState } from 'react';
import { Copy, Check, Link2 } from 'lucide-react';
import { toast } from './toast';
import { cn } from '../../utils';

interface CopyLinkFieldProps {
  url: string;
  label?: string;
  /** Optional one-line context shown above the URL (e.g. "Share manually"). */
  caption?: string;
  className?: string;
}

/**
 * Editorial share-link card. The URL is the hero: monospace, properly sized,
 * truncated with a fade. A lime signal rail marks it as a primary affordance,
 * and the copy button transitions to a confirmed lime state on click — so the
 * success moment is unmistakable rather than a quiet icon swap.
 */
export function CopyLinkField({ url, label = 'Copy link', caption, className }: CopyLinkFieldProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success('Copied to clipboard');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Failed to copy');
    }
  };

  return (
    <div
      className={cn(
        'group relative flex items-center gap-3 overflow-hidden rounded-[var(--radius-md)]',
        'border border-[var(--border-muted)] bg-[var(--background-surface-75)]',
        'pl-3.5 pr-2 py-2.5',
        'transition-shadow duration-200 hover:shadow-[var(--shadow-md)]',
        className,
      )}
    >
      {/* Lime signal rail — the Headways accent that marks this as copyable. */}
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-0 left-0 w-[3px] transition-colors duration-200',
          copied ? 'bg-[var(--brand-500)]' : 'bg-[var(--brand-400)] group-hover:bg-[var(--brand-500)]',
        )}
      />

      <Link2 aria-hidden className="size-4 shrink-0 text-[var(--brand-600)]" strokeWidth={2} />

      <div className="min-w-0 flex-1">
        {caption ? (
          <div className="font-sans text-2xs font-semibold uppercase tracking-[0.1em] text-[var(--foreground-lighter)]">
            {caption}
          </div>
        ) : null}
        <code
          className="block truncate font-mono text-xs leading-snug text-[var(--foreground-default)]"
          title={url}
        >
          {url}
        </code>
      </div>

      <button
        type="button"
        onClick={handleCopy}
        aria-label={label}
        title={label}
        className={cn(
          'inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1.5',
          'font-sans text-xs font-semibold tracking-tight',
          'transition-colors duration-150',
          'focus-visible:ring-[var(--brand-500)] focus-visible:ring-2 focus-visible:outline-none',
          copied
            ? 'bg-[var(--brand-200)] text-[var(--brand-700)]'
            : 'text-[var(--foreground-light)] hover:bg-[var(--background-surface-200)] hover:text-[var(--foreground-default)]',
        )}
      >
        {copied ? (
          <Check className="size-3.5 text-[var(--brand-600)]" strokeWidth={2.5} />
        ) : (
          <Copy className="size-3.5" strokeWidth={2} />
        )}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
