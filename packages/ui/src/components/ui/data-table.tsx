'use client';

import * as React from 'react';

import { cn } from '../../utils';
import { TableCell, TableHead } from './table';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { IconButton } from './icon-button';

/**
 * Sorting, resizing, pinning and column visibility for the plain table
 * primitives.
 *
 * Kept here rather than in a route so every data grid gets one behaviour: the
 * sort affordance appears on hover and stays once a column is sorted, each
 * column carries a drag handle on its trailing edge and a pin control beside
 * its label, and a settings popover turns columns off. All of it is a
 * per-viewer convenience, so it lives in localStorage, which can throw or come
 * back empty; every table renders correctly without it.
 *
 * Pinning is sticky positioning, so the offsets have to be real rendered
 * widths: a flex column has no declared width, and a dragged one changes
 * under us. Header cells register themselves and a ResizeObserver keeps the
 * offsets honest.
 */

export type SortDirection = 'asc' | 'desc';
export type SortState<K extends string> = { key: K; direction: SortDirection };
export type PinSide = 'left' | 'right';

function clamp(px: number, min: number): number {
  return Math.min(MAX_COLUMN_WIDTH, Math.max(min, px));
}

function read<T>(storageKey: string): T | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(storageKey: string, value: unknown): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // A private window or blocked site data: the table still works, it just
    // forgets between visits.
  }
}

export type ColumnLayout<K extends string> = {
  /** The table's columns in render order — the axis pin offsets walk. */
  columns: readonly K[];
  sort: SortState<K> | null;
  /** Click a header: same column flips direction, a new column starts descending. */
  toggleSort: (key: K) => void;
  widths: Partial<Record<K, number>>;
  /** Attach to a column's drag handle; tracks the pointer until release. */
  startResize: (key: K, event: React.PointerEvent) => void;
  /**
   * Move one column's width by `delta`, clamped, resolving from the latest
   * stored width rather than the caller's render-time one — key repeat fires
   * faster than React re-renders, and reading the rendered width would make
   * every repeat in a batch compute the same result.
   */
  nudgeWidth: (key: K, delta: number, fallback: number) => void;
  widthOf: (key: K, fallback: number) => number;
  pinOf: (key: K) => PinSide | null;
  setPin: (key: K, side: PinSide | null) => void;
  isVisible: (key: K) => boolean;
  setVisible: (key: K, visible: boolean) => void;
  /** Distance from the pinned edge in px, or null when the column is loose. */
  stickyOffset: (key: K) => number | null;
  /** Callback ref for a header cell, so its rendered width can be measured. */
  registerHead: (key: K) => (el: HTMLElement | null) => void;
};

/** Below this a column is too narrow to read, whichever way it was resized. */
export const MIN_COLUMN_WIDTH = 64;
/** And past this one column would crowd out every other. */
export const MAX_COLUMN_WIDTH = 960;

type StoredLayout<K extends string> = {
  sort: SortState<K> | null;
  widths: Partial<Record<K, number>>;
  pins?: Partial<Record<K, PinSide>>;
  hidden?: Partial<Record<K, boolean>>;
};

export interface ColumnLayoutOptions<K extends string> {
  /**
   * The table's current columns, in render order. Required: stored state
   * outlives the code that wrote it, so a renamed or removed column leaves a
   * stored sort key nothing answers to (no glyph, no ordering, and the viewer
   * cannot tell that from an unsorted table). Passing the keys drops stale
   * entries, and the order is what pin offsets accumulate along.
   */
  columns: readonly K[];
  /** What an unvisited table sorts by. */
  defaultSort?: SortState<K> | null;
  minWidth?: number;
  /** Columns pinned before the viewer has pinned anything themselves. */
  defaultPins?: Partial<Record<K, PinSide>>;
  /** Columns hidden before the viewer has chosen for themselves. */
  defaultHidden?: Partial<Record<K, boolean>>;
}

/** `storageKey` namespaces one table's remembered sort, widths, pins and visibility. */
export function useColumnLayout<K extends string>(
  storageKey: string,
  options: ColumnLayoutOptions<K>,
): ColumnLayout<K> {
  const { columns, defaultSort = null, minWidth = MIN_COLUMN_WIDTH } = options;
  // Hydration-safe: the server render and the first client render must agree,
  // so stored values are read in an effect rather than during initial state.
  const [sort, setSort] = React.useState<SortState<K> | null>(defaultSort);
  const [widths, setWidths] = React.useState<Partial<Record<K, number>>>({});
  const [pins, setPins] = React.useState<Partial<Record<K, PinSide>>>(
    () => options.defaultPins ?? {},
  );
  const [hidden, setHidden] = React.useState<Partial<Record<K, boolean>>>(
    () => options.defaultHidden ?? {},
  );
  // Skips exactly one write per table. The read effect and the write effect run
  // in the same flush, so a `loaded` flag the read sets would already be true
  // when the write runs — with the state it has not re-rendered with yet, which
  // is the defaults. That write erases what the viewer stored.
  const skipNextWrite = React.useRef(true);

  React.useEffect(() => {
    const stored = read<StoredLayout<K>>(storageKey);
    if (stored) {
      if (stored.sort && columns.includes(stored.sort.key)) setSort(stored.sort);
      if (stored.widths) setWidths(stored.widths);
      // Stored pins and visibility are pruned the same way a stored sort is: a
      // pin on a column that no longer exists would hold an offset for nothing,
      // and a hide would silently drop a column the table does have.
      if (stored.pins) setPins(prune(stored.pins, columns));
      if (stored.hidden) setHidden(prune(stored.hidden, columns));
    }
    // `columns` is a literal tuple at every call site; re-reading on identity
    // change would re-apply stored state over the viewer's live choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  React.useEffect(() => {
    if (skipNextWrite.current) {
      skipNextWrite.current = false;
      return;
    }
    write(storageKey, { sort, widths, pins, hidden } satisfies StoredLayout<K>);
  }, [storageKey, sort, widths, pins, hidden]);

  // desc → asc → off. Without the third step the caller's own ordering (for the
  // workstreams list, pinned-first) becomes unreachable after one click, and the
  // choice persists, so it would never come back.
  const toggleSort = React.useCallback((key: K) => {
    setSort((prev) => {
      if (prev?.key !== key) return { key, direction: 'desc' };
      return prev.direction === 'desc' ? { key, direction: 'asc' } : null;
    });
  }, []);

  // Torn down on unmount: a drag in flight when the table goes away would
  // otherwise leave window listeners behind, setState-ing a dead component.
  const releaseDrag = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => releaseDrag.current?.(), []);

  const startResize = React.useCallback(
    (key: K, event: React.PointerEvent) => {
      // The handle sits inside the header's sort button's row, so stop the
      // press from registering as a sort click.
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const cell = (event.currentTarget as HTMLElement).closest('th');
      const startWidth = cell?.getBoundingClientRect().width ?? minWidth;
      const onMove = (e: PointerEvent) => {
        const next = clamp(Math.round(startWidth + (e.clientX - startX)), minWidth);
        setWidths((prev) => ({ ...prev, [key]: next }));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        releaseDrag.current = null;
      };
      releaseDrag.current = onUp;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      // Hold the resize cursor for the whole drag, not just over the handle,
      // and stop the pointer from selecting row text on the way past.
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    },
    [minWidth],
  );

  const nudgeWidth = React.useCallback(
    (key: K, delta: number, fallback: number) => {
      setWidths((prev) => ({
        ...prev,
        [key]: clamp(Math.round((prev[key] ?? fallback) + delta), minWidth),
      }));
    },
    [minWidth],
  );

  const widthOf = React.useCallback(
    (key: K, fallback: number) => widths[key] ?? fallback,
    [widths],
  );

  const isVisible = React.useCallback((key: K) => hidden[key] !== true, [hidden]);

  const setVisible = React.useCallback(
    (key: K, visible: boolean) => {
      setHidden((prev) => {
        const next = { ...prev, [key]: !visible };
        // A table with every column off is a box of nothing the viewer then has
        // to reason their way out of; the last one on stays on.
        if (!visible && columns.every((c) => next[c] === true)) return prev;
        return next;
      });
    },
    [columns],
  );

  const pinOf = React.useCallback((key: K) => pins[key] ?? null, [pins]);

  const setPin = React.useCallback((key: K, side: PinSide | null) => {
    setPins((prev) => {
      const next = { ...prev };
      if (side === null) delete next[key];
      else next[key] = side;
      return next;
    });
  }, []);

  const { measured, registerHead } = useMeasuredHeads<K>();
  const offsets = React.useMemo(
    () => stickyOffsets(columns, pins, hidden, measured, widths),
    [columns, pins, hidden, measured, widths],
  );
  const stickyOffset = React.useCallback((key: K) => offsets[key] ?? null, [offsets]);

  return {
    columns,
    sort,
    toggleSort,
    widths,
    startResize,
    nudgeWidth,
    widthOf,
    pinOf,
    setPin,
    isVisible,
    setVisible,
    stickyOffset,
    registerHead,
  };
}

function prune<K extends string, V>(
  stored: Partial<Record<K, V>>,
  columns: readonly K[],
): Partial<Record<K, V>> {
  const out: Partial<Record<K, V>> = {};
  for (const key of columns) if (stored[key] !== undefined) out[key] = stored[key];
  return out;
}

/**
 * Rendered header widths, kept current by one observer. Pin offsets are
 * cumulative, so a wrong width does not just misplace its own column — it
 * shifts every pinned column after it.
 */
function useMeasuredHeads<K extends string>() {
  const [measured, setMeasured] = React.useState<Partial<Record<K, number>>>({});
  const nodes = React.useRef(new Map<K, HTMLElement>());
  const observer = React.useRef<ResizeObserver | null>(null);

  const sync = React.useCallback(() => {
    setMeasured((prev) => {
      const next: Partial<Record<K, number>> = {};
      let changed = false;
      for (const [key, el] of nodes.current) {
        // Rounded: sub-pixel jitter from a fractional layout would otherwise
        // re-render on every observer callback, which re-measures, forever.
        const width = Math.round(el.getBoundingClientRect().width);
        next[key] = width;
        if (prev[key] !== width) changed = true;
      }
      if (!changed && Object.keys(next).length === Object.keys(prev).length) return prev;
      return next;
    });
  }, []);

  React.useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    observer.current = ro;
    for (const el of nodes.current.values()) ro.observe(el);
    return () => {
      ro.disconnect();
      observer.current = null;
    };
  }, [sync]);

  const registerHead = React.useCallback(
    (key: K) => (el: HTMLElement | null) => {
      const existing = nodes.current.get(key);
      if (existing && existing !== el) observer.current?.unobserve(existing);
      if (el) {
        nodes.current.set(key, el);
        observer.current?.observe(el);
      } else {
        nodes.current.delete(key);
      }
      sync();
    },
    [sync],
  );

  return { measured, registerHead };
}

/**
 * Where each pinned column sits relative to its edge. Left pins accumulate
 * along the column order, right pins against it; hidden columns take no space.
 */
export function stickyOffsets<K extends string>(
  columns: readonly K[],
  pins: Partial<Record<K, PinSide>>,
  hidden: Partial<Record<K, boolean>>,
  measured: Partial<Record<K, number>>,
  widths: Partial<Record<K, number>>,
): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {};
  const widthOf = (key: K) => measured[key] ?? widths[key] ?? 0;
  let left = 0;
  for (const key of columns) {
    if (hidden[key] === true || pins[key] !== 'left') continue;
    out[key] = left;
    left += widthOf(key);
  }
  let right = 0;
  for (let i = columns.length - 1; i >= 0; i--) {
    const key = columns[i]!;
    if (hidden[key] === true || pins[key] !== 'right') continue;
    out[key] = right;
    right += widthOf(key);
  }
  return out;
}

/** Sticky placement for one pinned column, shared by its header and its cells. */
function pinStyle<K extends string>(
  layout: ColumnLayout<K>,
  columnKey: K,
): React.CSSProperties | undefined {
  const side = layout.pinOf(columnKey);
  if (!side) return undefined;
  const offset = layout.stickyOffset(columnKey) ?? 0;
  return { position: 'sticky', [side]: offset } as React.CSSProperties;
}

// `bg-inherit` takes the row's computed background, so a pinned cell tracks
// hover and selection instead of punching an opaque hole through them. It only
// works because `Table variant="grid"` gives rows an opaque background at every
// state — over a transparent row this would inherit `transparent` and the body
// would scroll visibly underneath.
const PINNED_CELL = 'bg-inherit';

function SortGlyph({ direction }: { direction: SortDirection | null }) {
  // Both chevrons are always drawn; the inactive one dims. A sorted column
  // therefore reads at a glance without the row height changing on hover.
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 12"
      className="size-3 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3.5 4.75 6 2.25l2.5 2.5" opacity={direction === 'desc' ? 0.3 : 1} />
      <path d="M3.5 7.25 6 9.75l2.5-2.5" opacity={direction === 'asc' ? 0.3 : 1} />
    </svg>
  );
}

function PinGlyph() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 12"
      className="size-3 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4.5 1.5h3l-.5 3 2 1.75H3l2-1.75z" />
      <path d="M6 6.25v4.25" />
    </svg>
  );
}

function ColumnsGlyph() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6.5 2.5v11M10 2.5v11" />
    </svg>
  );
}

/** Pin left / Pin right / Unpin for one column. */
function PinControl<K extends string>({
  columnKey,
  layout,
  label,
}: {
  columnKey: K;
  layout: ColumnLayout<K>;
  label: string;
}) {
  const [open, setOpen] = React.useState(false);
  const pinned = layout.pinOf(columnKey);
  const choose = (side: PinSide | null) => {
    layout.setPin(columnKey, side);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`pin-${columnKey}`}
          aria-label={`Pin ${label} column`}
          title={pinned ? `Pinned ${pinned}` : 'Pin column'}
          // Pressing the trigger must not also sort the column it sits in.
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'text-foreground-lighter hover:text-foreground focus-visible:ring-ring rounded-sm transition-opacity outline-none focus-visible:ring-2',
            pinned || open
              ? 'opacity-100'
              : 'opacity-0 group-focus-within/head:opacity-60 group-hover/head:opacity-60',
          )}
        >
          <PinGlyph />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-40 p-1">
        {(['left', 'right'] as const).map((side) => (
          <button
            key={side}
            type="button"
            onClick={() => choose(pinned === side ? null : side)}
            className="hover:bg-surface-200 flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-sm"
          >
            Pin {side}
            {pinned === side ? <span aria-hidden>✓</span> : null}
          </button>
        ))}
        {pinned ? (
          <button
            type="button"
            onClick={() => choose(null)}
            className="hover:bg-surface-200 text-foreground-lighter w-full rounded-sm px-2 py-1.5 text-left text-sm"
          >
            Unpin
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Column on/off for one table. Sits beside the table's own filters; the labels
 * are the headers' own text, so the popover reads as the header row does.
 */
export function ColumnSettings<K extends string>({
  layout,
  labels,
  className,
}: {
  layout: ColumnLayout<K>;
  labels: Record<K, string>;
  className?: string;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton label="Column settings" data-testid="column-settings" className={className}>
          <ColumnsGlyph />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-52 p-1">
        <p className="text-foreground-lighter px-2 py-1.5 text-xs font-semibold">Columns</p>
        {layout.columns.map((key) => {
          const on = layout.isVisible(key);
          return (
            <label
              key={key}
              className="hover:bg-surface-200 flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm"
            >
              <input
                type="checkbox"
                checked={on}
                data-testid={`column-toggle-${key}`}
                onChange={(e) => layout.setVisible(key, e.target.checked)}
                className="accent-(--brand-default)"
              />
              <span className="truncate">{labels[key]}</span>
            </label>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

export type SortableHeadProps<K extends string> = {
  columnKey: K;
  layout: ColumnLayout<K>;
  children: React.ReactNode;
  /** Starting width in px; the viewer's dragged width wins once they set one. */
  width: number;
  /**
   * Let this column absorb whatever width the fixed ones leave, so the table
   * fits its container instead of pushing the last columns out of view. `width`
   * becomes its floor. Dragging it pins an explicit width, as with any column.
   */
  flex?: boolean;
  /** Non-sortable columns (a row's actions) still take a width and a handle. */
  sortable?: boolean;
  resizable?: boolean;
  /** Columns the viewer must not pin (a row's actions, already at the edge). */
  pinnable?: boolean;
  /**
   * The resize handle's accessible name, for a column whose header is not plain
   * text. Defaults to the header's own text, which is what a string child gives.
   */
  resizeLabel?: string;
  align?: 'left' | 'right';
  className?: string;
};

/** A header cell that sorts on click and carries resize and pin affordances. */
export function SortableHead<K extends string>({
  columnKey,
  layout,
  children,
  width,
  flex = false,
  sortable = true,
  resizable = true,
  pinnable = true,
  resizeLabel,
  align = 'left',
  className,
}: SortableHeadProps<K>) {
  if (!layout.isVisible(columnKey)) return null;
  const active = layout.sort?.key === columnKey ? layout.sort.direction : null;
  const dragged = layout.widths[columnKey];
  const resolved = dragged ?? width;
  const pinned = layout.pinOf(columnKey);
  // A flex column the viewer has not dragged takes no fixed width, so the
  // table's remaining space falls to it.
  const sizing =
    flex && dragged == null
      ? { minWidth: width }
      : { width: resolved, minWidth: resolved, maxWidth: resolved };
  const name = resizeLabel ?? (typeof children === 'string' ? children : columnKey);
  return (
    <TableHead
      data-slot="sortable-head"
      data-pinned={pinned ?? undefined}
      ref={layout.registerHead(columnKey)}
      aria-sort={active ? (active === 'asc' ? 'ascending' : 'descending') : undefined}
      style={{ ...sizing, ...pinStyle(layout, columnKey) }}
      className={cn(
        'group/head relative text-xs select-none',
        // Above the body's pinned cells, which are themselves above loose ones.
        pinned && `z-20 ${PINNED_CELL}`,
        className,
      )}
    >
      <div className={cn('flex items-center gap-1', align === 'right' && 'justify-end')}>
        {sortable ? (
          <button
            type="button"
            data-testid={`sort-${columnKey}`}
            // The third click clearing the sort is otherwise only discoverable
            // by trying it, so the control says what it will do next.
            title={
              active === null
                ? 'Sort descending'
                : active === 'desc'
                  ? 'Sort ascending'
                  : 'Clear sort'
            }
            onClick={() => layout.toggleSort(columnKey)}
            className="text-foreground-lighter hover:text-foreground focus-visible:ring-ring flex min-w-0 items-center gap-1 rounded-md outline-none focus-visible:ring-2"
          >
            <span className="truncate">{children}</span>
            {/* Hidden until the column is hovered, focused or sorted, so the
                header reads as labels rather than a row of controls. */}
            <span
              className={cn(
                'transition-opacity',
                active
                  ? 'opacity-100'
                  : 'opacity-0 group-focus-within/head:opacity-60 group-hover/head:opacity-60',
              )}
            >
              <SortGlyph direction={active} />
            </span>
          </button>
        ) : (
          <span className="text-foreground-lighter truncate">{children}</span>
        )}
        {pinnable ? <PinControl columnKey={columnKey} layout={layout} label={name} /> : null}
      </div>
      {resizable ? (
        <span
          role="separator"
          aria-orientation="vertical"
          // Each handle names its own column; eight identical "Resize column"
          // labels tell a screen-reader user nothing about which one they are on.
          // A string header names itself, so only a non-text header needs the prop.
          aria-label={`Resize ${name} column`}
          aria-valuenow={Math.round(resolved)}
          aria-valuemin={MIN_COLUMN_WIDTH}
          aria-valuemax={MAX_COLUMN_WIDTH}
          tabIndex={0}
          data-testid={`resize-${columnKey}`}
          onPointerDown={(e) => layout.startResize(columnKey, e)}
          onKeyDown={(e) => {
            // A drag is unusable without a pointer, so the arrows resize too.
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const step = (e.shiftKey ? 32 : 8) * (e.key === 'ArrowRight' ? 1 : -1);
            // Seed from the rendered cell, not `width`: a flex column's `width`
            // is only its floor, so the first press would snap it down to that
            // before moving. The pointer path measures the same way.
            const rendered = e.currentTarget.closest('th')?.getBoundingClientRect().width ?? width;
            layout.nudgeWidth(columnKey, step, rendered);
          }}
          onClick={(e) => e.stopPropagation()}
          // Straddles the boundary and is wide enough to actually grab: a
          // 6px target on the edge alone is a miss more often than a hit.
          className="hover:bg-brand-500 focus-visible:bg-brand-500 focus-visible:ring-ring absolute top-0 -right-1 z-10 h-full w-2.5 cursor-col-resize bg-transparent outline-none focus-visible:ring-2"
        />
      ) : null}
    </TableHead>
  );
}

/**
 * A body cell that follows its column: hidden when the column is off, sticky
 * when it is pinned. Routes keep rendering their own cells, so a table opts in
 * one column at a time rather than being rewritten around a column config.
 */
export function DataTableCell<K extends string>({
  columnKey,
  layout,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<'td'> & { columnKey: K; layout: ColumnLayout<K> }) {
  if (!layout.isVisible(columnKey)) return null;
  const pinned = layout.pinOf(columnKey);
  return (
    <TableCell
      data-pinned={pinned ?? undefined}
      style={{ ...style, ...pinStyle(layout, columnKey) }}
      className={cn(pinned && `z-10 ${PINNED_CELL}`, className)}
      {...props}
    >
      {children}
    </TableCell>
  );
}

export type SortValue = string | number | boolean | Date | null | undefined;
/** How each column reads a value off a row. A column with none does not sort. */
export type SortAccessors<K extends string, R> = Partial<Record<K, (row: R) => SortValue>>;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Order rows by the active sort.
 *
 * Returns the input untouched when nothing is sorted, so the caller's own
 * ordering (most lists arrive server-ordered) stays the resting state rather
 * than being replaced by an arbitrary first column. Empty values sort last in
 * both directions: a blank is absent, and flipping direction to see the rows
 * that do have a value is a worse trade than keeping blanks out of the way.
 */
export function sortRowsBy<K extends string, R>(
  rows: readonly R[],
  sort: SortState<K> | null,
  accessors: SortAccessors<K, R>,
): R[] {
  const read = sort && accessors[sort.key];
  if (!sort || !read) return [...rows];
  const dir = sort.direction === 'asc' ? 1 : -1;
  const empty = (v: SortValue) => v === null || v === undefined || v === '';
  // Decorated with the original index so equal rows keep their incoming order.
  return rows
    .map((row, index) => ({ row, index, value: read(row) }))
    .sort((a, b) => {
      if (empty(a.value) !== empty(b.value)) return empty(a.value) ? 1 : -1;
      if (empty(a.value)) return a.index - b.index;
      // A Date is the common timestamp column; compared as text it would order
      // by the locale string rather than by when it happened.
      const av =
        a.value instanceof Date ? a.value.getTime() : (a.value as string | number | boolean);
      const bv =
        b.value instanceof Date ? b.value.getTime() : (b.value as string | number | boolean);
      let cmp: number;
      if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
      else if (typeof av === 'boolean' && typeof bv === 'boolean') cmp = Number(av) - Number(bv);
      else cmp = collator.compare(String(av), String(bv));
      return cmp === 0 ? a.index - b.index : cmp * dir;
    })
    .map((d) => d.row);
}
