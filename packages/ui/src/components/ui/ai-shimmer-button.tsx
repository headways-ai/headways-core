import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '../../utils';

/**
 * AIShimmerButton: small icon-button with a shimmer animation that scans
 * across the surface. Visual cue for "AI is available here" affordances.
 *
 * The surface uses a gradient from `--brand-default` to `--brand-200` (tokens
 * defined in theme.css). A white-alpha highlight is animated across it via the
 * `shimmer-sweep` keyframes (also in theme.css), which automatically pause
 * under `prefers-reduced-motion: reduce`.
 *
 * Pass the icon as `children`. The UI package stays icon-library-agnostic.
 */
const aiShimmerButtonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md text-foreground-contrast transition-colors duration-200 ease-in-out outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 bg-gradient-to-br from-[var(--brand-default)] to-[var(--brand-200)] hover:brightness-110 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      size: {
        'icon-xs': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-7',
        icon: 'size-9',
        'icon-md': 'size-9',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: {
      size: 'icon-sm',
    },
  },
);

function AIShimmerButton({
  className,
  size = 'icon-sm',
  children,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof aiShimmerButtonVariants>) {
  // No asChild here: the decorative shimmer spans are always rendered as
  // children, and Radix Slot cannot slot onto multiple children.
  return (
    <button
      data-slot="ai-shimmer-button"
      data-size={size}
      className={cn(aiShimmerButtonVariants({ size, className }))}
      {...props}
    >
      {/* Shimmer highlight. Pointer-events-none so the underlying button still
          receives clicks. Width is intentionally narrow; the keyframes sweep
          it from off-screen-left to off-screen-right every 1.2s. */}
      <span
        aria-hidden="true"
        className="ai-shimmer-sweep pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/60 to-transparent"
      />
      <span className="relative z-10 inline-flex items-center justify-center">{children}</span>
    </button>
  );
}

export { AIShimmerButton, aiShimmerButtonVariants };
