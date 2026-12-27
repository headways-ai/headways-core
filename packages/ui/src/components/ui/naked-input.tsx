'use client';

import * as React from 'react';

import { cn } from '../../utils';

interface NakedInputProps {
  value: string;
  onChange: (value: string) => void;
  onSave: (value: string) => void;
  onCancel: () => void;
  /** `lg` matches the page action-bar title (text-base semibold). */
  size?: 'default' | 'lg';
  className?: string;
  inputClassName?: string;
  ariaLabel?: string;
}

const sizeClasses: Record<NonNullable<NakedInputProps['size']>, string> = {
  default: '',
  lg: 'text-base font-semibold',
};

/**
 * A borderless inline-edit input that auto-sizes to its content.
 * Uses a hidden sizer span to match the width of the text exactly.
 * Saves on blur or Enter (Tab saves through blur). Cancels on Escape.
 * Cursor is placed at the end of text on mount.
 */
const NakedInput = React.forwardRef<HTMLInputElement, NakedInputProps>(
  (
    { value, onChange, onSave, onCancel, size = 'default', className, inputClassName, ariaLabel },
    ref,
  ) => {
    const innerRef = React.useRef<HTMLInputElement>(null);
    const sizerRef = React.useRef<HTMLSpanElement>(null);
    const [width, setWidth] = React.useState<number>(0);

    React.useImperativeHandle(ref, () => innerRef.current as HTMLInputElement);

    React.useEffect(() => {
      const el = innerRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, []);

    React.useLayoutEffect(() => {
      if (sizerRef.current) {
        setWidth(sizerRef.current.scrollWidth + 2);
      }
    }, [value]);

    return (
      <span data-slot="naked-input" className={cn('relative inline-flex items-center', className)}>
        <span
          ref={sizerRef}
          aria-hidden
          className={cn(
            'pointer-events-none invisible absolute whitespace-pre',
            sizeClasses[size],
            inputClassName,
          )}
        >
          {value || ' '}
        </span>
        <input
          ref={innerRef}
          value={value}
          autoComplete="off"
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => onSave(value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onSave(value);
            }
            if (e.key === 'Escape') {
              onCancel();
            }
          }}
          style={{ width: width > 0 ? width : undefined }}
          className={cn('bg-transparent outline-none', sizeClasses[size], inputClassName)}
        />
      </span>
    );
  },
);
NakedInput.displayName = 'NakedInput';

export { NakedInput };
export type { NakedInputProps };
