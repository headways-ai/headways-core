import * as React from 'react';

import { cn } from '../../utils';

interface PageActionBarProps extends React.HTMLAttributes<HTMLDivElement> {
  children?: React.ReactNode;
}

export function PageActionBar({ children, className, ...props }: PageActionBarProps) {
  return (
    <div
      data-slot="page-action-bar"
      className={cn(
        'border-border bg-surface-75 sticky top-0 z-10 flex h-topbar w-full shrink-0 items-center justify-between border-b px-6',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
