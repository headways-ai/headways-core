import * as React from 'react';

import { cn } from './utils';

/**
 * ActionBar: the structural global action bar shared by the web app and the
 * docs site. It owns ONLY the chrome contract (h-topbar height, bottom
 * border, surface background, slot layout) so both apps line up with the
 * sidebar's header cell by construction.
 *
 * Anatomy: [leading] (optional, pl-3) | main zone (flex-1, px-6) | [actions]
 * (optional, right-aligned, pl-4 pr-6; pr-6 matches the main zone's left
 * padding so left and right inner edges are visually symmetric at 24px).
 * Hosts keep full ownership of the content rendered into each slot.
 */
export interface ActionBarProps {
  /** Leading slot (e.g. sidebar collapse toggle) before the main zone. */
  leading?: React.ReactNode;
  /** Main zone content: page title, breadcrumbs, or section tabs. */
  children?: React.ReactNode;
  /** Right-aligned actions (buttons, theme toggle, auth links). */
  actions?: React.ReactNode;
  className?: string;
}

export function ActionBar({ leading, children, actions, className }: ActionBarProps) {
  return (
    <header
      data-slot="action-bar"
      className={cn(
        'border-default bg-surface-100 text-foreground',
        'h-topbar flex shrink-0 items-center border-b',
        className,
      )}
    >
      {leading ? <div className="flex shrink-0 items-center pl-3">{leading}</div> : null}

      {/* Main zone */}
      <div className="flex h-full min-w-0 flex-1 items-center px-6">{children}</div>

      {/* Right zone */}
      {actions ? (
        <div className="flex h-full shrink-0 items-center gap-2 pl-4 pr-6">{actions}</div>
      ) : null}
    </header>
  );
}
