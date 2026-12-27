/**
 * Shared recharts style atoms. Recharts takes numbers, not classes, so the
 * chart micro-type tier lives here as the single source instead of inline
 * literals scattered per chart. 11px matches the text-2xs token.
 */

export const chartTick = {
  fill: 'var(--foreground-lighter)',
  fontSize: 11,
} as const;

export const chartMargin = { top: 4, right: 4, bottom: 4, left: 0 } as const;
