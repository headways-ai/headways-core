'use client';

import { useEffect, useState, type ReactNode } from 'react';

/**
 * Live token resolution for the /design foundations pages.
 *
 * Every displayed value on the token pages is read from the cascade at
 * runtime via getComputedStyle, so the docs can never drift from
 * packages/ui/src/theme.css. Swatches render with var(--token) directly;
 * literal values (px sizes, hsl strings) re-resolve when the theme class
 * on <html> flips.
 */
function useTokenValue(token: string): string | null {
  // Initialize null so server and client markup agree (hydration safety).
  const [value, setValue] = useState<string | null>(null);

  useEffect(() => {
    const read = () =>
      setValue(getComputedStyle(document.documentElement).getPropertyValue(token).trim() || null);
    read();
    // Re-resolve when the ThemeProvider swaps .dark / data-theme on <html>.
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, [token]);

  return value;
}

/** Inline literal value of a token, resolved live from the active theme. */
export function TokenValue({ token }: { token: string }) {
  const value = useTokenValue(token);
  return <code className="text-2xs whitespace-nowrap">{value ?? '…'}</code>;
}

/** Inline color chip + token name. Renders via var() so it tracks the theme. */
export function TokenChip({ token, hideName }: { token: string; hideName?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      <span
        className="border-border inline-block h-4 w-4 shrink-0 rounded-sm border"
        style={{ backgroundColor: `var(${token})` }}
        title={token}
      />
      {!hideName && <code className="whitespace-nowrap">{token}</code>}
    </span>
  );
}

export interface ColorTokenRow {
  token: string;
  /** Tailwind utility mapped to this token, when one exists. */
  utility?: string;
  usage?: string;
}

/**
 * Color token reference table. Swatch and resolved value are both live:
 * the swatch is painted with var(--token) and the value column re-reads
 * the cascade whenever the theme changes.
 */
export function ColorTokenTable({ rows }: { rows: ColorTokenRow[] }) {
  const hasUtility = rows.some((r) => r.utility);
  const hasUsage = rows.some((r) => r.usage);
  return (
    <div className="not-prose my-4 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-border border-b text-left">
            <th className="py-2 pr-4 font-semibold">Token</th>
            {hasUtility && <th className="py-2 pr-4 font-semibold">Utility</th>}
            <th className="py-2 pr-4 font-semibold">Resolved value</th>
            {hasUsage && <th className="py-2 font-semibold">Usage</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.token} className="border-border border-b last:border-0">
              <td className="py-2 pr-4">
                <TokenChip token={row.token} />
              </td>
              {hasUtility && (
                <td className="py-2 pr-4">{row.utility && <code>{row.utility}</code>}</td>
              )}
              <td className="py-2 pr-4">
                <TokenValue token={row.token} />
              </td>
              {hasUsage && <td className="text-muted-foreground py-2">{row.usage}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const RADIUS_TOKENS = ['--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--radius-full'];

/** Radius tokens rendered as live-rounded tiles with resolved px labels. */
export function RadiusScale() {
  return (
    <div className="not-prose my-4 flex flex-wrap gap-4">
      {RADIUS_TOKENS.map((token) => (
        <div key={token} className="flex flex-col items-center gap-2">
          <div
            className="bg-accent border-border h-16 w-20 border"
            style={{ borderRadius: `var(${token})` }}
          />
          <code className="text-2xs">{token.replace('--radius-', '')}</code>
          <TokenValue token={token} />
        </div>
      ))}
    </div>
  );
}

const SPACING_TOKENS = [
  '--spacing-xs',
  '--spacing-sm',
  '--spacing-md',
  '--spacing-lg',
  '--spacing-xl',
  '--spacing-2xl',
  '--spacing-3xl',
  '--spacing-4xl',
];

/** Spacing tokens as live-width bars with resolved values. */
export function SpacingScale() {
  return (
    <div className="not-prose my-4 space-y-2">
      {SPACING_TOKENS.map((token) => (
        <div key={token} className="flex items-center gap-3">
          <code className="text-2xs w-28 shrink-0">{token}</code>
          <span
            className="bg-primary block h-3 shrink-0 rounded-sm"
            style={{ width: `var(${token})` }}
          />
          <TokenValue token={token} />
        </div>
      ))}
    </div>
  );
}

const SHADOW_TOKENS = ['--shadow-sm', '--shadow-md', '--shadow-lg'];

/** Elevation tokens applied to live tiles. */
export function ElevationScale() {
  return (
    <div className="not-prose my-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
      {SHADOW_TOKENS.map((token) => (
        <div
          key={token}
          className="bg-card border-border rounded-lg border p-5"
          style={{ boxShadow: `var(${token})` }}
        >
          <code className="text-2xs">{token}</code>
          <p className="text-muted-foreground mt-1 text-xs break-words">
            <TokenValue token={token} />
          </p>
        </div>
      ))}
    </div>
  );
}

const DURATION_TOKENS = ['--duration-fast', '--duration-normal', '--duration-slow'];
const EASE_TOKENS = ['--ease-default', '--ease-in', '--ease-out', '--ease-bounce'];

/** Motion tokens with live values and a hover-activated demo dot per duration. */
export function MotionScale() {
  return (
    <div className="not-prose my-4 space-y-6">
      <div className="space-y-2">
        {DURATION_TOKENS.map((token) => (
          <div key={token} className="group flex items-center gap-3">
            <code className="text-2xs w-36 shrink-0">{token}</code>
            <TokenValue token={token} />
            <span className="border-border relative block h-4 w-40 rounded-full border">
              <span
                className="bg-primary absolute top-0.5 left-0.5 block h-2.5 w-2.5 rounded-full transition-transform group-hover:translate-x-[8.5rem]"
                style={{
                  transitionDuration: `var(${token})`,
                  transitionTimingFunction: 'var(--ease-default)',
                }}
              />
            </span>
            <span className="text-muted-foreground text-2xs">hover to play</span>
          </div>
        ))}
      </div>
      <div className="space-y-2">
        {EASE_TOKENS.map((token) => (
          <div key={token} className="flex items-center gap-3">
            <code className="text-2xs w-36 shrink-0">{token}</code>
            <TokenValue token={token} />
          </div>
        ))}
      </div>
    </div>
  );
}

export interface TypeScaleRow {
  token: string;
  sample?: string;
  /** Optional font token to render the sample with (defaults to heading). */
  font?: string;
}

/** Type scale specimens rendered at live var() sizes with resolved values. */
export function TypeScale({ rows }: { rows: TypeScaleRow[] }) {
  return (
    <div className="not-prose my-4 space-y-3">
      {rows.map((row) => (
        <div key={row.token} className="border-border flex items-baseline gap-4 border-b pb-3">
          <div className="w-28 shrink-0">
            <code className="text-2xs block">{row.token}</code>
            <TokenValue token={row.token} />
          </div>
          <p
            className="text-foreground m-0 truncate leading-tight"
            style={{
              fontSize: `var(${row.token})`,
              fontFamily: row.font ? `var(${row.font})` : 'var(--font-heading)',
            }}
          >
            {row.sample ?? 'Build fluency, not dependency'}
          </p>
        </div>
      ))}
    </div>
  );
}

/** Font family token specimen: renders in the face and prints the live stack. */
export function FontSpecimen({ token, sample }: { token: string; sample?: string }) {
  const value = useTokenValue(token);
  return (
    <div className="not-prose border-border my-4 rounded-lg border p-5">
      <p className="text-foreground m-0 text-2xl" style={{ fontFamily: `var(${token})` }}>
        {sample ?? 'The quick brown fox jumps over the lazy dog'}
      </p>
      <p className="text-muted-foreground mt-2 mb-0 text-xs">
        <code className="text-2xs">{token}</code> <span className="text-2xs">{value ?? '…'}</span>
      </p>
    </div>
  );
}

const CHART_TOKENS = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6'];

/** The six categorical chart colors, live per theme. */
export function ChartPalette() {
  return (
    <div className="not-prose my-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
      {CHART_TOKENS.map((token) => (
        <div key={token} className="border-border flex items-center gap-3 rounded-lg border p-3">
          <span
            className="border-border h-10 w-10 shrink-0 rounded-md border"
            style={{ backgroundColor: `var(${token})` }}
          />
          <span className="min-w-0">
            <code className="text-2xs block">{token}</code>
            <TokenValue token={token} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Bordered canvas for ad-hoc token demos inside MDX. */
export function TokenDemo({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose border-border bg-background my-4 rounded-lg border p-6">
      {children}
    </div>
  );
}
