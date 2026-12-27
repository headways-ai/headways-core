'use client';

import * as React from 'react';
import { AreaChart, Area, ResponsiveContainer, Tooltip as RechartsTooltip } from 'recharts';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

import { cn } from '../../utils';
import { usePrefersReducedMotion } from '../../use-prefers-reduced-motion';
import { Card } from './card';
import { Skeleton } from './skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip';

// ──────────────────────────────────────────────────────────────────────────────
// MetricCard context
// ──────────────────────────────────────────────────────────────────────────────

interface MetricCardContextValue {
  isLoading: boolean;
}

const MetricCardContext = React.createContext<MetricCardContextValue>({ isLoading: false });

function useMetricCard() {
  return React.useContext(MetricCardContext);
}

// ──────────────────────────────────────────────────────────────────────────────
// MetricCard (root)
// ──────────────────────────────────────────────────────────────────────────────

interface MetricCardProps extends React.HTMLAttributes<HTMLDivElement> {
  isLoading?: boolean;
}

function MetricCard({ isLoading = false, className, children, ...props }: MetricCardProps) {
  return (
    <MetricCardContext.Provider value={{ isLoading }}>
      <Card data-slot="metric-card" className={cn('flex flex-col gap-0', className)} {...props}>
        {children}
      </Card>
    </MetricCardContext.Provider>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// MetricCardHeader
// ──────────────────────────────────────────────────────────────────────────────

interface MetricCardHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  href?: string;
}

function MetricCardHeader({ href, className, children, ...props }: MetricCardHeaderProps) {
  const inner = (
    <div
      data-slot="metric-card-header"
      className={cn('flex items-center justify-between px-4 pb-1', href && 'group', className)}
      {...props}
    >
      {children}
    </div>
  );

  if (href) {
    return (
      <a href={href} className="block no-underline">
        {inner}
      </a>
    );
  }

  return inner;
}

// ──────────────────────────────────────────────────────────────────────────────
// MetricCardLabel
// ──────────────────────────────────────────────────────────────────────────────

interface MetricCardLabelProps extends React.HTMLAttributes<HTMLParagraphElement> {
  tooltip?: React.ReactNode;
}

function MetricCardLabel({ tooltip, className, children, ...props }: MetricCardLabelProps) {
  const label = (
    <p
      data-slot="metric-card-label"
      className={cn('text-foreground-lighter text-sm font-semibold', className)}
      {...props}
    >
      {children}
    </p>
  );

  if (tooltip) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex cursor-default items-center gap-1 border-b border-dashed border-current/30">
              {label}
            </span>
          </TooltipTrigger>
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  return label;
}

// ──────────────────────────────────────────────────────────────────────────────
// MetricCardContent
// ──────────────────────────────────────────────────────────────────────────────

function MetricCardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  // Override Card's default padding by using bare div (matches design-spec)
  return (
    <div
      data-slot="metric-card-content"
      className={cn('flex items-end gap-2 px-4 pb-1', className)}
      {...props}
    />
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// MetricCardValue — renders statically; no animation, no flash.
// ──────────────────────────────────────────────────────────────────────────────

function MetricCardValue({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  const { isLoading } = useMetricCard();

  if (isLoading) {
    return <Skeleton className="h-8 w-24 rounded" />;
  }

  return (
    <p
      data-slot="metric-card-value"
      className={cn('text-foreground font-mono text-2xl font-semibold tabular-nums', className)}
      {...props}
    >
      {children}
    </p>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// MetricCardDifferential — trend indicator with directional icon.
// ──────────────────────────────────────────────────────────────────────────────

interface MetricCardDifferentialProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'positive' | 'negative' | 'default';
}

function MetricCardDifferential({
  variant = 'default',
  className,
  children,
  ...props
}: MetricCardDifferentialProps) {
  const { isLoading } = useMetricCard();

  if (isLoading) {
    return <Skeleton className="h-4 w-12 rounded" />;
  }

  const Icon = variant === 'positive' ? TrendingUp : variant === 'negative' ? TrendingDown : Minus;

  return (
    <span
      data-slot="metric-card-differential"
      data-variant={variant}
      className={cn(
        'text-2xs mb-0.5 inline-flex items-center gap-0.5 font-semibold',
        // Use theme-aware brand/destructive tokens so positive/negative both
        // pass WCAG AA contrast on the warm-paper light surface and the
        // near-black dark surface. emerald-400/red-400 only pass on dark.
        variant === 'positive' && 'text-[var(--brand-600)]',
        variant === 'negative' && 'text-[var(--destructive-default)]',
        variant === 'default' && 'text-foreground-lighter',
        className,
      )}
      {...props}
    >
      <Icon className="h-3 w-3" strokeWidth={2.5} />
      {children}
    </span>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// MetricCardSparkline — optional. `animate` defaults off; respects reduced motion.
// ──────────────────────────────────────────────────────────────────────────────

interface SparklineDataPoint {
  [key: string]: number | string;
}

interface MetricCardSparklineProps {
  data: SparklineDataPoint[];
  dataKey: string;
  color?: string;
  height?: number;
  className?: string;
  /** Explicitly opt in to recharts' draw-on animation. Defaults to false. */
  animate?: boolean;
}

function MetricCardSparkline({
  data,
  dataKey,
  color = 'var(--brand-default)',
  height = 40,
  className,
  animate = false,
}: MetricCardSparklineProps) {
  const { isLoading } = useMetricCard();
  const gradientId = React.useId();
  const prefersReducedMotion = usePrefersReducedMotion();
  const isAnimationActive = animate && !prefersReducedMotion;

  if (isLoading) {
    return <Skeleton style={{ height }} className="w-full rounded" />;
  }

  return (
    <div data-slot="metric-card-sparkline" className={cn('w-full', className)} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={color} stopOpacity={0.3} />
              <stop offset="95%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey={dataKey}
            stroke={color}
            strokeWidth={1.5}
            fill={`url(#${gradientId})`}
            dot={false}
            isAnimationActive={isAnimationActive}
          />
          <RechartsTooltip content={() => null} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export {
  MetricCard,
  MetricCardHeader,
  MetricCardLabel,
  MetricCardContent,
  MetricCardValue,
  MetricCardDifferential,
  MetricCardSparkline,
};
