import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '../../utils';
import {
  CONNECTOR_LOGOS,
  CONNECTOR_LOGOS_DARK,
  CONNECTOR_NAMES,
} from './connector-logos.generated';

/**
 * Logo — a brand mark for connectors/integrations (Notion, Gmail, Slack, ...).
 *
 * Assets are resolved by `brand` through the generated Nango manifest
 * (connector-logos.generated.ts) to SVGs served from the host app's public dir
 * at `/connector-logos/<file>`. Provider variants (`linear-mcp`, `github-app`,
 * `google-mail`, ...) alias to one canonical file per brand. When the brand is
 * unknown or the image fails to load (missing asset, or environments that
 * don't serve the app's public dir), it falls back to a first-initial badge.
 *
 * - `size`: 16 | 24 | 32 | 40 (px)
 * - `layout`: `square` renders the mark alone; `full` adds the brand label
 * - `shape`: `circle` renders the bordered circular chip used in stacked
 *   logo groups; `square` (default) renders the mark as-is so nothing is
 *   cropped
 */
const logoMarkVariants = cva(
  'relative inline-flex shrink-0 items-center justify-center select-none',
  {
    variants: {
      size: {
        16: 'text-3xs size-4',
        24: 'size-6 text-xs',
        32: 'size-8 text-sm',
        40: 'size-10 text-base',
      },
      shape: {
        square: '',
        circle: 'border-default bg-surface-100 overflow-hidden rounded-full border',
      },
    },
    defaultVariants: { size: 24, shape: 'square' },
  },
);

const logoLabelVariants = cva('truncate font-semibold text-foreground', {
  variants: {
    size: {
      16: 'text-xs',
      24: 'text-sm',
      32: 'text-sm',
      40: 'text-base',
    },
  },
  defaultVariants: { size: 24 },
});

const logoGapVariants = cva('inline-flex min-w-0 items-center', {
  variants: {
    size: {
      16: 'gap-1.5',
      24: 'gap-2',
      32: 'gap-2.5',
      40: 'gap-3',
    },
  },
  defaultVariants: { size: 24 },
});

export type LogoSize = NonNullable<VariantProps<typeof logoMarkVariants>['size']>;

// Brand keys are author-provided strings; guard every manifest lookup with
// Object.hasOwn so keys like "constructor" hit the fallback, not the
// Object prototype.

/** Human display name for a brand key, from the manifest when known. */
export function logoName(brand: string): string {
  return Object.hasOwn(CONNECTOR_NAMES, brand) ? CONNECTOR_NAMES[brand]! : brand;
}

/** The canonical asset URL for a brand mark, served from the host app's
 *  public dir. Known brands (including variant aliases like `linear-mcp`)
 *  resolve through the generated manifest; unknown brands fall back to the
 *  `/connector-logos/<brand>.svg` convention so hand-dropped assets still
 *  work. Single source of truth for the URL convention so other surfaces
 *  (e.g. composer chips) resolve it the same way. */
export function logoSrc(brand: string): string {
  const file = Object.hasOwn(CONNECTOR_LOGOS, brand)
    ? CONNECTOR_LOGOS[brand]!
    : `${encodeURIComponent(brand)}.svg`;
  return `/connector-logos/${file}`;
}

/** Dark-theme variant asset URL for a brand, when one exists. Most marks
 *  work on both themes; this is only set for brands whose default ink is
 *  illegible on dark backgrounds. */
export function darkLogoSrc(brand: string): string | null {
  return Object.hasOwn(CONNECTOR_LOGOS_DARK, brand)
    ? `/connector-logos/${CONNECTOR_LOGOS_DARK[brand]!}`
    : null;
}

/** Whether a bundled brand asset exists for this key. Use to skip image
 *  requests entirely (`src={null}`) for catalogs of unknown brands. */
export function hasLogo(brand: string): boolean {
  return Object.hasOwn(CONNECTOR_LOGOS, brand);
}

function Logo({
  brand,
  name,
  size = 24,
  layout = 'square',
  shape = 'square',
  src,
  className,
  ...props
}: React.ComponentProps<'span'> & {
  /** Brand key: a connector key or Nango provider slug (`notion`, `gmail`,
   *  `linear-mcp`, ...). Variant slugs resolve to their base brand's mark. */
  brand: string;
  /** Label + alt text. Defaults to the manifest display name, then `brand`. */
  name?: string;
  size?: LogoSize;
  /** `square` renders just the mark; `full` adds the brand label beside it. */
  layout?: 'square' | 'full';
  shape?: 'square' | 'circle';
  /**
   * Image source. Omit to resolve `brand` through the manifest. Pass `null`
   * to render the initial badge directly without attempting an image — use
   * this for connectors with no bundled asset (e.g. the remote-MCP registry)
   * so they don't emit a 404 request per card.
   */
  src?: string | null;
}) {
  const [errored, setErrored] = React.useState(false);
  const label = name ?? logoName(brand);
  const initial = label.trim().charAt(0).toUpperCase();
  const resolvedSrc = src === null ? null : (src ?? logoSrc(brand));
  // A reused instance (client-side nav between brands) must not keep the
  // previous brand's failure.
  React.useEffect(() => {
    setErrored(false);
  }, [resolvedSrc]);
  // Theme variant only applies when the brand resolves by convention; an
  // explicit `src` override wins on both themes.
  const darkSrc = src === undefined ? darkLogoSrc(brand) : null;

  // With SSR the image can finish loading (and failing) before hydration
  // attaches the onError handler, so the error event is missed entirely.
  // Catch that case on mount: a "complete" image with no natural width is
  // a broken load.
  const imgRef = React.useCallback((img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth === 0) setErrored(true);
  }, []);

  // The accessible name lives on the mark span so it survives the dark-img
  // swap and the fallback badge; inner elements are always decorative. In
  // full layout the adjacent label names the logo instead. Callers may
  // override via props (e.g. aria-hidden for rows that repeat the name).
  const mark = (
    <span
      data-slot="logo"
      data-size={size}
      data-shape={shape}
      {...(layout === 'square' ? { role: 'img', 'aria-label': label } : undefined)}
      className={cn(logoMarkVariants({ size, shape }), layout === 'square' && className)}
      {...(layout === 'square' ? props : undefined)}
    >
      {errored || resolvedSrc === null ? (
        <span
          aria-hidden="true"
          className={cn(
            'bg-surface-200 text-foreground-light flex size-full items-center justify-center font-semibold',
            shape === 'square' && 'rounded-md',
          )}
        >
          {initial}
        </span>
      ) : (
        <>
          <img
            ref={imgRef}
            src={resolvedSrc}
            alt=""
            aria-hidden="true"
            className={cn(
              'size-full object-contain',
              shape === 'circle' && 'p-0.5',
              darkSrc && 'dark:hidden',
            )}
            onError={() => setErrored(true)}
          />
          {darkSrc && (
            <img
              ref={imgRef}
              src={darkSrc}
              alt=""
              aria-hidden="true"
              className={cn(
                'hidden size-full object-contain dark:block',
                shape === 'circle' && 'p-0.5',
              )}
              onError={() => setErrored(true)}
            />
          )}
        </>
      )}
    </span>
  );

  if (layout === 'square') return mark;

  return (
    <span data-slot="logo-full" className={cn(logoGapVariants({ size }), className)} {...props}>
      {mark}
      <span className={logoLabelVariants({ size })}>{label}</span>
    </span>
  );
}

/**
 * LogoGroup stacks circle-shaped Logos with a slight overlap, mirroring the
 * AvatarGroup recipe (negative space-x plus a background ring on each chip so
 * overlaps stay legible).
 */
function LogoGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="logo-group"
      className={cn(
        '*:data-[slot=logo]:ring-background flex -space-x-1.5 *:data-[slot=logo]:ring-2',
        className,
      )}
      {...props}
    />
  );
}

export { Logo, LogoGroup };
