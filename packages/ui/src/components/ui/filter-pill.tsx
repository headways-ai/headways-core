import * as React from 'react';

import { cn } from '../../utils';

/**
 * FilterPill — the small rounded filter chip used across list views (Tasks,
 * Notifications). Compact by design: a pill with an optional trailing count.
 * Pass `active` for the selected state.
 */
function FilterPill({
  label,
  active = false,
  count,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'children'> & {
  label: React.ReactNode;
  active?: boolean;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-active={active}
      className={cn(
        'text-2xs rounded-full border px-2.5 py-0.5 font-semibold transition-colors',
        active
          ? 'border-foreground bg-foreground text-background'
          : 'border-default bg-surface-100 text-foreground-light hover:bg-overlay-hover',
        className,
      )}
      {...props}
    >
      {label}
      {count != null ? <span className="ml-1 tabular-nums opacity-70">{count}</span> : null}
    </button>
  );
}

export { FilterPill };
