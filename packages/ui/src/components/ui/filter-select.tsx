'use client';

import * as React from 'react';

import { cn } from '../../utils';
import { Badge } from './badge';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

/**
 * A multi-select filter: one trigger that names the dimension, a popover of
 * checkboxes, and an Apply that commits them together.
 *
 * Apply rather than filter-as-you-tick: choosing three of five values would
 * otherwise re-filter the list twice on the way to what the person meant, and
 * each pass moves the rows under them.
 */

export type FilterSelectOption<V extends string> = {
  value: V;
  label: string;
  /** Shown beside the option, for how many rows it would match. */
  count?: number;
};

export type FilterSelectProps<V extends string> = {
  /** The dimension being filtered, shown alone when nothing is selected. */
  label: string;
  options: readonly FilterSelectOption<V>[];
  /** The applied values. Empty means no filter: every value passes. */
  value: readonly V[];
  onChange: (next: V[]) => void;
  className?: string;
  /** Test hook for the trigger. */
  testid?: string;
};

function ChevronDown({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 12"
      className={cn('size-3 shrink-0 transition-transform', open && 'rotate-180')}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 4.75 6 7.75l3-3" />
    </svg>
  );
}

export function FilterSelect<V extends string>({
  label,
  options,
  value,
  onChange,
  className,
  testid,
}: FilterSelectProps<V>) {
  const [open, setOpen] = React.useState(false);
  // What the checkboxes show while the popover is open. Seeded from the applied
  // set each time it opens, so closing without applying changes nothing.
  const [draft, setDraft] = React.useState<V[]>([...value]);

  React.useEffect(() => {
    if (open) setDraft([...value]);
  }, [open, value]);

  const toggle = (v: V) =>
    setDraft((prev) => (prev.includes(v) ? prev.filter((x) => x !== v) : [...prev, v]));

  const apply = () => {
    // Keep the caller's option order rather than click order, so the trigger's
    // badges read the same whatever sequence they were ticked in.
    onChange(options.filter((o) => draft.includes(o.value)).map((o) => o.value));
    setOpen(false);
  };

  // Clear is its own commit: it drops the filter and closes, rather than
  // emptying the checkboxes and waiting for an Apply that says the same thing.
  const clear = () => {
    setDraft([]);
    onChange([]);
    setOpen(false);
  };

  const applied = options.filter((o) => value.includes(o.value));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={testid}
          data-active={applied.length > 0}
          className={cn(
            'text-2xs border-default flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold transition-colors',
            applied.length > 0
              ? 'bg-surface-100 text-foreground'
              : 'bg-surface-100 text-foreground-light hover:bg-overlay-hover',
            className,
          )}
        >
          <span>
            {label}
            {applied.length > 0 ? ':' : null}
          </span>
          {applied.map((o) => (
            <Badge key={o.value} variant="default" size="sm">
              {o.label}
            </Badge>
          ))}
          <ChevronDown open={open} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-0">
        <div className="flex flex-col gap-2 p-2">
          {options.map((o) => {
            const id = `filter-${label}-${o.value}`;
            return (
              <label
                key={o.value}
                htmlFor={id}
                className="hover:bg-overlay-hover flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm"
              >
                <Checkbox
                  id={id}
                  checked={draft.includes(o.value)}
                  onCheckedChange={() => toggle(o.value)}
                />
                <span className="flex-1 truncate">{o.label}</span>
                {o.count != null ? (
                  <span className="text-foreground-lighter text-xs tabular-nums">{o.count}</span>
                ) : null}
              </label>
            );
          })}
        </div>
        <div className="border-default flex items-center justify-between gap-2 border-t p-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            // Live while anything is ticked OR anything is applied: unticking
            // every box leaves a filter still in force until something commits.
            disabled={draft.length === 0 && value.length === 0}
            onClick={clear}
          >
            Clear
          </Button>
          <Button type="button" size="sm" onClick={apply}>
            Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
