import * as React from 'react';
import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';

import { AsciiWaves } from '../../ascii-waves';
import { ThemedLogo } from '../themed-logo';
import { Button } from './button';
import { Card, CardContent } from './card';
import { Separator } from './separator';

interface AuthScreenProps {
  /** Logomark shown on the light surface (the `__dark` artwork). */
  logoSrcOnLight?: string;
  /** Logomark shown on the dark surface (the `__light` artwork). Falls back to `logoSrcOnLight`. */
  logoSrcOnDark?: string;
  /** Custom logo node; overrides both logo sources. */
  logo?: ReactNode;
  logoHref?: string;
  title: ReactNode;
  description?: ReactNode;
  /** Renders a back control above the title, for sub-steps that return to the method picker. */
  onBack?: () => void;
  /** Accessible name for the back control. */
  backLabel?: string;
  /** Auth buttons and forms — each app wires its own sign-in mechanism here. */
  children: ReactNode;
  /** Fine print below the card (terms, restrictions). */
  footer?: ReactNode;
}

export function AuthScreen({
  logoSrcOnLight,
  logoSrcOnDark,
  logo,
  logoHref = 'https://headways.ai',
  title,
  description,
  onBack,
  backLabel = 'Back',
  children,
  footer,
}: AuthScreenProps) {
  return (
    // justify-start below sm: centering a card taller than a phone viewport pushes the logo out of reach.
    <div className="bg-background text-foreground relative flex min-h-dvh flex-col items-center justify-start px-4 py-8 sm:justify-center">
      {/* The lime backdrop is ~1.2:1 on light and ~15:1 on dark, so each theme gets its own opacity. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-35 dark:opacity-12"
      >
        <AsciiWaves speed={0.3} intensity={0.9} elementSize={16} />
      </div>

      {/* Brand mark */}
      <a href={logoHref} className="relative z-10 mb-8">
        {logo ?? (
          <ThemedLogo
            lightSrc={logoSrcOnLight}
            darkSrc={logoSrcOnDark ?? logoSrcOnLight}
            alt="Headways"
            width={56}
            height={56}
            className="h-14 w-14"
          />
        )}
      </a>

      {/* Card */}
      <Card className="border-border bg-card relative z-10 w-full max-w-lg rounded-2xl shadow-sm dark:border-(--border-stronger)">
        <CardContent className="p-8 text-left">
          {/*
            Typography per the design system font-token rule:
              Denim (sans, --font-heading)        → headings/labels/nav
              STK Bureau Serif (serif, --font-body) → paragraph body
            We set inline font-family vars because consuming apps remap
            font-display/font-sans inconsistently and Tailwind's
            font-serif utility doesn't pick up our STK token.
          */}
          {/* A step swaps the title without moving focus, so this is the only cue a screen reader gets. */}
          <p className="sr-only" aria-live="polite">
            {onBack ? title : ''}
          </p>
          {onBack ? (
            // Own row above the title: 44px on phones, and the negative margin lines the chevron up with the text edge.
            <Button
              type="button"
              variant="ghost"
              size="icon-md"
              onClick={onBack}
              aria-label={backLabel}
              className="text-muted-foreground hover:text-foreground -mt-2 mb-2 -ml-3 size-11 sm:-ml-2 sm:size-9"
            >
              <ChevronLeft className="size-5" strokeWidth={2} aria-hidden="true" />
            </Button>
          ) : null}
          <h1
            className="m-0 text-[24px] font-semibold tracking-tight"
            style={{ fontFamily: 'var(--font-heading)' }}
          >
            {title}
          </h1>
          {description ? (
            <p
              className="text-foreground-light mt-2 mb-7"
              style={{ fontFamily: 'var(--font-body)' }}
            >
              {description}
            </p>
          ) : null}
          {children}
        </CardContent>
      </Card>

      {footer ? (
        <div
          className="text-foreground-light relative z-10 mt-6 text-center text-[13px]"
          style={{ fontFamily: 'var(--font-body)' }}
        >
          {footer}
        </div>
      ) : null}
    </div>
  );
}

export function AuthDivider({ label = 'OR' }: { label?: string }) {
  return (
    <div className="my-4 flex items-center gap-4">
      <Separator className="flex-1" />
      <span className="text-muted-foreground text-xs font-semibold tracking-wide">{label}</span>
      <Separator className="flex-1" />
    </div>
  );
}

export { GoogleIcon } from './google-icon';
export { MicrosoftIcon } from './microsoft-icon';
