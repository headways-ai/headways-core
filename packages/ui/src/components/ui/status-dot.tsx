import * as React from 'react';

import { cn } from '../../utils';

/**
 * StatusDot renders a small diamond (a square rotated 45 degrees), the brand
 * shape for every status indicator: online/active, installed, run health,
 * presence, and similar signals.
 *
 * Color comes from the caller via `className` (background token classes such
 * as `bg-brand`, `bg-info`, `bg-foreground-lighter/40`), so existing semantic
 * colors carry over exactly.
 *
 * Sizing: a rotated square reads ~1.4x wider than a circle with the same side
 * length, so a `scale-[.8]` correction is built in. The diamond's diagonal
 * ends up ~1.13x the old circle's diameter while keeping the same layout box,
 * which optically matches the circles these replace. Tailwind v4 implements
 * `rotate-*`/`scale-*` as the standalone `rotate`/`scale` CSS properties, so
 * transform-based animations (`animate-ping`) still compose with the shape.
 */
const SIZE_CLASSES = {
  sm: 'size-1.5',
  default: 'size-2',
  lg: 'size-2.5',
} as const;

export type StatusDotSize = keyof typeof SIZE_CLASSES;

function StatusDot({
  size = 'default',
  className,
  ...props
}: React.ComponentProps<'span'> & {
  size?: StatusDotSize;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="status-dot"
      className={cn('inline-block shrink-0 scale-[.8] rotate-45', SIZE_CLASSES[size], className)}
      {...props}
    />
  );
}

export { StatusDot };
