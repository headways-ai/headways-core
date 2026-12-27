'use client';

import * as React from 'react';

import { cn } from '../../utils';

/** Where the pill sits: viewport coordinates, from the selection's rect. */
export type SelectionActionsPosition = { x: number; y: number };

const SoloContext = React.createContext(false);

/**
 * Gap between the selected text and the pill. A lone action does not need it:
 * its chip is already inset inside the 44px hit target.
 */
const SELECTION_GAP_PX = 4;

/**
 * Width the pill occupies, for clamping its position at the viewport edge:
 * a 32px slot per action plus the dividers and the gap, or the 44px hit
 * target when one action is on its own.
 */
export function selectionActionsWidth(actions: number): number {
  return actions > 1 ? actions * 32 + (actions - 1) * 4 + SELECTION_GAP_PX : 44;
}

/** The hit target the pill is laid out in, which is the minimum touch size. */
const SELECTION_TARGET_PX = 44;
/** How far the visible chip is inset inside that target, top and bottom. */
const SELECTION_CHIP_INSET_PX = 8;

/**
 * The pill's visible chip, in the anchor's own coordinates: `left` and `right`
 * measured from `position.x`, and the height it paints.
 *
 * The chip is not the group. The group is a 44px touch target centred on the
 * anchor, and the chip is inset inside it, so anything placed against what the
 * reader can actually see has to measure the chip. Kept beside the markup it
 * describes, since that is the only thing that can invalidate it.
 */
export function selectionChipBox(actions: number): {
  left: number;
  right: number;
  height: number;
} {
  const height = SELECTION_TARGET_PX - SELECTION_CHIP_INSET_PX * 2;
  // A lone action fills the target, and its chip insets from both edges.
  if (actions <= 1) {
    return {
      left: SELECTION_CHIP_INSET_PX,
      right: SELECTION_TARGET_PX - SELECTION_CHIP_INSET_PX,
      height,
    };
  }
  // Otherwise the group is its left padding plus a 32px slot per action with
  // a hairline divider between them, and the chip runs to its right edge.
  return {
    left: SELECTION_GAP_PX,
    right: SELECTION_GAP_PX + actions * 32 + (actions - 1),
    height,
  };
}

/**
 * The pill's chip box, given where the passage's right edge sits and the
 * middle of its last line of words. Measured off the chip the reader can
 * see, not the touch target around it, which paints nothing.
 */
export function selectionPillBox(
  edge: number,
  lastRowMid: number,
  actions: number,
): { left: number; right: number; bottom: number } {
  const chip = selectionChipBox(actions);
  return {
    left: edge + chip.left,
    right: edge + chip.right,
    bottom: lastRowMid + chip.height / 2,
  };
}

/**
 * The pill that appears beside selected text, holding what can be done with
 * the selection: comment on it, edit its source.
 *
 * A compact visual chip inside a 44px-tall hit area, which is the minimum
 * touch target. Actions are separated by a hairline divider, and a lone
 * action widens to fill the target. Position is viewport-fixed and recomputed
 * by the owner per scroll frame, so the pill stays locked to the text.
 */
export function SelectionActions({
  position,
  label = 'Selection actions',
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'style' | 'children'> & {
  position: SelectionActionsPosition;
  label?: string;
  children?: React.ReactNode;
}) {
  const actions = React.Children.toArray(children).filter(Boolean);
  if (actions.length === 0) return null;
  const solo = actions.length === 1;
  return (
    <SoloContext.Provider value={solo}>
      <div
        role="group"
        aria-label={label}
        data-slot="selection-actions"
        // The gap is padding rather than an offset, so the chip's `inset-x-0`
        // resolves to the padding box and the actions move with it.
        className={cn('fixed z-50 flex items-center', !solo && 'pl-1', className)}
        // Centred on the selection's vertical midpoint.
        style={{ left: position.x, top: position.y - 22 }}
        {...props}
      >
        <span
          aria-hidden
          className={cn(
            'bg-primary pointer-events-none absolute top-2 bottom-2 rounded-md shadow-sm',
            // An absolute child's `left: 0` is the padding box, which includes
            // the group's padding, so the gap is set on the chip as well.
            solo ? 'inset-x-2' : 'right-0 left-1',
          )}
        />
        {actions.map((action, i) => (
          <React.Fragment key={i}>
            {i > 0 ? (
              <span aria-hidden className="bg-primary-foreground/30 relative h-4 w-px" />
            ) : null}
            {action}
          </React.Fragment>
        ))}
      </div>
    </SoloContext.Provider>
  );
}

/**
 * One action in the pill: an icon with an accessible name.
 *
 * `onMouseDown` prevents default so the selection survives the press (no
 * focus steal), while the action itself runs on click, which keeps keyboard
 * activation working the same way.
 */
export function SelectionAction({
  label,
  className,
  children,
  onMouseDown,
  ...props
}: React.ComponentProps<'button'> & { label: string }) {
  const solo = React.useContext(SoloContext);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-slot="selection-action"
      onMouseDown={(e) => {
        e.preventDefault();
        onMouseDown?.(e);
      }}
      className={cn(
        'group text-primary-foreground relative flex h-11 items-center justify-center focus-visible:outline-none',
        solo ? 'w-11' : 'w-8',
        className,
      )}
      {...props}
    >
      <span className="group-hover:bg-primary-foreground/10 group-focus-visible:ring-primary-foreground flex size-7 items-center justify-center rounded-md group-focus-visible:ring-2 group-focus-visible:ring-inset">
        {children}
      </span>
    </button>
  );
}
