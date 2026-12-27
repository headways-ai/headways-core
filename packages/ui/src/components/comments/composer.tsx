'use client';

import * as React from 'react';
import { ArrowUp, AtSign } from 'lucide-react';

import { cn } from '../../utils';
import { Button } from '../ui/button';

/** Tallest the box grows before it scrolls instead, about ten lines. */
const MAX_HEIGHT_PX = 240;

/**
 * The box someone writes a comment in: one line that grows with the text,
 * with its actions inside it on the right.
 *
 * Used for a new thread and for a reply, and the labels say which. Send stays
 * disabled until there is something to send, so an empty comment cannot be
 * posted. Escape cancels and Cmd or Ctrl with Enter submits, in every surface
 * that mounts this; an owner's `onKeyDown` runs first and can take either key
 * for itself by calling `preventDefault` (a mention picker claims Escape to
 * close itself). There is no Cancel button: the box is the whole control, and
 * a surface that opens one closes it on Escape or a click outside.
 *
 * `leading` holds anything that belongs left of the actions; `picker` holds a
 * mention picker, which overflows the box and is positioned against it.
 */
export function CommentComposer({
  value,
  onValueChange,
  onSubmit,
  onCancel,
  onMention,
  submitLabel = 'Comment',
  placeholder = 'Add a comment…',
  autoFocus = true,
  textareaRef,
  onKeyDown,
  textareaProps,
  leading,
  picker,
  label,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'onSubmit' | 'onKeyDown'> & {
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  /** Start a mention. Omit and the @ button is not rendered. */
  onMention?: () => void;
  /** Names the send button, since it carries an icon rather than words. */
  submitLabel?: string;
  placeholder?: string;
  autoFocus?: boolean;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Extra textarea attributes, e.g. the combobox wiring for a picker. */
  textareaProps?: React.ComponentProps<'textarea'>;
  /** Thread-level action, left of the send button. */
  leading?: React.ReactNode;
  /** Mention picker, rendered inside the box's positioned wrapper. */
  picker?: React.ReactNode;
  /** Accessible name for the box. The placeholder is gone after one keystroke. */
  label?: string;
}) {
  const fallbackRef = React.useRef<HTMLTextAreaElement | null>(null);
  const ref = textareaRef ?? fallbackRef;
  // Focus without scrolling. The composer opens beside the text someone is
  // reading, often far down a long page: letting the browser bring the
  // textarea into view would drag the passage they are commenting on away.
  React.useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus, ref]);
  // Grow with the text. `field-sizing: content` would do this in CSS but is
  // not in every browser we ship to, and the box has to be right on the first
  // paint of a draft the surface restored.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, [value, ref]);
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onSubmit();
    }
  };
  const empty = !value.trim();
  return (
    <div
      data-slot="comment-composer"
      className={cn(
        'bg-card relative flex w-full flex-col gap-1 rounded-lg border border-[var(--border-default)] px-3 py-2 transition-[border-color] focus-within:border-[var(--border-control-focus)]',
        className,
      )}
      {...props}
    >
      <textarea
        ref={ref}
        rows={1}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onKeyDown={handleKeyDown}
        aria-label={label ?? submitLabel}
        placeholder={placeholder}
        autoComplete="off"
        className="text-foreground placeholder:text-foreground-muted w-full resize-none bg-transparent text-sm leading-5 outline-none placeholder:italic"
        style={{ maxHeight: MAX_HEIGHT_PX }}
        {...textareaProps}
      />
      {picker}
      <div className="flex items-center gap-1">
        {leading}
        <div className="ml-auto flex items-center gap-1">
          {onMention ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Mention someone"
              onClick={onMention}
            >
              <AtSign />
            </Button>
          ) : null}
          <Button
            type="button"
            // Neutral until there is something to send, so the filled
            // button reads as the one action the box is waiting on.
            variant={empty ? 'secondary' : 'primary'}
            size="icon-xs"
            className="size-7 rounded-full"
            disabled={empty}
            aria-label={submitLabel}
            onClick={onSubmit}
          >
            <ArrowUp />
          </Button>
        </div>
      </div>
    </div>
  );
}
