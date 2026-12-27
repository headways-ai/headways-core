import * as React from 'react';

import { cn } from '../../utils';

interface BreadcrumbItem {
  label: string;
  /** Destination path. Omit for the current/last crumb. */
  to?: string;
}

type BreadcrumbSize = 'default' | 'sm';

interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  /**
   * Router-agnostic Link component. Receives `to` + `className` + children.
   * Falls back to a plain `<a href>` if omitted.
   */
  linkComponent?: React.ComponentType<{
    to: string;
    className?: string;
    children: React.ReactNode;
  }>;
  /**
   * `default` matches the global action bar (text-base, page-title scale).
   * `sm` is the compact trail for in-content navigation (docs, forms).
   */
  size?: BreadcrumbSize;
  className?: string;
}

function DefaultLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <a href={to} className={className}>
      {children}
    </a>
  );
}

/**
 * Breadcrumbs — the single breadcrumb trail, matching the global action bar:
 * the current page (last crumb) carries the foreground emphasis and is marked
 * `aria-current="page"`; prior crumbs are muted links separated by `/`. Use
 * `size="sm"` for compact in-content trails.
 */
function Breadcrumbs({
  items,
  linkComponent: LinkComponent = DefaultLink,
  size = 'default',
  className,
}: BreadcrumbsProps) {
  return (
    <nav
      aria-label="Breadcrumb"
      data-slot="breadcrumbs"
      className={cn(
        'flex min-w-0 items-center gap-1 font-semibold',
        size === 'sm' ? 'text-sm' : 'text-base',
        className,
      )}
    >
      {items.map((crumb, i) => {
        const isLast = i === items.length - 1;
        // Current page (last) carries the foreground emphasis; prior links read muted.
        // It's also the only crumb allowed to shrink — long titles truncate there
        // instead of pushing the trail under the bar's actions.
        const tone = isLast ? 'text-foreground' : 'text-muted-foreground';
        return (
          // not-prose keeps docs prose-link styling (brand color + underline) off
          // the crumb links; the trail owns its own color recipe.
          <span
            key={i}
            className={cn('not-prose flex items-center gap-1', isLast && 'min-w-0')}
          >
            {i > 0 ? (
              <span className="text-muted-foreground px-0.5 select-none" aria-hidden="true">
                /
              </span>
            ) : null}
            {crumb.to && !isLast ? (
              <LinkComponent
                to={crumb.to}
                className={cn(tone, 'hover:text-foreground no-underline transition-colors')}
              >
                {crumb.label}
              </LinkComponent>
            ) : (
              <span
                className={cn(tone, isLast && 'truncate')}
                aria-current={isLast ? 'page' : undefined}
              >
                {crumb.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}

export { Breadcrumbs };
export type { BreadcrumbsProps, BreadcrumbItem, BreadcrumbSize };
