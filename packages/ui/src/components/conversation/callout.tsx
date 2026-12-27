import * as React from 'react';
import { Info, AlertTriangle, CircleAlert, CircleCheck } from 'lucide-react';

import { cn } from '../../utils';

/** A markdown blockquote rendered as a first-class note — a left accent rail +
 *  icon + muted surface that lifts asides out of plain prose. */
export type CalloutVariant = 'note' | 'info' | 'success' | 'warn' | 'error';

const VARIANT: Record<
  CalloutVariant,
  { icon: React.ComponentType<{ className?: string }>; accent: string }
> = {
  note: { icon: Info, accent: 'border-l-(--border-control)' },
  info: { icon: Info, accent: 'border-l-(--badge-blue)' },
  success: { icon: CircleCheck, accent: 'border-l-(--brand-default)' },
  warn: { icon: AlertTriangle, accent: 'border-l-(--warning-default)' },
  error: { icon: CircleAlert, accent: 'border-l-(--destructive-default)' },
};

export function Callout({
  variant = 'note',
  children,
}: {
  variant?: CalloutVariant;
  children?: React.ReactNode;
}) {
  const { icon: Icon, accent } = VARIANT[variant];
  return (
    <div
      className={cn(
        'not-prose bg-surface-100 text-foreground-light my-3 flex gap-2.5 rounded-(--radius-md) border border-l-2 border-(--border-muted) px-3 py-2.5 text-[14px] [&>div>*:first-child]:mt-0 [&>div>*:last-child]:mb-0',
        accent,
      )}
    >
      <Icon className="text-foreground-lighter mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
