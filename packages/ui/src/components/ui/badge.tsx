import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';

import { cn } from '../../utils';
import { StatusDot } from './status-dot';

/**
 * Badge — design-spec-aligned variant recipes.
 *
 * Recipes are grouped into three maps below; the cva variant set is their
 * union, and the exported name lists (BADGE_SEMANTIC_VARIANTS /
 * BADGE_PALETTE_VARIANTS) are derived from the same maps. The docs showcase and
 * Storybook stories map over those lists, so adding or removing a variant here
 * propagates to both with no hand-editing.
 *
 * Focus ring uses --ring per the a11y bar in the parity PRD.
 */
const BADGE_BASE =
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[4px] border font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-invalid:border-destructive aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3';

/**
 * Semantic variants — communicate state. success shares the palette green;
 * warning carries ink on its tinted fill; destructive carries light text.
 */
const SEMANTIC_RECIPES = {
  default: 'border-primary bg-primary text-primary-foreground [a&]:hover:bg-primary/90',
  muted: 'border-secondary bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90',
  outline:
    'border-border bg-transparent text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground',
  destructive:
    'border-destructive bg-destructive text-[var(--foreground-contrast)] [a&]:hover:bg-destructive/90',
  warning: 'border-[var(--warning-600)] bg-[var(--warning-600)] text-[var(--badge-ink)]',
  success: 'border-[var(--chart-1)] bg-[var(--chart-1)] text-white dark:text-[var(--badge-ink)]',
} as const;

/**
 * Palette variants — categorical hues from the chart palette, named to match
 * their rendered color (--chart-1 green … --chart-5 red), plus the neutrals
 * black and white. Chart tokens only lighten per theme now (hue is stable), so
 * each hue takes white text in light mode and ink in dark; both clear WCAG AA.
 */
const PALETTE_RECIPES = {
  green: 'border-(--chart-1) bg-(--chart-1) text-white dark:text-(--badge-ink)',
  blue: 'border-(--chart-2) bg-(--chart-2) text-white dark:text-(--badge-ink)',
  orange: 'border-(--chart-3) bg-(--chart-3) text-white dark:text-(--badge-ink)',
  purple: 'border-(--chart-4) bg-(--chart-4) text-white dark:text-(--badge-ink)',
  red: 'border-(--chart-5) bg-(--chart-5) text-white dark:text-(--badge-ink)',
  black: 'border-(--badge-black-border) bg-(--badge-black-bg) text-(--foreground-contrast)',
  white: 'border-(--border-default) bg-white text-(--badge-ink)',
} as const;

/**
 * Subtle variant — a quiet status pill: a tinted fill + border with a matching
 * auto-rendered `StatusDot` diamond and `text-foreground` label. `tone` drives
 * the hue; `pulse` animates the dot for in-progress states.
 *
 * The recipe here is the size-independent identity (pill shape, label color,
 * dot gap). Its padding + font scale with `size` via the cva `compoundVariants`
 * below, so the `size` axis is a real, working control rather than a hardcoded
 * override. Only the runtime `tone` fill/border is applied in the component.
 */
const SUBTLE_RECIPES = { subtle: 'gap-1.5 rounded-full text-foreground' } as const;

/** Per-tone fill/border + dot color for the subtle variant. */
const SUBTLE_TONES = {
  success: { pill: 'border-primary/40 bg-primary/10', dot: 'bg-primary' },
  warning: { pill: 'border-warning/40 bg-warning/10', dot: 'bg-warning' },
  destructive: { pill: 'border-destructive/40 bg-destructive/10', dot: 'bg-destructive' },
  neutral: {
    pill: 'border-foreground-lighter/30 bg-foreground-lighter/10',
    dot: 'bg-foreground-lighter',
  },
} as const;

export type BadgeTone = keyof typeof SUBTLE_TONES;
export const BADGE_SUBTLE_TONES = Object.keys(SUBTLE_TONES) as BadgeTone[];

/** Headways legacy alias, preserved for back-compat; nearest spec recipe = outline. */
const LEGACY_RECIPES = {
  link: 'border-transparent bg-transparent text-primary underline-offset-4 [a&]:hover:underline',
} as const;

const badgeVariants = cva(BADGE_BASE, {
  variants: {
    variant: { ...SEMANTIC_RECIPES, ...PALETTE_RECIPES, ...SUBTLE_RECIPES, ...LEGACY_RECIPES },
    size: {
      sm: 'px-1 py-px text-xs',
      default: 'px-1 py-px text-sm',
      lg: 'px-2 py-0.5 text-sm',
    },
  },
  // The subtle pill (rounded-full, roomier padding, smaller type) scales on its
  // own track. Expressing it as compound variants keeps `size` a working axis —
  // tailwind-merge lets these win the base size classes since they come later.
  compoundVariants: [
    { variant: 'subtle', size: 'sm', class: 'px-2 py-0.5 text-3xs' },
    { variant: 'subtle', size: 'default', class: 'px-2.5 py-0.5 text-2xs' },
    { variant: 'subtle', size: 'lg', class: 'px-3 py-1 text-xs' },
  ],
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
});

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

/**
 * Variant name lists derived from the recipe maps — the single source of truth
 * for any gallery (docs showcase, Storybook). Order follows the maps.
 */
export const BADGE_SEMANTIC_VARIANTS = Object.keys(SEMANTIC_RECIPES) as Array<
  keyof typeof SEMANTIC_RECIPES
>;
export const BADGE_PALETTE_VARIANTS = Object.keys(PALETTE_RECIPES) as Array<
  keyof typeof PALETTE_RECIPES
>;

function Badge({
  className,
  variant = 'default',
  size = 'default',
  tone = 'success',
  pulse = false,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<'span'> &
  VariantProps<typeof badgeVariants> & {
    asChild?: boolean;
    /** Subtle-variant hue. Ignored by other variants. */
    tone?: BadgeTone;
    /** Subtle variant: animate the status dot (in-progress states). */
    pulse?: boolean;
  }) {
  const Comp = asChild ? Slot : 'span';
  const isSubtle = variant === 'subtle';

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(
        badgeVariants({ variant, size }),
        isSubtle && SUBTLE_TONES[tone].pill,
        className,
      )}
      {...props}
    >
      {asChild ? (
        // Slot requires exactly one child slot; even a null sibling makes
        // React.Children.count exceed 1 and Slot throw during SSR.
        children
      ) : (
        <>
          {isSubtle ? (
            <StatusDot
              size="sm"
              className={cn(
                SUBTLE_TONES[tone].dot,
                pulse && 'animate-pulse motion-reduce:animate-none',
              )}
            />
          ) : null}
          {children}
        </>
      )}
    </Comp>
  );
}

export { Badge, badgeVariants };
