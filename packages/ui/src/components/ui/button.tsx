import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';

import { cn } from '../../utils';
import {
  controlHeight,
  controlSquare,
  controlText,
  touchTargetClasses,
  type TouchTarget,
} from './control-size';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip';

/**
 * Button — design-spec-aligned variant recipes.
 *
 * Variant surface mirrors design-spec (default | primary | secondary | outline |
 * ghost | destructive | warning | link) so cross-product components stay
 * portable.
 *
 * Focus ring uses --ring (brand-500 in light, brand-default in dark) per the
 * a11y bar in the parity PRD.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md text-sm font-bold whitespace-nowrap transition-colors duration-200 ease-in-out outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        /* ── design-spec variant surface ── */
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
        secondary:
          'bg-secondary text-secondary-foreground border border-border dark:border-[var(--border-stronger)] hover:bg-secondary/80',
        outline:
          'border border-border dark:border-[var(--border-stronger)] bg-[var(--button-outline-bg)] text-foreground hover:bg-accent hover:text-accent-foreground dark:hover:border-[var(--border-button-hover)]',
        /* --accent sits ~1pt from the dark top-bar surface, so it reads as no hover. */
        ghost: 'hover:bg-[var(--background-overlay-hover)] hover:text-foreground',
        destructive:
          'bg-destructive text-destructive-foreground hover:bg-destructive/90 border border-destructive',
        warning:
          'bg-[var(--warning-default)] text-[var(--badge-ink)] hover:bg-[var(--warning-600)] border border-[var(--warning-default)]',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        /* Heights come from the shared ladder; only horizontal padding is Button's own. */
        xs: `${controlHeight.xs} ${controlText.xs} gap-1 rounded-md px-2 has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3`,
        sm: `${controlHeight.sm} ${controlText.sm} rounded-md px-2.5`,
        md: `${controlHeight.md} ${controlText.md} rounded-md px-3`,
        lg: `${controlHeight.lg} ${controlText.lg} rounded-md px-4 has-[>svg]:px-3`,
        xl: `${controlHeight.xl} ${controlText.xl} rounded-md px-4`,
        '2xl': `${controlHeight['2xl']} ${controlText['2xl']} rounded-md px-8 has-[>svg]:px-6`,
        /** @deprecated Use `lg`. Kept so bare call sites keep their height. */
        default: `${controlHeight.lg} ${controlText.lg} rounded-md px-4 has-[>svg]:px-3`,
        /* Icon rungs; `icon-sm` sits on `md` because a 28px square is too small to hit. */
        icon: controlSquare.lg,
        'icon-xs': `${controlSquare.xs} rounded-md [&_svg:not([class*='size-'])]:size-3`,
        'icon-sm': controlSquare.md,
        'icon-md': controlSquare.lg,
        'icon-lg': controlSquare.xl,
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  tooltip,
  title,
  touchTarget = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    /**
     * Styled hover tooltip (above, 500ms). Icon-size buttons fall back to their
     * `aria-label`, so every icon button gets a tooltip for free — replacing the
     * native `title` tooltip rather than doubling it.
     */
    tooltip?: React.ReactNode;
    /**
     * Grow to the 44px minimum hit area on mobile, back to the `size` height
     * from `sm` up. Use this instead of writing `min-h-11` at the call site.
     */
    touchTarget?: TouchTarget;
  }) {
  const Comp = asChild ? Slot : 'button';

  // Icon-only buttons have no visible text, so their `aria-label` is the natural
  // tooltip. Any button can also opt in explicitly via the `tooltip` prop.
  const isIcon = typeof size === 'string' && size.startsWith('icon');
  // When this button is the asChild trigger of a menu/popover/select, Radix
  // merges `aria-haspopup` onto it. Wrapping such a button in a Tooltip would
  // break the trigger's ref/state forwarding, so skip the styled tooltip there
  // (the popup itself already labels the action).
  const isPopupTrigger = props['aria-haspopup'] != null;
  const tip = isPopupTrigger
    ? undefined
    : (tooltip ?? (isIcon ? (props['aria-label'] as React.ReactNode) : undefined));

  // Native `disabled` sets pointer-events:none, which stops the styled tooltip
  // from firing on hover. When a disabled button carries a tooltip (to explain
  // why it's disabled), use aria-disabled + data-disabled styling instead so
  // the hover stays live. The variant classes mirror the `disabled:` ones.
  const disabledWithTooltip = Boolean(props.disabled && tip);
  const button = (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-disabled={disabledWithTooltip || undefined}
      aria-disabled={disabledWithTooltip || undefined}
      disabled={disabledWithTooltip ? undefined : props.disabled}
      onClick={disabledWithTooltip ? undefined : props.onClick}
      // Drop the native title when we render a styled tooltip so the OS tooltip
      // doesn't stack on top of ours.
      title={tip ? undefined : title}
      className={cn(
        buttonVariants({ variant, size }),
        touchTargetClasses(touchTarget),
        disabledWithTooltip && 'cursor-not-allowed opacity-50',
        className,
      )}
      {...props}
    />
  );

  if (!tip) return button;

  return (
    <TooltipProvider delayDuration={500}>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {tip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export { Button, buttonVariants };
