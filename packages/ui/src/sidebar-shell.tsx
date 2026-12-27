'use client';

import * as React from 'react';

import { cn } from './utils';
import { usePrefersReducedMotion } from './use-prefers-reduced-motion';
import { RailTooltip } from './page-sidebar';

/**
 * SidebarShell: the shared collapse / hover-peek controller for the app
 * and docs sidebars (standard Linear/Notion-style pattern).
 *
 * Owns the full state machine so hosts never duplicate it:
 *
 *   - pinned (default): the sidebar is an in-flow column; the spacer
 *     reserves its width and the content column sits to its right.
 *   - collapsed: zero width, persisted to a cookie (SSR-safe: pass the
 *     server-read value as `initialCollapsed` so there is no flash).
 *   - peek: while collapsed, an invisible-but-focusable strip hugs the far
 *     left edge of the viewport. Hovering or focusing it slides the sidebar
 *     in as a fixed OVERLAY above the content (no reflow). Leaving the
 *     overlay/strip hides it again after a short grace period; Escape
 *     closes it and returns focus to the strip.
 *   - pin from peek: the SidebarShellToggle (rendered inside the sidebar's
 *     header cell via PageSidebar's `collapseToggle` slot) pins the sidebar
 *     back into the flow and persists.
 *
 * Reduced motion: all slide/width transitions are dropped under
 * `prefers-reduced-motion` (instant show/hide).
 *
 * Hosts keep composing their own sidebar content (PageSidebar + slots)
 * exactly as before; this component only wraps it with the interaction
 * machinery.
 */

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year
/** Grace period before a hover-peek hides after the pointer leaves. */
const PEEK_HIDE_DELAY_MS = 220;
// Radix renders every floating layer (dropdowns, popovers, selects) inside
// this wrapper; treating it as part of the peek surface keeps the overlay
// open while sidebar-spawned popovers are hovered or focused.
const POPPER_SELECTOR = '[data-radix-popper-content-wrapper]';
// Covers the offset gap between the panel edge and its popovers (4px design
// gap plus pointer slack) so crossing or resting in it never collapses.
const PEEK_GAP_BUFFER_PX = 12;

export interface SidebarShellContextValue {
  /** True when the sidebar is collapsed out of the layout flow. */
  collapsed: boolean;
  /** True while the collapsed sidebar is shown as a hover/focus overlay. */
  peeking: boolean;
  /** Current visual mode driven by the host (e.g. route). */
  mode: 'pinned' | 'rail';
  /** Collapse when pinned; pin open when collapsed. Persists to the cookie. */
  toggle: () => void;
  /**
   * Imperative setter for host-driven resets (e.g. route-class changes).
   * Pass `persist: false` to change the state without touching the cookie.
   */
  setCollapsed: (next: boolean, opts?: { persist?: boolean }) => void;
  /** Show the peek overlay (no-op unless collapsed). */
  openPeek: () => void;
  /** Hide the peek overlay immediately. */
  closePeek: () => void;
}

const SidebarShellContext = React.createContext<SidebarShellContextValue | null>(null);

export function useSidebarShell(): SidebarShellContextValue {
  const ctx = React.useContext(SidebarShellContext);
  if (!ctx) throw new Error('useSidebarShell must be used within a SidebarShell');
  return ctx;
}

/** Read a SidebarShell collapse cookie on the client. Null when unset. */
export function readSidebarCookie(cookieName: string): boolean | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${cookieName}=([^;]*)`));
  if (!match) return null;
  return match[1] === '1';
}

/* ----------------------------------------------------------------
   Panel-left icons: same geometry both apps already use for the
   sidebar toggle, hoisted here so the shared toggle owns its glyph.
   ---------------------------------------------------------------- */
type IconProps = React.SVGProps<SVGSVGElement>;

function IconBase(props: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    />
  );
}

function PanelLeftCloseIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11" />
      <path d="M11 6 9 8l2 2" />
    </IconBase>
  );
}

function PanelLeftOpenIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11" />
      <path d="M9 6l2 2-2 2" />
    </IconBase>
  );
}

/**
 * The collapse/pin control. Render it into PageSidebar's `collapseToggle`
 * slot (right-aligned in the header cell). When pinned it collapses; when
 * shown inside the peek overlay it pins the sidebar back open. In rail mode
 * it expands back to pinned.
 */
export function SidebarShellToggle({ className, title }: { className?: string; title?: string }) {
  const { collapsed, mode, toggle } = useSidebarShell();
  const isRail = mode === 'rail';
  const expanded = !collapsed && !isRail;
  const Icon = expanded ? PanelLeftCloseIcon : PanelLeftOpenIcon;
  const label = title ?? (expanded ? 'Collapse sidebar' : 'Pin sidebar open');
  return (
    <RailTooltip label={label} rail={isRail}>
      <button
        type="button"
        onClick={toggle}
        title={isRail ? undefined : label}
        aria-label={label}
        aria-expanded={expanded}
        className={cn(
          'text-foreground-lighter hover:bg-overlay-hover hover:text-foreground',
          'focus-visible:ring-ring inline-flex h-8 w-8 shrink-0 items-center justify-center',
          'rounded-md transition-colors outline-none focus-visible:ring-2',
          className,
        )}
      >
        <Icon width={18} height={18} />
      </button>
    </RailTooltip>
  );
}

export interface SidebarShellProps {
  /** The composed sidebar (host-owned PageSidebar wrapper). */
  sidebar: React.ReactNode;
  /** The content column rendered to the right of the sidebar. */
  children: React.ReactNode;
  /** Cookie used to persist the collapsed state. */
  cookieName?: string;
  /** Server-read initial collapsed state (SSR no-flash). */
  initialCollapsed?: boolean;
  /**
   * Visual mode: `'pinned'` (default) is the full-width sidebar; `'rail'` is
   * a narrow icon-only column (≈48px) that stays in-flow with no hover-peek.
   * The web app uses `rail` on workstream detail routes. Docs keeps the
   * default `collapsed` + peek machinery untouched.
   */
  mode?: 'pinned' | 'rail';
  /**
   * Host-driven mode toggle. When provided, the SidebarShellToggle calls this
   * instead of flipping the internal `collapsed` state — the host owns the
   * mode (and persists the user's choice to a cookie). Used by the web app
   * so the expand button can pop the nav back out of rail on a workstream
   * detail page. Docs does not pass this; its toggle keeps the collapsed
   * behavior.
   */
  onToggleMode?: () => void;
  /** Sidebar column width (CSS length). */
  width?: string;
  /** Extra classes for the root flex row (e.g. `h-screen overflow-hidden`). */
  className?: string;
  /** Accessible name for the hidden reveal control at the left edge. */
  label?: string;
}

export function SidebarShell({
  sidebar,
  children,
  cookieName = 'sidebar-collapsed',
  initialCollapsed = false,
  mode: modeProp,
  onToggleMode,
  width = '16rem',
  className,
  label = 'Show navigation sidebar',
}: SidebarShellProps) {
  const [collapsed, setCollapsedState] = React.useState(initialCollapsed);
  const [peeking, setPeeking] = React.useState(false);
  // One-frame flag so the panel mounts as a fully visible overlay when the
  // user collapses, then transitions to off-screen (slide-out animation).
  const [closing, setClosing] = React.useState(false);
  const hideTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const stripRef = React.useRef<HTMLButtonElement>(null);
  // Browsers re-evaluate hover when an element moves under a stationary
  // pointer, so the panel sliding out (after an explicit collapse or Escape)
  // would fire mouseenter on itself or the strip and instantly re-open the
  // peek. While suppressed, hover-peek is ignored until the pointer actually
  // moves again (mousemove only fires for real pointer travel, unlike the
  // synthetic boundary events).
  const suppressPeek = React.useRef(false);

  const suppressHoverPeek = React.useCallback(() => {
    suppressPeek.current = true;
  }, []);

  const releaseHoverPeek = React.useCallback(() => {
    suppressPeek.current = false;
  }, []);
  const reducedMotion = usePrefersReducedMotion();
  const panelId = React.useId();

  const clearHideTimer = React.useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const persist = React.useCallback(
    (next: boolean) => {
      document.cookie = `${cookieName}=${next ? '1' : '0'}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
    },
    [cookieName],
  );

  const setCollapsed = React.useCallback(
    (next: boolean, opts?: { persist?: boolean }) => {
      clearHideTimer();
      releaseHoverPeek();
      setPeeking(false);
      setClosing(false);
      setCollapsedState(next);
      if (opts?.persist !== false) persist(next);
    },
    [clearHideTimer, persist, releaseHoverPeek],
  );

  const toggle = React.useCallback(() => {
    // When the host drives mode (web), the toggle flips pinned↔rail and the
    // host owns the persistence — not the internal `collapsed` state.
    if (onToggleMode) {
      onToggleMode();
      return;
    }
    clearHideTimer();
    setPeeking(false);
    const next = !collapsed;
    setCollapsedState(next);
    persist(next);
    if (next) suppressHoverPeek();
    else releaseHoverPeek();
    // Collapsing from pinned: keep the panel on-screen for one frame so the
    // fixed overlay can animate out instead of vanishing.
    setClosing(next && !reducedMotion);
  }, [
    collapsed,
    clearHideTimer,
    persist,
    reducedMotion,
    suppressHoverPeek,
    releaseHoverPeek,
    onToggleMode,
  ]);

  // Release the `closing` frame on the next paint so the slide-out runs.
  React.useEffect(() => {
    if (!closing) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setClosing(false));
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [closing]);

  const openPeek = React.useCallback(() => {
    clearHideTimer();
    if (suppressPeek.current) return;
    setPeeking(true);
  }, [clearHideTimer]);

  // Focus-driven open (keyboard path): bypasses the hover suppression, but
  // ignores the programmatic refocus performed by the Escape handler so
  // closing doesn't immediately re-open.
  const ignoreNextStripFocus = React.useRef(false);
  const onStripFocus = React.useCallback(() => {
    if (ignoreNextStripFocus.current) {
      ignoreNextStripFocus.current = false;
      return;
    }
    clearHideTimer();
    setPeeking(true);
  }, [clearHideTimer]);

  const closePeek = React.useCallback(() => {
    clearHideTimer();
    setPeeking(false);
  }, [clearHideTimer]);

  // Last known pointer position. Mouseleave alone can't be trusted to mean
  // "the pointer left": Radix modal menus set pointer-events:none on the
  // body when they open, which fires a synthetic mouseleave on the panel
  // while the pointer is stationary inside it.
  const lastPointerPos = React.useRef<{ x: number; y: number } | null>(null);

  // True when the point is over the panel, the gap to its right, any open
  // floating layer (popover/menu), or the bridge between panel and layer.
  const pointWithinPeekSurface = React.useCallback((x: number, y: number) => {
    const panelRect = panelRef.current?.getBoundingClientRect();
    if (panelRect && x <= panelRect.right + PEEK_GAP_BUFFER_PX) return true;
    for (const el of document.querySelectorAll(POPPER_SELECTOR)) {
      const r = el.getBoundingClientRect();
      if (
        x >= r.left - PEEK_GAP_BUFFER_PX &&
        x <= r.right + PEEK_GAP_BUFFER_PX &&
        y >= r.top - PEEK_GAP_BUFFER_PX &&
        y <= r.bottom + PEEK_GAP_BUFFER_PX
      ) {
        return true;
      }
      // The spacing between the panel edge and an offset popover counts as
      // inside the surface, so crossing or resting in it never collapses.
      if (
        panelRect &&
        r.left >= panelRect.right &&
        x >= panelRect.right &&
        x <= r.left &&
        y >= r.top - PEEK_GAP_BUFFER_PX &&
        y <= r.bottom + PEEK_GAP_BUFFER_PX
      ) {
        return true;
      }
    }
    return false;
  }, []);

  const scheduleClose = React.useCallback(() => {
    clearHideTimer();
    hideTimer.current = setTimeout(() => {
      // Re-check before hiding: a popover opening (or closing) retargets
      // pointer events and fires boundary events with a stationary pointer.
      // Only hide when the pointer is genuinely outside the peek surface.
      const p = lastPointerPos.current;
      if (p && pointWithinPeekSurface(p.x, p.y)) return;
      setPeeking(false);
    }, PEEK_HIDE_DELAY_MS);
  }, [clearHideTimer, pointWithinPeekSurface]);

  // Escape closes the peek. Focus returns to the edge strip only when it
  // was inside the overlay (keyboard path); hover-peeks leave focus alone.
  React.useEffect(() => {
    if (!peeking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      clearHideTimer();
      suppressHoverPeek();
      setPeeking(false);
      if (panelRef.current?.contains(document.activeElement)) {
        ignoreNextStripFocus.current = true;
        stripRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [peeking, clearHideTimer, suppressHoverPeek]);

  // Release the hover suppression as soon as the pointer genuinely moves.
  // Capture phase so it runs before the strip's own hover handlers.
  React.useEffect(() => {
    if (!collapsed) return;
    const onMove = () => {
      if (suppressPeek.current) releaseHoverPeek();
    };
    document.addEventListener('mousemove', onMove, true);
    return () => document.removeEventListener('mousemove', onMove, true);
  }, [collapsed, releaseHoverPeek]);

  // Popovers opened from the sidebar (workspace switcher, user menu) render
  // in portals OUTSIDE the panel DOM, so the panel's mouseleave alone would
  // collapse the peek while the user is interacting with them. While peeking,
  // a document-level pointer watcher keeps the overlay open whenever the
  // pointer is over the panel, the strip, any floating-layer portal content,
  // or the small gap between the panel and a popover; anywhere else (re)arms
  // the grace-period close.
  React.useEffect(() => {
    if (!collapsed || !peeking) return;
    const withinPeekSurface = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && (panelRef.current?.contains(t) || stripRef.current?.contains(t))) return true;
      if (t?.closest?.(POPPER_SELECTOR)) return true;
      // Rect-based fallback: with a modal floating layer open the body has
      // pointer-events:none, so targets degrade to <html> even over the panel.
      return pointWithinPeekSurface(e.clientX, e.clientY);
    };
    const onPointerMove = (e: PointerEvent) => {
      lastPointerPos.current = { x: e.clientX, y: e.clientY };
      if (withinPeekSurface(e)) clearHideTimer();
      else scheduleClose();
    };
    document.addEventListener('pointermove', onPointerMove, true);
    return () => document.removeEventListener('pointermove', onPointerMove, true);
  }, [collapsed, peeking, clearHideTimer, scheduleClose, pointWithinPeekSurface]);

  // When the peek overlay hides, any popover it spawned is left floating
  // next to a sidebar that no longer exists; dismiss it with a synthetic
  // Escape (Radix floating layers listen on document).
  const prevHiddenRef = React.useRef(false);
  React.useEffect(() => {
    const hiddenNow = collapsed && !(peeking || closing);
    if (hiddenNow && !prevHiddenRef.current && document.querySelector(POPPER_SELECTOR)) {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    }
    prevHiddenRef.current = hiddenNow;
  }, [collapsed, peeking, closing]);

  // Clear any pending hide timer on unmount.
  React.useEffect(() => clearHideTimer, [clearHideTimer]);

  // Keyboard support: when focus leaves the overlay (and the strip), hide it
  // after the same grace period used for the pointer.
  const onPanelBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!collapsed) return;
    const next = e.relatedTarget as Node | null;
    if (next && (panelRef.current?.contains(next) || stripRef.current === next)) return;
    // Radix menus move focus into their portaled content on open; that focus
    // shift must not count as leaving the peek surface.
    if (next instanceof Element && next.closest(POPPER_SELECTOR)) return;
    scheduleClose();
  };

  const overlayShown = peeking || closing;
  const hidden = collapsed && !overlayShown;

  // Rail mode: a narrow in-flow column (no hover-peek, no overlay). The host
  // drives `mode` from the route; docs keeps the default `collapsed` + peek.
  const isRail = modeProp === 'rail';
  const railWidth = '48px';
  const effectiveWidth = isRail ? railWidth : width;

  const value = React.useMemo<SidebarShellContextValue>(
    () => ({
      collapsed,
      peeking,
      mode: isRail ? 'rail' : 'pinned',
      toggle,
      setCollapsed,
      openPeek,
      closePeek,
    }),
    [collapsed, peeking, isRail, toggle, setCollapsed, openPeek, closePeek],
  );

  return (
    <SidebarShellContext.Provider value={value}>
      <div data-slot="sidebar-shell" className={cn('flex', className)}>
        {/* Spacer: reserves the sidebar's in-flow width when pinned and
            animates to zero on collapse so the content reflow follows the
            panel's slide-out. In rail mode the spacer is always at railWidth. */}
        <div
          data-slot="sidebar-shell-spacer"
          className={cn('shrink-0', !reducedMotion && 'transition-[width] duration-200 ease-out')}
          style={{ width: isRail ? railWidth : collapsed ? 0 : width }}
        >
          {/* Panel: in flow when pinned or rail; a fixed full-height overlay
              when collapsed (peek slides it above the content, no reflow). */}
          <div
            ref={panelRef}
            id={panelId}
            data-slot="sidebar-shell-panel"
            inert={!isRail && hidden ? true : undefined}
            aria-hidden={!isRail && hidden ? true : undefined}
            onMouseEnter={!isRail && collapsed ? openPeek : undefined}
            onMouseLeave={!isRail && collapsed ? scheduleClose : undefined}
            onBlur={!isRail ? onPanelBlur : undefined}
            className={cn(
              // Rail mode: always in-flow, narrow, no overlay.
              isRail
                ? 'relative z-30 h-full'
                : collapsed
                  ? 'fixed inset-y-0 left-0 z-50'
                  : 'relative z-30 h-full',
              !isRail && collapsed && overlayShown && 'shadow-lg',
              !isRail &&
                collapsed &&
                !reducedMotion &&
                'transition-transform duration-200 ease-out',
              !isRail && hidden && '-translate-x-full',
            )}
            style={{ width: effectiveWidth }}
          >
            {sidebar}
          </div>
        </div>

        {/* Edge strip: invisible, a few px wide, full height. Hover or focus
            reveals the overlay; click/Enter pins the sidebar back open. Kept
            in the tab order so the collapsed nav stays keyboard-reachable.
            Not rendered in rail mode (the rail is always visible). */}
        {collapsed && !isRail ? (
          <button
            ref={stripRef}
            type="button"
            aria-label={label}
            aria-expanded={peeking}
            aria-controls={panelId}
            onMouseEnter={openPeek}
            onMouseMove={openPeek}
            onMouseLeave={scheduleClose}
            onFocus={onStripFocus}
            onClick={toggle}
            data-slot="sidebar-shell-edge-strip"
            className={cn(
              'fixed inset-y-0 left-0 z-40 w-4 cursor-default opacity-0 outline-none',
              'focus-visible:bg-selection focus-visible:ring-ring focus-visible:opacity-100 focus-visible:ring-2',
            )}
          />
        ) : null}

        {/* Content column. */}
        <div data-slot="sidebar-shell-content" className="flex min-h-0 min-w-0 flex-1 flex-col">
          {children}
        </div>
      </div>
    </SidebarShellContext.Provider>
  );
}
