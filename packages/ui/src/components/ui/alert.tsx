import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '../../utils';

/**
 * Alert — design-spec-aligned variant recipes.
 *
 * Variant surface mirrors design-spec (default | info | success | warning |
 * destructive). The Headways grid layout (col-based icon/content split) is
 * preserved.
 *
 * Tokens:
 *   info        → --info-* scale (blue, hue 210°)
 *   success     → --success-* surface (green) with --success-foreground text
 *   warning     → --warning-* surface with --warning-alert-foreground text
 *   destructive → --destructive-* scale
 *
 * Sizes: `default` (large) and `sm` (compact — for inline form messages).
 *
 * Layout: without a direct svg child the alert is one column, so bare text
 * fills the width. With one, every non-svg child is pinned to column 2.
 */
const alertVariants = cva(
  'relative grid w-full grid-cols-1 items-start gap-y-0.5 border has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 has-[>svg]:[&>:not(svg)]:col-start-2 [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current',
  {
    variants: {
      variant: {
        default: 'bg-card text-card-foreground border-border dark:border-[var(--border-strong)]',
        info: 'bg-[var(--info-200)] text-[var(--info-foreground)] border-[var(--info-alert-border)] [&>svg]:text-[var(--info-foreground)]',
        success:
          'bg-[var(--success-200)] text-[var(--success-foreground)] border-[var(--success-alert-border)] [&>svg]:text-[var(--success-foreground)]',
        warning:
          'bg-[var(--warning-200)] text-[var(--warning-alert-foreground)] border-[var(--warning-alert-border)] [&>svg]:text-[var(--warning-alert-foreground)]',
        destructive:
          'bg-[var(--destructive-200)] text-[var(--destructive-alert-foreground)] border-[var(--destructive-alert-border)] [&>svg]:text-[var(--destructive-alert-foreground)]',
      },
      size: {
        default: 'rounded-lg px-4 py-3 text-sm',
        sm: 'rounded-md px-3 py-2 text-sm',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Alert({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant, size }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-title"
      className={cn('line-clamp-1 min-h-4 font-semibold tracking-tight', className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        // Inherit the alert's variant foreground (set on the root) so the
        // description matches the title color across all semantic variants,
        // rather than dropping to a separate muted tone.
        'grid justify-items-start gap-1 text-sm [&_p]:leading-relaxed',
        className,
      )}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription };
