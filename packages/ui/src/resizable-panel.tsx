import * as React from 'react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { cn } from './utils';

// Handle edge: a right panel widens by dragging its left edge leftward.
export type PanelSide = 'left' | 'right';

const RESIZE_STEP = 16;
const noopSubscribe = () => () => {};

function readStoredWidth(storageKey: string, min: number, max: number): number | null {
  // localStorage throws when site data is blocked; fall back to the default.
  try {
    const stored = Number(localStorage.getItem(storageKey));
    return Number.isFinite(stored) && stored >= min && stored <= max ? stored : null;
  } catch {
    return null;
  }
}

function clampWidth(w: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, w));
}

export interface ResizablePanelOptions {
  storageKey: string;
  min: number;
  max: number;
  defaultWidth: number;
  side: PanelSide;
}

export interface ResizeHandleProps {
  role: 'separator';
  'aria-orientation': 'vertical';
  'aria-valuemin': number;
  'aria-valuemax': number;
  'aria-valuenow': number;
  tabIndex: number;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}

export function useResizablePanel<T extends HTMLElement = HTMLElement>({
  storageKey,
  min,
  max,
  defaultWidth,
  side,
}: ResizablePanelOptions) {
  const containerRef = useRef<T>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const teardownRef = useRef<(() => void) | null>(null);

  const getStored = useCallback(
    () => readStoredWidth(storageKey, min, max),
    [storageKey, min, max],
  );
  // The server snapshot is null so the first client paint matches SSR.
  const storedWidth = useSyncExternalStore(noopSubscribe, getStored, () => null);
  const resolvedWidth = width ?? storedWidth ?? defaultWidth;

  const commit = useCallback(
    (w: number) => {
      setWidth(w);
      try {
        localStorage.setItem(storageKey, String(Math.round(w)));
      } catch {
        // Persisting is best-effort; the in-memory width still applies.
      }
    },
    [storageKey],
  );

  // A drag that outlives the route (unmount mid-drag) must not leak its overlay.
  useEffect(() => () => teardownRef.current?.(), []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const el = containerRef.current;
      if (!el) return;
      e.preventDefault();
      setDragging(true);
      const handle = e.currentTarget;
      const pointerId = e.pointerId;
      // Capture so pointerup still arrives if the button is released outside the window.
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        // No pointer capture (older browsers): the window listeners are the only path.
      }
      const startX = e.clientX;
      const startW = el.getBoundingClientRect().width;
      const dir = side === 'left' ? -1 : 1;
      // Overlay while dragging: cursor everywhere + stops an iframe swallowing moves.
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;cursor:col-resize;';
      document.body.appendChild(overlay);
      let frame = 0;
      let nextW = startW;
      const writeWidth = (w: number) => {
        el.style.width = `${w}px`;
      };
      const onMove = (ev: PointerEvent) => {
        nextW = clampWidth(startW + dir * (ev.clientX - startX), min, max);
        // Direct style writes in rAF while dragging; React state commits on release.
        if (!frame) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            writeWidth(nextW);
          });
        }
      };
      const teardown = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        overlay.remove();
        if (frame) cancelAnimationFrame(frame);
        try {
          if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
        } catch {
          // Already released by the browser; nothing to do.
        }
        setDragging(false);
        teardownRef.current = null;
      };
      const onUp = () => {
        teardown();
        writeWidth(nextW);
        commit(nextW);
      };
      teardownRef.current = teardown;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [side, min, max, commit],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const arrow = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (!arrow) return;
      e.preventDefault();
      const dir = side === 'left' ? -1 : 1;
      commit(clampWidth(resolvedWidth + arrow * RESIZE_STEP * dir, min, max));
    },
    [side, min, max, resolvedWidth, commit],
  );

  const handleProps: ResizeHandleProps = {
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-valuemin': min,
    'aria-valuemax': max,
    'aria-valuenow': Math.round(resolvedWidth),
    tabIndex: 0,
    onPointerDown,
    onKeyDown,
  };

  return { containerRef, width: resolvedWidth, dragging, handleProps };
}

export function PanelResizeHandle({
  handleProps,
  side,
  label,
  dragging = false,
  inset = 'straddle',
}: {
  handleProps: ResizeHandleProps;
  side: PanelSide;
  label: string;
  dragging?: boolean;
  // `inside` keeps the handle within a clipping ancestor, such as a rounded card or an overflow-hidden drawer.
  inset?: 'straddle' | 'inside';
}) {
  const strip =
    side === 'left'
      ? { straddle: '-left-1.5', inside: 'left-0' }
      : { straddle: '-right-1.5', inside: 'right-0' };
  // The line covers the panel's outer 1px, where its content draws the border.
  const line =
    inset === 'straddle'
      ? cn('inset-y-0', side === 'left' ? 'left-1/2' : 'right-1/2')
      : cn('inset-y-2', side === 'left' ? 'left-0' : 'right-0');
  return (
    <div
      {...handleProps}
      data-slot="panel-resize-handle"
      data-dragging={dragging || undefined}
      aria-label={label}
      className={cn(
        'group absolute inset-y-0 z-10 w-3 cursor-col-resize touch-none outline-none select-none',
        strip[inset],
      )}
    >
      <div
        className={cn(
          'pointer-events-none absolute w-px bg-transparent transition-colors',
          // Top and bottom 10% fade to nothing so the line has no hard ends.
          '[mask-image:linear-gradient(to_bottom,transparent,black_10%,black_90%,transparent)]',
          'group-hover:bg-foreground-lighter group-focus-visible:bg-foreground-lighter group-data-[dragging]:bg-foreground-lighter',
          line,
        )}
      />
    </div>
  );
}
