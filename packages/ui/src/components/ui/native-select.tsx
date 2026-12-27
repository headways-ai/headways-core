import * as React from 'react';
import { ChevronDownIcon } from 'lucide-react';

import { cn } from '../../utils';
import {
  controlHeight,
  controlInputText,
  controlPaddingLeft,
  DEFAULT_CONTROL_SIZE,
  touchTargetClasses,
  type ControlSize,
  type TouchTarget,
} from './control-size';

/**
 * A styled `<select>` for uncontrolled forms. The browser draws its own picker
 * arrow at the border-box edge where `padding-right` can't move it, so this
 * renders the chevron itself and reserves room for it.
 */

/** Chevron-side reserve per rung; left padding comes from the shared ladder. */
const selectPaddingRight: Record<ControlSize, string> = {
  xs: 'pr-5',
  sm: 'pr-7',
  md: 'pr-7',
  lg: 'pr-8',
  xl: 'pr-8',
  '2xl': 'pr-9',
};

const chevronInset: Record<ControlSize, string> = {
  xs: 'right-1.5',
  sm: 'right-2',
  md: 'right-2',
  lg: 'right-2.5',
  xl: 'right-2.5',
  '2xl': 'right-3',
};

/** A 16px glyph crowds the border in a 24px box, so the small rungs drop to 12px. */
const chevronSize: Record<ControlSize, string> = {
  xs: 'size-3',
  sm: 'size-3',
  md: 'size-4',
  lg: 'size-4',
  xl: 'size-4',
  '2xl': 'size-4',
};

const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  Omit<React.ComponentProps<'select'>, 'size'> & {
    /** Rung on the shared control ladder, shadowing the native `size` attribute. */
    size?: ControlSize;
    /** 44px minimum hit area on mobile, back to the rung height from `sm` up. */
    touchTarget?: TouchTarget;
    /** Layout classes for the wrapper. Width goes here. */
    className?: string;
    /** Escape hatch for the `<select>` itself. Rarely needed. */
    selectClassName?: string;
  }
>(function NativeSelect(
  {
    className,
    selectClassName,
    size = DEFAULT_CONTROL_SIZE,
    touchTarget = false,
    children,
    ...props
  },
  ref,
) {
  return (
    <span className={cn('relative inline-flex items-center', className)}>
      <select
        ref={ref}
        data-slot="native-select"
        data-size={size}
        className={cn(
          'bg-card dark:bg-input/30 text-foreground w-full appearance-none rounded-md border border-[var(--border-default)] transition-[color,border-color] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
          controlHeight[size],
          controlInputText[size],
          controlPaddingLeft[size],
          selectPaddingRight[size],
          'hover:border-[var(--border-control-hover)] focus-visible:border-[var(--border-control-focus)] focus-visible:ring-0',
          'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
          touchTargetClasses(touchTarget),
          selectClassName,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon
        aria-hidden
        className={cn(
          'text-muted-foreground pointer-events-none absolute',
          chevronSize[size],
          chevronInset[size],
        )}
      />
    </span>
  );
});

export { NativeSelect };
