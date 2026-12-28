'use client';

/**
 * Live demos for the /design foundations pages (icons, metric cards).
 * Everything is painted with semantic tokens via Tailwind utilities or
 * var() references, so the demos flip correctly with the theme.
 */

const ICON_SIZES = [
  { px: 14, usage: 'Inline with text, dense tables' },
  { px: 16, usage: 'Buttons, inputs, menu items' },
  { px: 20, usage: 'Nav items, standalone actions' },
  { px: 24, usage: 'Empty states, feature callouts' },
];

function SampleIcon({ size, strokeWidth }: { size: number; strokeWidth: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <polyline points="8 12 11 15 16 9" />
    </svg>
  );
}

/** The four standard icon sizes, rendered with currentColor. */
export function IconSizeDemo() {
  return (
    <div className="not-prose my-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {ICON_SIZES.map(({ px, usage }) => (
        <div key={px} className="border-border flex items-center gap-4 rounded-lg border p-4">
          <span className="text-foreground flex h-10 w-10 shrink-0 items-center justify-center">
            <SampleIcon size={px} strokeWidth={px >= 20 ? 1.5 : 1.75} />
          </span>
          <span>
            <code className="text-2xs block">size={px}</code>
            <span className="text-muted-foreground text-xs">{usage}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** Icon color comes from the surrounding text token, never a literal color. */
export function IconColorDemo() {
  const tones = [
    { className: 'text-foreground', label: 'text-foreground' },
    { className: 'text-foreground-light', label: 'text-foreground-light' },
    { className: 'text-foreground-muted', label: 'text-foreground-muted' },
    { className: 'text-brand-600', label: 'text-brand-600' },
    { className: 'text-destructive', label: 'text-destructive' },
  ];
  return (
    <div className="not-prose my-4 flex flex-wrap gap-4">
      {tones.map(({ className, label }) => (
        <div
          key={label}
          className="border-border flex flex-col items-center gap-2 rounded-lg border p-4"
        >
          <span className={className}>
            <SampleIcon size={20} strokeWidth={1.5} />
          </span>
          <code className="text-2xs">{label}</code>
        </div>
      ))}
    </div>
  );
}

const SPARK_POINTS = '0,26 12,22 24,24 36,16 48,18 60,10 72,12 84,4';

function Sparkline({ token }: { token: string }) {
  return (
    <svg width="84" height="30" viewBox="0 0 84 30" fill="none" aria-hidden="true">
      <polyline
        points={SPARK_POINTS}
        stroke={`var(${token})`}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface MetricDemoCardProps {
  label: string;
  value: string;
  differential?: string;
  variant?: 'positive' | 'negative' | 'neutral';
  sparkline?: boolean;
}

function MetricDemoCard({ label, value, differential, variant, sparkline }: MetricDemoCardProps) {
  const diffColor =
    variant === 'positive'
      ? 'var(--success-foreground)'
      : variant === 'negative'
        ? 'var(--destructive-default)'
        : 'var(--foreground-muted)';
  return (
    <div className="bg-card border-border flex flex-col gap-3 rounded-lg border p-5">
      <p className="text-foreground-muted text-2xs m-0 font-semibold tracking-widest uppercase">
        {label}
      </p>
      <div className="flex items-end justify-between gap-3">
        <p className="text-foreground m-0 text-3xl leading-none font-light">{value}</p>
        {sparkline && <Sparkline token="--chart-1" />}
      </div>
      {differential && (
        <p className="m-0 text-xs font-semibold" style={{ color: diffColor }}>
          {differential}
        </p>
      )}
    </div>
  );
}

/** Reference rendering of the metric card pattern, built entirely from tokens. */
export function MetricCardDemo() {
  return (
    <div className="not-prose my-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
      <MetricDemoCard
        label="Skills published"
        value="142"
        differential="+12 this week"
        variant="positive"
      />
      <MetricDemoCard
        label="Review backlog"
        value="38"
        differential="+9 since Monday"
        variant="negative"
      />
      <MetricDemoCard
        label="Weekly active builders"
        value="87%"
        differential="No change"
        variant="neutral"
        sparkline
      />
    </div>
  );
}

/** Skeleton state for the metric card pattern. */
export function MetricCardLoadingDemo() {
  return (
    <div className="not-prose my-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="bg-card border-border flex flex-col gap-3 rounded-lg border p-5">
          <span className="bg-muted h-3 w-24 animate-pulse rounded-sm" />
          <span className="bg-muted h-8 w-16 animate-pulse rounded-sm" />
          <span className="bg-muted h-3 w-20 animate-pulse rounded-sm" />
        </div>
      ))}
    </div>
  );
}
