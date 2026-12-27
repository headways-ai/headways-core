import * as React from 'react';

import { cn } from '../../utils';
import { Button } from './button';

/**
 * IconButton — the canonical icon-only button.
 *
 * A square button whose required `label` is used both as the accessible name
 * (aria-label) and as the styled hover tooltip (above, 500ms) inherited from the
 * Button primitive. Use this anywhere an icon stands in for a label so the
 * tooltip behaviour is automatic and consistent.
 *
 * Variants mirror the primary Button colour set (all with light/dark support):
 *   - plain   → `variant="ghost"` (default; transparent, hover background)
 *   - outlined → `variant="outline"` (bordered)
 *   - filled  → `variant="primary"` / `"brand"` / `"destructive"` (colour fill)
 */
function IconButton({
  label,
  size = 'icon-sm',
  variant = 'ghost',
  className,
  tooltip,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'aria-label' | 'tooltip' | 'children'> & {
  label: string;
  children: React.ReactNode;
  /**
   * Overrides the hover tooltip (which otherwise mirrors `label`). Use for a
   * disabled action that needs to explain why, e.g. "Only org admins can …".
   */
  tooltip?: React.ReactNode;
}) {
  return (
    <Button
      aria-label={label}
      size={size}
      variant={variant}
      // Icon buttons get a tighter 1px focus ring than the default 2px.
      className={cn('focus-visible:ring-1 focus-visible:ring-offset-1', className)}
      tooltip={tooltip}
      {...props}
    />
  );
}

export { IconButton };
