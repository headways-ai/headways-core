import * as React from 'react';

import { cn } from '../../utils';
import {
  controlHeight,
  controlInputText,
  DEFAULT_CONTROL_SIZE,
  touchTargetClasses,
  type ControlSize,
  type TouchTarget,
} from './control-size';

/** Horizontal padding per rung. Height and text come from the shared ladder. */
const inputPadding: Record<ControlSize, string> = {
  xs: 'px-2',
  sm: 'px-2.5',
  md: 'px-2.5',
  lg: 'px-3',
  xl: 'px-3',
  '2xl': 'px-4',
};

function Input({
  className,
  type,
  size = DEFAULT_CONTROL_SIZE,
  touchTarget = false,
  ...props
}: Omit<React.ComponentProps<'input'>, 'size'> & {
  /** Rung on the shared control ladder — same height as a Button of this size. */
  size?: ControlSize;
  /** 44px minimum hit area on mobile, back to the rung height from `sm` up. */
  touchTarget?: TouchTarget;
}) {
  return (
    <input
      type={type}
      data-slot="input"
      data-size={size}
      autoComplete="off"
      className={cn(
        'selection:bg-primary selection:text-primary-foreground file:text-foreground bg-card dark:bg-input/30 placeholder:text-muted-foreground w-full min-w-0 rounded-md border border-[var(--border-default)] transition-[color,border-color] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-semibold placeholder:italic disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
        controlHeight[size],
        controlInputText[size],
        inputPadding[size],
        'hover:border-[var(--border-control-hover)] focus-visible:border-[var(--border-control-focus)] focus-visible:ring-0',
        'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
        touchTargetClasses(touchTarget),
        className,
      )}
      {...props}
    />
  );
}

export { Input };
