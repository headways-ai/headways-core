'use client';

import * as React from 'react';

import { cn } from '../../utils';
import { usePrefersReducedMotion } from '../../use-prefers-reduced-motion';
import type { CommentRect } from './highlight';
import { HOVER_TRAVEL_PX } from './thread-card';

/**
 * Geometry the comment rail and the reading column agree on. A surface that
 * hosts comments sizes its reading column from these numbers, so the rail
 * always has somewhere to sit.
 */
export const COMMENT_RAIL = {
  /** Widest a reading column gets, comments or no comments. */
  zoneWidth: 800,
  /** Narrowest the column may be squeezed to while the rail is open, about 55
   *  characters. Below this the rail does not open at all: text that cannot be
   *  read cannot be commented on. */
  contentMin: 380,
  /** The column's own right padding (`px-6`). */
  zoneRightPadding: 24,
  /** Gap between the reading column and the rail when the two are squeezed
   *  together, and the padding the column keeps from the container's edges. */
  contentGap: 24,
  /** Page padding the rail must stay inside at the viewport edge. */
  pageRightPadding: 24,
  minWidth: 180,
  maxWidth: 360,
  /** Vertical gap between stacked cards. */
  gap: 8,
  /**
   * First-paint height estimates, used only until each card reports its real
   * height. Close enough that the stack does not visibly resettle.
   */
  estimatedHeight: { collapsed: 88, expanded: 280, composer: 180 },
} as const;

/**
 * Fallback `left` for rail items, in the reading column's coordinates: the
 * column's right edge, whose own padding supplies the gap to the text.
 * Surfaces that lay out a drawer pass `layout.railLeft` instead.
 */
export const COMMENT_RAIL_LEFT_CSS = '100%';

/**
 * How a drawer of comments sits beside the page.
 *
 * `push` gives the drawer its own width: the page's outer container gets
 * narrower and the reading column re-centres inside what is left, keeping its
 * own width until the edges push it in. Reading columns and diff reviews ask
 * for it, and fall back to `overlay` on a window too narrow to spare the
 * width, so a thread stays readable rather than disappearing.
 *
 * `overlay` floats the drawer over the page instead. Knowledge base HTML
 * pages use it: they are authored much wider than a reading column, and
 * taking width from them would reflow tables and diagrams every time someone
 * opened the comments.
 */
export type CommentDrawerMode = 'push' | 'overlay';

/** How a surface divides its width between the text and the comment rail. */
export type CommentLayout = {
  /** Max width for the inner container that holds the page. */
  contentWidth: number;
  /** Left offset for that container, inside the container's own padding. In
   *  `push` mode the column re-centres in the space the drawer leaves; in
   *  `overlay` mode it is 0 and the surface centres its own inner container. */
  contentOffset: number;
  /** Width of the rail, 0 when it is not open or cannot fit. */
  railWidth: number;
  /** The rail's left edge, in the coordinates of the element the rail is
   *  rendered inside. The rail is pinned to the container's right edge. */
  railLeft: number;
  /** There is room for a rail here. Surfaces gate their comment controls on
   *  it, so nothing opens a thread that would have nowhere to go. */
  railFits: boolean;
  mode: CommentDrawerMode;
};

/**
 * Split a container between the page and the drawer of comments.
 *
 * The rail is pinned to the container's right edge either way. What differs
 * is whether the page gives up width for it: see `CommentDrawerMode`. In
 * `push` mode the reading column keeps its full width and only re-centres,
 * so opening comments never reflows the text; it narrows only once the
 * drawer and the column together outgrow the container, and then it keeps
 * `contentGap` clear on each side. Narrower still, the drawer stops taking
 * width and overlays instead. `railFits` is false only where no drawer fits
 * at all.
 */
export function commentLayout({
  containerWidth,
  open,
  mode = 'push',
  contentMax = COMMENT_RAIL.zoneWidth,
}: {
  containerWidth: number;
  open: boolean;
  mode?: CommentDrawerMode;
  /** Widest the page's inner container gets. Defaults to a reading column. */
  contentMax?: number;
}): CommentLayout {
  const { contentMin, contentGap, minWidth, maxWidth, pageRightPadding } = COMMENT_RAIL;
  const available = Math.max(0, containerWidth - pageRightPadding * 2);
  // A drawer needs its own minimum width somewhere. Below that there is no
  // room for one at all and the surface drops its comment controls.
  const railFits = available >= minWidth;
  const spare = available - contentMin - contentGap;
  // Pushing needs room for readable text beside the drawer. Where there is
  // none, the drawer floats over the page rather than refusing to open:
  // a narrow window still has to be able to read and answer a thread.
  const effective: CommentDrawerMode = mode === 'overlay' || spare < minWidth ? 'overlay' : 'push';
  const railWidth =
    railFits && open ? Math.min(maxWidth, effective === 'overlay' ? available : spare) : 0;
  // The page's outer container: everything the drawer is not using. An
  // overlaid drawer uses none of it.
  const outer =
    effective === 'overlay' ? available : available - railWidth - (railWidth ? contentGap : 0);
  const contentWidth = Math.min(contentMax, outer);
  const contentOffset =
    effective === 'overlay' ? 0 : Math.max(0, Math.round((outer - contentWidth) / 2));
  return {
    contentWidth,
    contentOffset,
    railWidth,
    railLeft: available - railWidth - contentOffset,
    railFits,
    mode: effective,
  };
}

/**
 * What a comment surface lets the reader do.
 *
 * `readOnlyHere` covers the writes on a thread: the composer, resolve, edit,
 * delete, react. `canOpenThread` is separate, because opening a thread is how
 * a reader records their own state: it marks the thread read and brings Mark
 * as unread and Mute replies within reach. A reader who cannot write still
 * opens threads wherever the surface has that state to record.
 */
export function commentSurfaceGates({
  readOnly,
  railFits,
  perReaderState,
}: {
  readOnly: boolean;
  /** No rail means nowhere to put a thread, so nothing opens. */
  railFits: boolean;
  /** The surface records read receipts or mutes for the reader. */
  perReaderState: boolean;
}): { readOnlyHere: boolean; canOpenThread: boolean } {
  return {
    readOnlyHere: readOnly || !railFits,
    canOpenThread: railFits && (!readOnly || perReaderState),
  };
}

/**
 * Track a container and split it with `commentLayout`. The container is the
 * area the reading column lives in, not the viewport: sidebars take their
 * share before comments get a say.
 */
export function useCommentLayout(
  container: HTMLElement | null,
  open: boolean,
  { mode, contentMax }: { mode?: CommentDrawerMode; contentMax?: number } = {},
): CommentLayout {
  const [width, setWidth] = React.useState(0);
  React.useEffect(() => {
    if (!container) return;
    const measure = () => setWidth(container.clientWidth);
    measure();
    // jsdom has no ResizeObserver and no layout to observe; the measurement
    // above already gave it the zero width it will keep.
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    return () => ro.disconnect();
  }, [container]);
  return React.useMemo(
    () => commentLayout({ containerWidth: width, open, mode, contentMax }),
    [width, open, mode, contentMax],
  );
}

/**
 * A viewport rect (from `getClientRects`) in the reading column's
 * coordinates, which is what highlights and rail items are positioned in.
 */
export function toCommentRect(rect: DOMRect, zoneRect: DOMRect): CommentRect {
  return {
    top: rect.top - zoneRect.top,
    left: rect.left - zoneRect.left,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * Turn a range's client rects into one rect per line, painted the way a
 * browser paints its own selection.
 *
 * `getClientRects` gives one rect per text-node fragment, so a line crossing
 * a bold word arrives in pieces; these are merged by line first. A selection
 * that runs over more than one line then fills each line to the column's
 * edges, the way a browser does: the first line runs to the right edge, the
 * last starts at the left, and the lines between span both. That also gives
 * the selection pill one place to sit, at the first line's right edge,
 * wherever the words happen to stop.
 *
 * Rects are in whatever coordinates they arrive in; `bounds` must match.
 */
export function selectionRowRects(
  rects: readonly CommentRect[],
  bounds?: { left: number; right: number },
): CommentRect[] {
  const rows: CommentRect[] = [];
  for (const r of rects) {
    if (r.width <= 0 || r.height <= 0) continue;
    // Same line when the two overlap vertically by more than half the shorter
    // of them. Tops alone are not enough: table cells on one row sit at
    // different heights, and a superscript shares a line with smaller type.
    const row = rows.find((x) => {
      const overlap = Math.min(x.top + x.height, r.top + r.height) - Math.max(x.top, r.top);
      return overlap > Math.min(x.height, r.height) / 2;
    });
    if (!row) {
      rows.push({ ...r });
      continue;
    }
    const left = Math.min(row.left, r.left);
    row.width = Math.max(row.left + row.width, r.left + r.width) - left;
    row.left = left;
    row.height = Math.max(row.height, r.height);
  }
  rows.sort((a, b) => a.top - b.top);
  if (rows.length < 2 || !bounds) return rows;
  return rows.map((row, i) => {
    const left = i === 0 ? row.left : bounds.left;
    const right = i === rows.length - 1 ? row.left + row.width : bounds.right;
    return { ...row, left, width: Math.max(0, right - left) };
  });
}

/**
 * Tallest one line of text gets to be, for a surface whose type it sets
 * itself. Authored pages set their own type and need a larger ceiling: pass
 * one rather than clipping their headings.
 */
export const MAX_RECT_HEIGHT_PX = 44;

/**
 * Fit a stored rect to the current content width, so a capture made in a
 * wider layout cannot bleed into the rail, and cap its height so one bad
 * rect cannot paint over the whole surface. Null for a degenerate rect.
 */
export function sanitizeCommentRect(
  rect: CommentRect,
  contentRight: number,
  maxHeight: number = MAX_RECT_HEIGHT_PX,
): CommentRect | null {
  const left = Math.max(0, rect.left);
  const width = Math.min(rect.width, Math.max(0, contentRight - left));
  const height = Math.min(rect.height, maxHeight);
  if (width <= 1 || height <= 1) return null;
  return { top: rect.top, left, width, height };
}

/** An item asking for a position in the rail. */
export type CommentRailItem = {
  /** Stable identity, so a card keeps its slot across collapse and expand. */
  key: string;
  /** Top the item wants: its anchor's first line. */
  desiredTop: number;
  /** Measured height, or a first-paint estimate. */
  height: number;
};

/**
 * Place cards down the rail, each as close to its anchor as it can get
 * without covering its neighbour.
 *
 * At rest this is one pass in anchor order: a card that would overlap the one
 * above it is pushed down, which is what makes two comments on neighbouring
 * lines readable. With `activeKey`, the open card is placed on its anchor
 * exactly and the rest give way around it: cards above it move up, cards
 * below it move down. Reading and answering a thread is the moment the tie to
 * the passage matters most, so that one card gets the anchor and the stack
 * pays for it.
 */
export function layoutCommentRail<T extends CommentRailItem>(
  items: T[],
  { gap = COMMENT_RAIL.gap, activeKey }: { gap?: number; activeKey?: string | null } = {},
): (T & { top: number })[] {
  const ordered = [...items].sort((a, b) => a.desiredTop - b.desiredTop);
  const activeIndex = activeKey ? ordered.findIndex((i) => i.key === activeKey) : -1;
  const tops: number[] = [];
  if (activeIndex < 0) {
    let lastBottom = -Infinity;
    ordered.forEach((item, i) => {
      tops[i] = Math.max(item.desiredTop, lastBottom + gap);
      lastBottom = tops[i]! + item.height;
    });
  } else {
    tops[activeIndex] = ordered[activeIndex]!.desiredTop;
    for (let i = activeIndex - 1; i >= 0; i--) {
      const item = ordered[i]!;
      tops[i] = Math.min(item.desiredTop, tops[i + 1]! - gap - item.height);
    }
    let lastBottom = tops[activeIndex]! + ordered[activeIndex]!.height;
    for (let i = activeIndex + 1; i < ordered.length; i++) {
      const item = ordered[i]!;
      tops[i] = Math.max(item.desiredTop, lastBottom + gap);
      lastBottom = tops[i]! + item.height;
    }
  }
  // The upward run can push the top card above the page's first line. Slide
  // the whole stack back down rather than leave a card where nobody can
  // scroll to it; the open card loses its anchor only in that corner.
  const overshoot = Math.min(0, tops[0] ?? 0);
  return ordered.map((item, i) => ({ ...item, top: tops[i]! - overshoot }));
}

/**
 * Geometry for surfaces that show one thread at a time beside its passage
 * rather than a column of them.
 */
export const COMMENT_POPOVER = {
  /** Width of the floating card. Narrower than a rail card: it sits over the
   *  page rather than beside it, so it should cover as little as it can. */
  width: 320,
  /** Clearance from the passage and from the pill, which is the same four
   *  pixels the pill keeps off the text, so the two line up on the left. */
  gap: 4,
  /** How many actions the pill opened from carries, where nothing says
   *  otherwise: comment and edit, which is what a page surface shows. */
  actions: 2,
  /** The gutter marker's square, which is also how wide the gutter is. */
  markerSize: 24,
} as const;

/** Where a floating thread card sits, and which way it opened. */
export type CommentPopoverPlacement = { top: number; left: number; side: 'below' };

/**
 * The visible chip of the selection pill, in the zone's coordinates. The
 * surface that raises the pill measures this and hands it over; nothing here
 * re-derives it. A passage's own rects cannot describe where the pill went:
 * it rides the last line of words, and inside a table the row's box is as
 * tall as the row and as wide as the column.
 */
export type CommentPillBox = { left: number; right: number; bottom: number };

/**
 * Place a thread card against the pill it opened from.
 *
 * There is one placement, because there is one way in: the selection pill,
 * which sits off the passage's bottom right corner. The card hangs from the
 * pill's lower edge and takes its left edge, so the two stack into one
 * column. Where the card would run past the container it takes the pill's
 * right edge instead, swapping which end it hangs from rather than drifting.
 *
 * A thread opened from the margin comes through here too: its mark selects
 * the passage, which raises the pill, and the card hangs off that.
 */
export function commentPopoverPlacement({
  pill,
  containerWidth,
  width = COMMENT_POPOVER.width,
  gap = COMMENT_POPOVER.gap,
}: {
  /** The pill this card opened from, in the zone's coordinates. */
  pill: CommentPillBox;
  /** Right edge the card must stay inside, in the same coordinates. */
  containerWidth: number;
  width?: number;
  gap?: number;
}): CommentPopoverPlacement {
  // Keep the card inside the container whatever the passage does.
  const clamp = (left: number) => Math.min(Math.max(0, left), Math.max(0, containerWidth - width));
  return {
    top: pill.bottom + gap,
    left: pill.left + width <= containerWidth ? pill.left : clamp(pill.right - width),
    side: 'below',
  };
}

/**
 * The mark in the margin that says a thread is here.
 *
 * Surfaces that show one thread at a time render these instead of a column of
 * cards: an authored page is laid out around its own full width, so a rail of
 * cards beside it has nowhere to sit that is not on top of something.
 */
export function CommentGutterMarker({
  top,
  left,
  z,
  active = false,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'style'> & {
  /** Omitted inside a group, which lays its marks out itself. */
  top?: number;
  left?: number;
  /** Paint order in a stack, where the mark on top is the one on top. */
  z?: number;
  /** Its thread is the one open. */
  active?: boolean;
}) {
  const placed = top !== undefined && left !== undefined;
  return (
    <button
      type="button"
      data-slot="comment-gutter-marker"
      data-active={active || undefined}
      className={cn(
        'bg-card text-foreground-muted hover:text-foreground pointer-events-auto absolute flex items-center justify-center rounded-lg border border-(--kb-card-border,--border-default) shadow-sm',
        'hover:bg-card-hover focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
        // The open thread's mark carries the same fill its passage does, so
        // the two read as one thing across the width of the page.
        active && 'bg-primary text-primary-foreground hover:bg-primary border-transparent',
        // Inside a group the stack sets the position; alone it sets its own.
        placed ? 'absolute' : 'relative shrink-0 transition-[margin] duration-150',
        className,
      )}
      style={{
        top,
        left,
        zIndex: z,
        width: COMMENT_POPOVER.markerSize,
        height: COMMENT_POPOVER.markerSize,
      }}
      {...props}
    />
  );
}

/**
 * Several marks on one line of the page, stacked the way faces are.
 *
 * The margin is one column wide, so threads that start on the same line have
 * nowhere to sit but on top of each other. Collapsed, the top two show and the
 * rest hide behind them; hovering deals the whole set out to the left, into
 * the margin, where each can be pointed at on its own.
 */
export function CommentGutterMarkerGroup({
  top,
  right,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'style'> & {
  top: number;
  /** The margin's right edge: the stack grows leftward from here. */
  right: number;
}) {
  return (
    <div
      data-slot="comment-gutter-marker-group"
      className={cn(
        'pointer-events-auto absolute flex flex-row-reverse items-center',
        // Overlapping, and only the first two of them, until it is hovered.
        '[&>*+*]:-mr-4 [&>*:nth-child(n+3)]:hidden',
        'hover:[&>*+*]:mr-1 hover:[&>*:nth-child(n+3)]:flex',
        'focus-within:[&>*+*]:mr-1 focus-within:[&>*:nth-child(n+3)]:flex',
        'motion-reduce:[&>*]:transition-none',
        className,
      )}
      style={{ top, left: right, transform: 'translateX(-100%)' }}
      {...props}
    >
      {children}
    </div>
  );
}

/**
 * A single thread card, floating beside its passage. Positioned by
 * `commentPopoverPlacement`; the surface owns what goes inside it.
 */
export function CommentPopover({
  placement,
  width = COMMENT_POPOVER.width,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'style'> & {
  placement: CommentPopoverPlacement;
  width?: number;
}) {
  return (
    <div
      data-slot="comment-popover"
      data-side={placement.side}
      className={cn('pointer-events-auto absolute z-20', className)}
      style={{ top: placement.top, left: placement.left, width }}
      {...props}
    />
  );
}

/**
 * The column of comment threads beside the text. Positioned by its parent
 * (the reading column). Render it only where `commentLayout` says a rail
 * fits, so a thread never opens with nowhere to go.
 */
export function CommentRail({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="comment-rail" className={cn('pointer-events-none', className)} {...props} />
  );
}

/**
 * One slot in the rail, pinned to its anchor.
 *
 * The slot stays mounted across collapse and expand, so revealing a composer
 * transitions the slot's height (the comment text above stays put while the
 * composer grows in below) instead of snapping, and neighbours slide as it
 * grows. The first measured height is applied without a transition, so
 * nothing grows from zero on mount. `clip` hides the overflow during that
 * transition; turn it off while a mention picker overflows the card.
 *
 * Clipping keeps a small margin, so a card that leans toward its passage on
 * hover is not cut off by its own slot.
 */
export function CommentRailCard({
  id,
  top,
  left = COMMENT_RAIL_LEFT_CSS,
  width,
  clip = true,
  onHeight,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'div'>, 'style'> & {
  /** Identity reported back with the measured height. */
  id: string;
  top: number;
  left?: number | string;
  width: number;
  clip?: boolean;
  onHeight?: (id: string, height: number) => void;
}) {
  const innerRef = React.useRef<HTMLDivElement | null>(null);
  // Read through a ref: a caller that rebuilds this handler must not cost the
  // card a re-observe, which would re-measure every card in the rail.
  const onHeightRef = React.useRef(onHeight);
  onHeightRef.current = onHeight;
  const [height, setHeight] = React.useState<number | undefined>(undefined);
  const [animate, setAnimate] = React.useState(false);
  // These transitions are set in JS, so no `motion-reduce:` variant reaches
  // them; the hook is the house pattern for exactly that.
  const reduced = usePrefersReducedMotion();
  React.useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const measure = () => {
      const h = el.offsetHeight;
      setHeight((prev) => (prev === h ? prev : h));
      onHeightRef.current?.(id, h);
    };
    measure();
    const raf = requestAnimationFrame(() => setAnimate(true));
    if (typeof ResizeObserver === 'undefined') return () => cancelAnimationFrame(raf);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [id]);
  return (
    <div
      data-slot="comment-rail-card"
      className={cn('pointer-events-auto absolute', className)}
      style={{
        top,
        left,
        width,
        height,
        overflow: clip ? 'clip' : 'visible',
        overflowClipMargin: clip ? HOVER_TRAVEL_PX : undefined,
        transition: animate && !reduced ? 'height 220ms ease, top 220ms ease' : undefined,
      }}
      {...props}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}
