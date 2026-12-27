'use client';

import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';

import { cn } from './utils';
import { usePrefersReducedMotion } from './use-prefers-reduced-motion';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './components/ui/tooltip';

/** Hover delay before a rail item's label tooltip appears. */
const RAIL_TOOLTIP_DELAY_MS = 200;
/**
 * Rail items end 8px inside the nav's right border and the tooltip adds its
 * arrow's height on top of this, which puts the arrow tip 4px past the border.
 */
const RAIL_TOOLTIP_OFFSET = 6;

/** True inside PageSidebar, which provides one shared tooltip delay for all rail items. */
const RailTooltipScope = React.createContext(false);

/** In rail mode, labels live in a tooltip to the right of the nav. */
export function RailTooltip({
  label,
  rail,
  children,
}: {
  label: string;
  rail: boolean;
  children: React.ReactElement;
}) {
  const scoped = React.useContext(RailTooltipScope);
  if (!rail) return children;
  const tooltip = (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={RAIL_TOOLTIP_OFFSET}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
  if (scoped) return tooltip;
  return <TooltipProvider delayDuration={RAIL_TOOLTIP_DELAY_MS}>{tooltip}</TooltipProvider>;
}

/**
 * Anchor-compatible link component. Pass a React Router or Next.js Link
 * here; defaults to a plain <a>. Any extra props that the host link wants
 * (e.g. Next's `prefetch`, RR's `to`) can be funneled in by wrapping at
 * the call site.
 */
type AnchorProps = React.AnchorHTMLAttributes<HTMLAnchorElement>;
export type LinkComponent = React.ComponentType<AnchorProps & { href: string }>;

const DefaultLink: LinkComponent = ({ href, children, ...rest }) => (
  <a href={href} {...rest}>
    {children}
  </a>
);

/**
 * Optional icon component. Accepts any SVG-element-returning component
 * (lucide-react icons, the Headways `#app/ui/icons` set, etc.). Sized by
 * the consumer through the `iconSize` prop.
 */
export type SidebarIcon = React.ComponentType<React.SVGProps<SVGSVGElement>>;

export interface PageSidebarItem {
  label: string;
  href: string;
  /** Optional leading icon. */
  icon?: SidebarIcon;
  badge?: string;
  badgeVariant?: 'new' | 'beta' | 'default';
  /** Numeric count rendered as a circular badge on the row's right edge. */
  count?: number;
  external?: boolean;
  /**
   * When true, `currentPath` must equal `href` exactly for the item to
   * read as active. Use for index routes (e.g. `/home`) so they don't
   * match every nested route. Mirrors React Router's `end` prop.
   */
  end?: boolean;
  /**
   * Path prefixes this item must NOT claim even though they sit under its
   * `href` — for a sibling nav entry that owns that subtree (e.g. Connectors
   * yielding `/settings/connectors/data-sync` to the Data sync item).
   */
  notPrefixes?: string[];
  /**
   * Action callback for non-navigational rows (e.g. Sign out). When set the
   * item renders as a button instead of a link and never reads as active.
   */
  onSelect?: () => void;
}

export interface PageSidebarSection {
  /** Optional section heading shown above the items. */
  title?: string;
  /**
   * Optional icon rendered in a small tinted square before the heading, so a
   * group reads as a section rather than another nav row. Section icons should
   * differ from the item icons beneath them.
   */
  titleIcon?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  items: PageSidebarItem[];
  /**
   * Render a horizontal divider above this section. Useful to break up
   * grouped nav lists without an explicit heading.
   */
  dividerBefore?: boolean;
  /**
   * Optional action rendered right-aligned (ml-auto) in the title row,
   * e.g. a "+" button that starts a new item for the section. The title
   * row's typography and spacing are unchanged when absent.
   */
  titleAction?: React.ReactNode;
  /**
   * Progressively fade the last few rows toward transparent, so a long list
   * (e.g. Recents) reads as trailing off rather than ending abruptly. Only
   * kicks in past a handful of items; short lists render at full opacity.
   */
  fadeTail?: boolean;
  /**
   * Rendered in place of the item list when `items` is empty (and no custom
   * `children`). Gives a section like Recents a "nothing yet" affordance
   * instead of a bare heading.
   */
  emptyState?: React.ReactNode;
}

/**
 * A `fadeTail` section scrolls its items internally with the header pinned
 * above. The bottom ~3rem of the scroll area masks to transparent so a long
 * list dissolves into the surface instead of cutting off on a hard edge — a
 * single container-level fade, not per-row opacity.
 */
const FADE_TAIL_MASK = 'linear-gradient(to bottom, black calc(100% - 3rem), transparent)';

interface BadgeProps {
  text: string;
  variant?: 'new' | 'beta' | 'default';
}

function SidebarBadge({ text, variant = 'default' }: BadgeProps) {
  return (
    <span
      className={cn(
        'ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase',
        variant === 'new' && 'bg-brand-500 text-brand-600',
        variant === 'beta' && 'bg-surface-400 text-foreground-muted',
        variant === 'default' && 'bg-surface-300 text-foreground-lighter',
      )}
    >
      {text}
    </span>
  );
}

export interface PageSidebarProps {
  /**
   * Optional internal header label. When omitted, the sidebar renders no
   * header row — useful when the host already provides a top action bar
   * above the sidebar column (Headways shell pattern).
   */
  title?: string;
  sections?: PageSidebarSection[];
  /**
   * Custom scrollable nav content. When provided it replaces the flat
   * `sections` rendering inside the scroll area; the structural shell
   * (surface, borders, header cell, slots) stays identical. The docs site
   * uses this to render its recursive page tree.
   */
  children?: React.ReactNode;
  /**
   * Extra classes for the scrollable nav container (e.g. horizontal padding
   * or scrollbar-gutter overrides). Merged after the structural defaults.
   */
  contentClassName?: string;
  collapsible?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  className?: string;
  /**
   * Optional anchor-compatible link component. Defaults to a plain <a>.
   * Pass a React Router `Link` or Next.js `Link` to integrate routing.
   */
  linkComponent?: LinkComponent;
  /**
   * Current URL path used to compute the active item. Pass `useLocation().pathname`
   * (React Router) or `usePathname()` (Next.js) at the call site.
   */
  currentPath?: string;
  /**
   * Slot rendered at the very top of the sidebar column, above the nav.
   * PageSidebar owns the cell's structural container (h-topbar height +
   * bottom border, matching the ActionBar) so the chrome lines up across
   * hosts by construction; the slot provides only the cell's content
   * (logo, workspace selector, toggles).
   */
  headerSlot?: React.ReactNode;
  /**
   * Slot for the sidebar collapse/pin control, rendered right-aligned in
   * the header cell (after the `headerSlot` content, pushed with ml-auto).
   * Pass `<SidebarShellToggle />` from `@repo/ui/sidebar-shell` to wire it
   * to the shared collapse/peek controller.
   */
  collapseToggle?: React.ReactNode;
  /**
   * Slot rendered above the footer with a top border. Reference uses this
   * for branch / IDE status indicators.
   */
  statusSlot?: React.ReactNode;
  /**
   * Slot rendered at the very bottom of the sidebar with a top border.
   * Reference uses this for the user profile + theme toggle row.
   */
  footerSlot?: React.ReactNode;
  /**
   * Icon size (px) for items with an `icon`. Default 16.
   */
  iconSize?: number;
  /**
   * Background surface token class. Defaults to `bg-surface-75` to match
   * the reference. Headways shell passes `bg-surface-100` so the sidebar
   * and global top bar read as a single continuous surface.
   */
  surfaceClassName?: string;
  /**
   * When true, renders a narrow icon-only column (≈48px) with no labels,
   * no section titles, and no counts. Items without icons are hidden.
   * The header shrinks to the toggle only; the footer shows the avatar.
   * Driven by SidebarShell's `rail` mode.
   */
  rail?: boolean;
  /**
   * Optional secondary nav panel (e.g. a super-admin or sub-area nav).
   * When `active`, the main nav slides left out of view and this panel
   * slides in from the right; deactivating slides the main nav back.
   * Header/status/footer slots stay put — only the nav list area moves.
   */
  secondaryPanel?: {
    active: boolean;
    sections: PageSidebarSection[];
    /**
     * Custom content for the secondary panel, replacing `sections` when
     * provided. Used by hosts that render their own nav structure (e.g. the
     * KB folder/page tree) instead of a flat item list.
     */
    children?: React.ReactNode;
  };
}

export function PageSidebar({
  title,
  sections = [],
  children,
  contentClassName,
  collapsible = false,
  collapsed = false,
  onCollapsedChange,
  className,
  linkComponent: LinkCmp = DefaultLink,
  currentPath = '',
  headerSlot,
  collapseToggle,
  statusSlot,
  footerSlot,
  iconSize = 16,
  surfaceClassName = 'bg-surface-75',
  rail = false,
  secondaryPanel,
}: PageSidebarProps) {
  const prefersReducedMotion = usePrefersReducedMotion();

  const isActive = (item: PageSidebarItem) => {
    if (item.onSelect) return false;
    if (item.notPrefixes?.some((p) => currentPath.startsWith(p))) return false;
    if (item.end) return currentPath === item.href;
    return (
      currentPath === item.href || (item.href.length > 0 && currentPath.startsWith(`${item.href}/`))
    );
  };

  const hasFadeTail = sections.some((s) => s.fadeTail);

  const renderSections = (list: PageSidebarSection[]) =>
    list
      // In rail mode, hide sections whose items all lack icons (e.g. Recents).
      .filter((section) => !rail || section.items.some((item) => item.icon))
      .map((section, i) => (
        <div
          key={i}
          className={cn(
            section.fadeTail && 'flex min-h-0 flex-1 flex-col',
            hasFadeTail && !section.fadeTail && 'shrink-0',
            i > 0 && 'mt-2',
          )}
        >
          {!rail && section.dividerBefore ? (
            <div className="border-default mx-3 my-3 border-t" />
          ) : null}
          {/* In rail mode, suppress section titles and title actions. */}
          {!rail && section.title && (
            <div className="mb-1 flex shrink-0 items-center gap-2 px-5 pt-3 pb-1">
              {section.titleIcon ? (
                <span className="bg-surface-300 text-foreground-lighter flex size-5 shrink-0 items-center justify-center rounded-[5px]">
                  {React.createElement(section.titleIcon, {
                    width: 13,
                    height: 13,
                    'aria-hidden': true,
                  })}
                </span>
              ) : null}
              <span className="text-foreground-lighter text-[11px] font-semibold tracking-[0.12em] uppercase">
                {section.title}
              </span>
              {section.titleAction ? (
                <span className="ml-auto flex shrink-0 items-center">{section.titleAction}</span>
              ) : null}
            </div>
          )}
          {section.items.length > 0 ? (
            <ul
              className={cn(
                'space-y-px',
                rail ? 'flex flex-col items-center px-1' : 'px-3',
                section.fadeTail && 'min-h-0 flex-1 overflow-y-auto',
              )}
              style={
                section.fadeTail
                  ? { maskImage: FADE_TAIL_MASK, WebkitMaskImage: FADE_TAIL_MASK }
                  : undefined
              }
            >
              {section.items
                // In rail mode, skip items without icons.
                .filter((item) => !rail || item.icon)
                .map((item) => {
                  const active = isActive(item);
                  const Icon = item.icon;
                  return (
                    <li key={item.href} className="relative">
                      {prefersReducedMotion ? (
                        active && (
                          <div
                            className="bg-selection absolute inset-0 rounded-md"
                            style={{ borderRadius: 'var(--radius-md)' }}
                          />
                        )
                      ) : (
                        <AnimatePresence>
                          {active && (
                            <motion.div
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: 0.15, ease: 'easeOut' }}
                              className="bg-selection absolute inset-0 rounded-md"
                              style={{ borderRadius: 'var(--radius-md)' }}
                            />
                          )}
                        </AnimatePresence>
                      )}
                      <RailTooltip label={item.label} rail={rail}>
                        {item.onSelect ? (
                          <button
                            type="button"
                            onClick={item.onSelect}
                            aria-label={item.label}
                            className={cn(
                              'relative flex items-center rounded-md text-sm transition-colors',
                              rail
                                ? 'h-8 w-8 items-center justify-center'
                                : 'w-full gap-2.5 px-2 py-1.5 text-left',
                              'text-foreground-lighter hover:bg-overlay-hover hover:text-foreground',
                            )}
                          >
                            {Icon ? (
                              <Icon
                                width={iconSize}
                                height={iconSize}
                                className="shrink-0"
                                aria-hidden="true"
                              />
                            ) : null}
                            {!rail && <span className="flex-1 truncate">{item.label}</span>}
                          </button>
                        ) : (
                          <LinkCmp
                            href={item.href}
                            target={item.external ? '_blank' : undefined}
                            rel={item.external ? 'noopener noreferrer' : undefined}
                            aria-current={active ? 'page' : undefined}
                            aria-label={rail ? item.label : undefined}
                            className={cn(
                              'relative flex items-center rounded-md text-sm transition-colors',
                              rail ? 'h-8 w-8 items-center justify-center' : 'gap-2.5 px-2 py-1.5',
                              active
                                ? 'text-foreground font-semibold'
                                : 'text-foreground-lighter hover:bg-overlay-hover hover:text-foreground',
                            )}
                          >
                            {Icon ? (
                              <Icon
                                width={iconSize}
                                height={iconSize}
                                className="shrink-0"
                                aria-hidden="true"
                              />
                            ) : null}
                            {/* In rail mode, suppress labels, badges, and counts. */}
                            {!rail && <span className="flex-1 truncate">{item.label}</span>}
                            {!rail && item.badge && (
                              <SidebarBadge text={item.badge} variant={item.badgeVariant} />
                            )}
                            {!rail && typeof item.count === 'number' && (
                              <span
                                className={cn(
                                  'ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-[11px] leading-none font-bold',
                                  item.count > 0
                                    ? 'bg-foreground text-brand-400'
                                    : 'bg-surface-300 text-foreground-lighter',
                                )}
                              >
                                {item.count > 99 ? '99+' : item.count}
                              </span>
                            )}
                            {!rail && item.external && (
                              <ExternalLink
                                size={12}
                                className="text-foreground-muted shrink-0"
                                aria-hidden="true"
                              />
                            )}
                          </LinkCmp>
                        )}
                      </RailTooltip>
                    </li>
                  );
                })}
            </ul>
          ) : section.emptyState ? (
            !rail ? (
              <div className="text-foreground-muted px-5 py-1 text-sm">{section.emptyState}</div>
            ) : null
          ) : null}
        </div>
      ));

  // Rail mode: narrow icon-only column. Items without icons are hidden;
  // Recents (typically icon-less) are hidden entirely; labels, badges,
  // and counts are suppressed.
  const railWidth = 'w-12';

  return (
    <TooltipProvider delayDuration={RAIL_TOOLTIP_DELAY_MS}>
      <RailTooltipScope.Provider value={true}>
        <div
          data-slot="page-sidebar"
          className={cn(
            'border-default text-foreground flex h-full flex-col border-r transition-[width] duration-200',
            surfaceClassName,
            collapsed ? 'w-0 overflow-hidden border-none' : rail ? railWidth : 'w-64',
            className,
          )}
        >
          {/* Header cell: structural container owned here (h-topbar + border-b,
          matching the ActionBar) so every host's logo cell lines up with the
          action bar by construction. In rail mode, only the toggle is shown. */}
          {headerSlot || collapseToggle ? (
            // Expanded geometry lines the cell up with the nav list below: px-3
            // matches the item list's inset, gap-2 gives the workspace selector
            // its 8px on both sides, and the 32px toggle's right edge lands on the
            // same inset as item trailing content (its centered glyph ends up at
            // the items' 20px content line).
            <div
              data-slot="page-sidebar-header"
              className={cn(
                'border-default h-topbar flex shrink-0 items-center border-b',
                rail ? 'justify-center px-1' : 'gap-2 px-3',
              )}
            >
              {rail ? (
                collapseToggle ? (
                  <div className="flex shrink-0 items-center">{collapseToggle}</div>
                ) : null
              ) : (
                <>
                  {headerSlot}
                  {collapseToggle ? (
                    <div className="ml-auto flex shrink-0 items-center">{collapseToggle}</div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          {/* Header: section title + collapse toggle. Omitted in rail mode or
          when no title is provided. */}
          {title && !rail ? (
            <div className="border-default flex h-12 shrink-0 items-center justify-between border-b px-5">
              <span className="text-foreground text-sm font-semibold">{title}</span>
              {collapsible && (
                <button
                  type="button"
                  onClick={() => onCollapsedChange?.(!collapsed)}
                  className="text-foreground-muted hover:bg-overlay-hover hover:text-foreground flex h-6 w-6 items-center justify-center rounded"
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                >
                  <ChevronLeft size={14} />
                </button>
              )}
            </div>
          ) : null}

          {/* Nav: custom content when provided, flat sections otherwise. With a
          secondaryPanel, the two nav lists sit side by side in a clipped
          track that slides left when the panel is active. */}
          {secondaryPanel ? (
            <div className="relative min-h-0 flex-1 overflow-hidden">
              <div
                className={cn(
                  'flex h-full',
                  !prefersReducedMotion && 'transition-transform duration-300 ease-out',
                  secondaryPanel.active && '-translate-x-full',
                )}
              >
                <div
                  className={cn(
                    // With a fadeTail section the pane stops being the scroll
                    // container — the section scrolls itself, header pinned.
                    hasFadeTail
                      ? 'flex h-full w-full shrink-0 flex-col overflow-hidden py-3'
                      : 'h-full w-full shrink-0 overflow-y-auto py-3',
                    contentClassName,
                  )}
                  inert={secondaryPanel.active || undefined}
                >
                  {children ?? renderSections(sections)}
                </div>
                <div
                  className={cn('h-full w-full shrink-0 overflow-y-auto py-3', contentClassName)}
                  inert={!secondaryPanel.active || undefined}
                >
                  {secondaryPanel.children ?? renderSections(secondaryPanel.sections)}
                </div>
              </div>
            </div>
          ) : (
            <div
              className={cn(
                hasFadeTail
                  ? 'flex min-h-0 flex-1 flex-col overflow-hidden py-3'
                  : 'flex-1 overflow-y-auto py-3',
                contentClassName,
              )}
            >
              {children ?? renderSections(sections)}
            </div>
          )}

          {/* Status slot — branch indicator, IDE status, etc. Hidden in rail mode
          (those items don't fit a 48px icon column). */}
          {statusSlot && !rail ? (
            <div className="border-default border-t px-2 py-2">{statusSlot}</div>
          ) : null}

          {/* Footer slot — user profile + theme toggle row. In rail mode it's
          centered (the host renders an avatar-only trigger). */}
          {footerSlot ? (
            <div
              className={cn(
                'border-default border-t',
                rail ? 'flex items-center justify-center py-2' : 'px-2 py-2',
              )}
            >
              {footerSlot}
            </div>
          ) : null}
        </div>
      </RailTooltipScope.Provider>
    </TooltipProvider>
  );
}

/* ----------------------------------------------------------------
   Collapsed hint — a small bar shown when sidebar is collapsed,
   with a toggle button to re-expand.
   ---------------------------------------------------------------- */
interface CollapsedHintProps {
  onExpand: () => void;
}

export function PageSidebarCollapsedHint({ onExpand }: CollapsedHintProps) {
  return (
    <div className="border-default flex h-full w-6 shrink-0 items-start border-r pt-3">
      <button
        type="button"
        onClick={onExpand}
        className="text-foreground-muted hover:text-foreground flex h-10 w-6 items-center justify-center"
        aria-label="Expand sidebar"
      >
        <ChevronRight size={14} />
      </button>
    </div>
  );
}
