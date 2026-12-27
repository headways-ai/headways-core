import * as React from 'react';
import { cn } from '../../utils';
import { Separator } from './separator';

/* ─── AppLayout: the outermost flex container ─── */
function AppLayout({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="app-layout"
      // overflow-x-hidden prevents the 256px AppSidebar from pushing
      // horizontal scroll at narrow viewports (<375px); AppMain remains
      // the scroll container for its own content via min-w-0.
      className={cn('bg-background text-foreground flex min-h-dvh overflow-x-hidden', className)}
      {...props}
    />
  );
}

/* ─── AppSidebar: 256px sticky sidebar with defined structure ───
 *
 * Structure (top to bottom):
 *   1. header — logo or org switcher area (border-bottom separator)
 *   2. children — scrollable nav body (groups + links, composable)
 *   3. bottom — pinned nav items below scrollable area (e.g. Settings)
 *   4. footer — user menu area (border-top separator)
 *
 * Only `children` (the nav content) is required. All slots are composable.
 */
function AppSidebar({
  header,
  bottom,
  footer,
  className,
  children,
  ...props
}: React.ComponentProps<'aside'> & {
  header?: React.ReactNode;
  bottom?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <aside
      data-slot="app-sidebar"
      className={cn(
        'border-border bg-background text-foreground sticky top-0 flex h-screen w-64 min-w-64 flex-col border-r text-sm',
        className,
      )}
      style={{ fontFamily: 'var(--font-heading)' }}
      aria-label="Main navigation"
      {...props}
    >
      {header && (
        <>
          <div className="border-border flex items-center gap-2 border-b px-2 py-2.5">{header}</div>
        </>
      )}
      <div className="flex flex-1 flex-col overflow-y-auto">
        <nav className="flex-1 p-2">{children}</nav>
        {bottom && <div className="mt-auto p-2">{bottom}</div>}
      </div>
      {footer && (
        <>
          <Separator />
          <div className="flex items-center gap-2 px-2.5 py-3">{footer}</div>
        </>
      )}
    </aside>
  );
}

/* ─── AppTopBar: 56px header bar with border-b ─── */
function AppTopBar({ className, children, ...props }: React.ComponentProps<'header'>) {
  return (
    <header
      data-slot="app-topbar"
      className={cn(
        'border-border bg-background flex h-14 items-center justify-between border-b px-6 text-sm',
        className,
      )}
      style={{ fontFamily: 'var(--font-heading)' }}
      {...props}
    >
      {children}
    </header>
  );
}

/* ─── AppMain: flex-1 content area to the right of sidebar ─── */
function AppMain({ className, ...props }: React.ComponentProps<'main'>) {
  return (
    <main
      data-slot="app-main"
      className={cn('flex min-w-0 flex-1 flex-col', className)}
      {...props}
    />
  );
}

/* ─── NavItem: sidebar navigation link (styling only, no router) ─── */
function NavItem({
  active,
  className,
  children,
  ...props
}: React.ComponentProps<'a'> & { active?: boolean }) {
  return (
    <a
      data-slot="nav-item"
      data-active={active || undefined}
      className={cn(
        'focus-visible:ring-ring flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-semibold no-underline transition-colors outline-none focus-visible:ring-2',
        active
          ? 'bg-accent text-foreground font-semibold'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        className,
      )}
      {...props}
    >
      {children}
    </a>
  );
}

/* ─── NavGroup: section header in sidebar ─── */
function NavGroup({
  label,
  className,
  children,
  ...props
}: React.ComponentProps<'div'> & { label?: string }) {
  return (
    <div data-slot="nav-group" className={cn('py-1', className)} {...props}>
      {label && (
        <p className="text-muted-foreground text-2xs px-2.5 pt-3 pb-1 font-semibold tracking-wide uppercase">
          {label}
        </p>
      )}
      {children}
    </div>
  );
}

export { AppLayout, AppSidebar, AppTopBar, AppMain, NavItem, NavGroup };
