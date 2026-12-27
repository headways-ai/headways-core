import * as React from 'react';

import { cn } from '../../utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      autoComplete="off"
      className={cn(
        'aria-invalid:border-destructive aria-invalid:ring-destructive/20 bg-card dark:bg-input/30 dark:aria-invalid:ring-destructive/40 placeholder:text-muted-foreground flex field-sizing-content min-h-20 w-full rounded-md border border-[var(--border-default)] px-3 py-2 text-base transition-[color,border-color] outline-none placeholder:italic hover:border-[var(--border-control-hover)] focus-visible:border-[var(--border-control-focus)] focus-visible:ring-0 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
