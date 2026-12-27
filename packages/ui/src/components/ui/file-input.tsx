'use client';

import * as React from 'react';

import { cn } from '../../utils';

/**
 * FileInput — styled wrapper over a native file input.
 *
 * The native `type="file"` control can't be restyled past its OS button, so we
 * hide it and drive a label-as-field: a small "Choose file:" button on the left
 * and the selected filename on the right. With no selection it shows muted,
 * italic placeholder text matching the rest of the form controls.
 */
function FileInput({ className, onChange, ...props }: Omit<React.ComponentProps<'input'>, 'type'>) {
  const [fileName, setFileName] = React.useState<string | null>(null);

  return (
    <label
      data-slot="file-input"
      className={cn(
        'bg-card dark:bg-input/30 flex h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border border-[var(--border-default)] py-1 pr-3 pl-1 text-sm transition-[color,border-color]',
        'focus-within:border-[var(--border-control-focus)] hover:border-[var(--border-control-hover)]',
        'has-[:disabled]:pointer-events-none has-[:disabled]:opacity-50',
        className,
      )}
    >
      <span className="bg-secondary text-secondary-foreground hover:bg-secondary/80 border-border inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-xs font-bold transition-colors">
        Choose file:
      </span>
      <span
        className={cn(
          'min-w-0 truncate',
          fileName ? 'text-foreground' : 'text-muted-foreground italic',
        )}
      >
        {fileName ?? 'No file chosen'}
      </span>
      <input
        type="file"
        className="sr-only"
        onChange={(e) => {
          setFileName(e.target.files?.[0]?.name ?? null);
          onChange?.(e);
        }}
        {...props}
      />
    </label>
  );
}

export { FileInput };
