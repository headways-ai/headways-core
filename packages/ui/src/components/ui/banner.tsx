import * as React from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '../../utils';

/**
 * Banner — a full-width, top-level status bar. Unlike Alert (an in-page block),
 * Banner is a horizontal strip meant to span a page, a section, or the whole app
 * shell (above the nav) for downtime / urgent notices. Variant surfaces reuse the
 * same design-spec alert tokens as Alert so the two read as one system.
 *
 * Composition: children are the message; `action` is an optional right-aligned
 * slot (link/button); `onDismiss` adds a close affordance. Each variant supplies a
 * default leading icon — pass `icon` to override, or `icon={null}` to drop it.
 */
const bannerVariants = cva(
  'flex w-full items-center gap-3 border-b px-6 py-2 text-sm [&>svg]:size-4 [&>svg]:shrink-0',
  {
    variants: {
      variant: {
        info: 'bg-[var(--info-200)] text-[var(--info-foreground)] border-[var(--info-alert-border)]',
        success:
          'bg-[var(--success-200)] text-[var(--success-foreground)] border-[var(--success-alert-border)]',
        warning:
          'bg-[var(--warning-200)] text-[var(--warning-alert-foreground)] border-[var(--warning-alert-border)]',
        destructive:
          'bg-[var(--destructive-200)] text-[var(--destructive-alert-foreground)] border-[var(--destructive-alert-border)]',
      },
    },
    defaultVariants: { variant: 'info' },
  },
);

export type BannerVariant = NonNullable<VariantProps<typeof bannerVariants>['variant']>;

const DEFAULT_ICON: Record<BannerVariant, React.ComponentType<{ className?: string }>> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  destructive: CircleAlert,
};

export interface BannerProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'>, VariantProps<typeof bannerVariants> {
  /** Leading icon override. Defaults to the variant icon; `null`/`false` renders none. */
  icon?: React.ReactNode;
  /** Right-aligned action slot (e.g. a link or button). */
  action?: React.ReactNode;
  /** When provided, renders a trailing dismiss (×) control. */
  onDismiss?: () => void;
}

export function Banner({
  variant,
  icon,
  action,
  onDismiss,
  className,
  children,
  ...props
}: BannerProps) {
  const v = variant ?? 'info';
  const Icon = DEFAULT_ICON[v];
  // Urgent notices are assertive so screen readers announce them immediately.
  const role = v === 'destructive' ? 'alert' : 'status';
  return (
    <div
      data-slot="banner"
      role={role}
      className={cn(bannerVariants({ variant: v }), className)}
      {...props}
    >
      {icon === undefined ? <Icon /> : icon}
      <div className="min-w-0 flex-1">{children}</div>
      {action ? <div className="shrink-0 font-semibold">{action}</div> : null}
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="shrink-0 rounded p-0.5 transition-opacity hover:opacity-70 focus-visible:ring-2 focus-visible:ring-current focus-visible:outline-none"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
