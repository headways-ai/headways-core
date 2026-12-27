import * as React from 'react';

import { cn } from '../../utils';
import { Button } from './button';

interface EmptyStateProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: {
    label: string;
    /** Renders the action as an anchor (real href: cmd/middle-click, copy link). */
    to?: string;
    onClick?: () => void;
    icon?: React.ComponentType<{ className?: string }>;
    /** Renders the action disabled with a hover tooltip explaining why. */
    disabled?: boolean;
    /** Hover explanation, surfaced when `disabled`. */
    tooltip?: string;
  };
  className?: string;
}

function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'border-border flex flex-col items-center gap-4 rounded-lg border border-dashed p-12 text-center',
        className,
      )}
    >
      <div className="bg-surface-200 flex h-12 w-12 items-center justify-center rounded-full">
        <Icon className="text-foreground-lighter h-6 w-6" />
      </div>
      <div className="space-y-1">
        <p className="text-foreground text-sm font-semibold">{title}</p>
        <p className="text-foreground-lighter max-w-xs text-xs leading-relaxed">{description}</p>
      </div>
      {action ? (
        action.to ? (
          <Button variant="outline" size="sm" asChild>
            <a href={action.to}>{action.label}</a>
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={action.onClick}
            // `disabled` + `tooltip` together render an aria-disabled button whose
            // hover tooltip still fires (the Button primitive handles the
            // pointer-events workaround); used to explain why an action is gated.
            disabled={action.disabled}
            tooltip={action.disabled ? action.tooltip : undefined}
          >
            {action.icon ? <action.icon aria-hidden="true" /> : null}
            {action.label}
          </Button>
        )
      ) : null}
    </div>
  );
}

export { EmptyState };
export type { EmptyStateProps };
