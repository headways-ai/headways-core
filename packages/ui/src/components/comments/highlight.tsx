'use client';

import * as React from 'react';

import { cn } from '../../utils';

/** Zone-relative pixel box for one visual line of an anchored passage. */
export type CommentRect = { top: number; left: number; width: number; height: number };

/**
 * Which colour a commented passage is marked in.
 *
 * `selection` marks it the way the surface marks selected text, so a
 * commented passage and a selected one read as the same kind of mark. Reading
 * surfaces (knowledge base pages) use it.
 *
 * `review` marks it in amber on paper and brand lime in dark mode. Diffs use
 * it because added and removed lines already spend green and red.
 */
export type CommentHighlightTone = 'review' | 'selection';

/** Highlight states. `composing` is the stronger tint under an open composer. */
export type CommentHighlightState = 'default' | 'open' | 'composing' | 'resolved';

const TONES: Record<CommentHighlightTone, { base: string; composing: string }> = {
  review: {
    base: 'border-warning bg-warning/30 dark:border-brand-default dark:bg-brand-default/30 border-b-2',
    composing:
      'border-warning bg-warning/45 dark:border-brand-default dark:bg-brand-default/40 border-b-2',
  },
  selection: { base: 'bg-brand/30', composing: 'bg-brand/45' },
};

/** Class the pulse keyframes and the reduced-motion override both key on. */
export const COMMENT_HIGHLIGHT_PULSE_CLASS = 'comment-highlight-pulse';

/**
 * Classes for a highlight in one tone and state. Exported for surfaces that
 * paint their own marks (a sandboxed frame painting through the Custom
 * Highlight API, a test asserting a tint) and cannot mount the component.
 */
export function commentHighlightClass({
  tone = 'selection',
  state = 'default',
  pulse = false,
  solid = false,
}: {
  tone?: CommentHighlightTone;
  state?: CommentHighlightState;
  pulse?: boolean;
  /** The open thread's range is painted solid, so this mark drops its tint. */
  solid?: boolean;
} = {}): string {
  const palette = TONES[tone];
  return cn(
    'absolute p-0',
    // A mark gives up its tint when the range beneath it is being painted
    // solid: two fills would stack and muddy the colour.
    (state === 'open' || state === 'composing') && solid
      ? 'bg-transparent'
      : state === 'composing'
        ? palette.composing
        : palette.base,
    // The open thread's own mark sits above its neighbours and carries a ring,
    // so a click reads as "this mark and that card are the same thing". A
    // painted range says that by itself, and the ring would trace a box taller
    // than the paint: white between the two, and two pixels of the gap the
    // card keeps off the passage.
    state === 'open' && !solid && 'ring-ring z-[3] ring-2',
    state === 'open' && solid && 'z-[3]',
    state === 'resolved' && 'opacity-50',
    pulse ? `${COMMENT_HIGHLIGHT_PULSE_CLASS} z-[3]` : state === 'open' ? undefined : 'z-[1]',
  );
}

/**
 * Registry name for the open thread's passage.
 *
 * The overlay marks cannot paint this state: they sit above the text, so a
 * solid fill would hide the passage it is pointing at. The Custom Highlight
 * API paints a live range instead, which is the one way to set both a fill
 * and a text colour without touching the DOM the anchors are resolved
 * against.
 */
export const COMMENT_ACTIVE_HIGHLIGHT = 'comment-active';

/**
 * The passage a new comment is being written about. A separate registry name
 * from the open thread's: the two are different components' business, and
 * sharing one key would let either clear the other's paint on unmount.
 */
export const COMMENT_COMPOSING_HIGHLIGHT = 'comment-composing';

/** Whether this browser can paint a range. Older ones keep the tinted mark. */
export function supportsCommentRangeHighlight(): boolean {
  return typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight !== 'undefined';
}

/**
 * The open thread's passage, filled with the same colour the composer's focus
 * ring uses and with text that reads on it. Mount once per surface that opens
 * threads.
 */
export function CommentActiveHighlightStyles() {
  return (
    <style>{`::highlight(${COMMENT_ACTIVE_HIGHLIGHT}), ::highlight(${COMMENT_COMPOSING_HIGHLIGHT}) {
  background-color: var(--primary);
  color: var(--primary-foreground);
}`}</style>
  );
}

/**
 * Paint `ranges` under `name`, and stop painting when they go. Ranges belong
 * to the surface, which resolves them from its own anchors or its selection.
 */
export function useCommentRangeHighlight(
  name: string,
  ranges: readonly Range[] | null | undefined,
) {
  React.useEffect(() => {
    if (!ranges?.length || !supportsCommentRangeHighlight()) return;
    CSS.highlights.set(name, new Highlight(...ranges));
    return () => {
      CSS.highlights.delete(name);
    };
  }, [name, ranges]);
}

/** The open thread's passage. */
export function useCommentActiveHighlight(ranges: readonly Range[] | null | undefined) {
  useCommentRangeHighlight(COMMENT_ACTIVE_HIGHLIGHT, ranges);
}

/** The passage a new comment is being written about. */
export function useCommentComposingHighlight(ranges: readonly Range[] | null | undefined) {
  useCommentRangeHighlight(COMMENT_COMPOSING_HIGHLIGHT, ranges);
}

/**
 * One line of a commented passage, positioned over the text it marks.
 *
 * A passage spans one rect per visual line, so a thread renders as many of
 * these as the anchor has lines. Interactive by default: the mark is the
 * control that opens its thread. Pass `interactive={false}` on read-only
 * surfaces, where the mark is a marker and not a button.
 */
export function CommentHighlight({
  rect,
  tone = 'selection',
  state = 'default',
  pulse = false,
  solid = false,
  interactive = true,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'style'> & {
  rect: CommentRect;
  tone?: CommentHighlightTone;
  state?: CommentHighlightState;
  /** Draw attention after a deep link lands on this thread. */
  pulse?: boolean;
  /** The open thread's range is painted solid, so this mark drops its tint. */
  solid?: boolean;
  interactive?: boolean;
}) {
  const style: React.CSSProperties = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    // The extra pixel keeps the underline clear of the glyph baseline.
    height: rect.height + 1,
  };
  const classes = cn(commentHighlightClass({ tone, state, pulse, solid }), className);
  if (!interactive) {
    const { type: _type, disabled: _disabled, onClick: _onClick, ...rest } = props;
    return (
      <span
        aria-hidden
        data-slot="comment-highlight"
        data-state={state}
        className={classes}
        style={style}
        {...(rest as React.ComponentProps<'span'>)}
      />
    );
  }
  return (
    <button
      type="button"
      // A mark has no text of its own, so without this a consumer that forgets
      // a label ships a nameless control. Surfaces pass the quoted passage.
      aria-label="Open comment thread"
      data-slot="comment-highlight"
      data-state={state}
      className={cn(
        classes,
        'focus-visible:ring-ring cursor-pointer focus-visible:ring-2 focus-visible:outline-none',
      )}
      style={style}
      {...props}
    />
  );
}

/**
 * Keyframes for the deep-link pulse. Under reduced motion the animation is
 * dropped and the mark keeps its tone: the pulsing mark is already raised
 * above its neighbours, and anything painted over it would hide the passage
 * it exists to point at. Mount once per surface that pulses a highlight; the
 * rule set is scoped to the pulse class.
 */
export function CommentHighlightKeyframes() {
  return (
    <style>{`@keyframes comment-highlight-pulse {
  0% { opacity: 1; }
  25% { opacity: 0.4; }
  50% { opacity: 1; }
  75% { opacity: 0.4; }
  100% { opacity: 1; }
}
.${COMMENT_HIGHLIGHT_PULSE_CLASS} {
  animation: comment-highlight-pulse 1.5s ease-out;
}
@media (prefers-reduced-motion: reduce) {
  .${COMMENT_HIGHLIGHT_PULSE_CLASS} {
    animation: none !important;
  }
}`}</style>
  );
}
