'use client';

import * as React from 'react';
import {
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  Cell,
  Legend as RechartsLegend,
} from 'recharts';

import { ChartCard, ChartHeader, ChartContent, ChartFooter, ChartTooltip } from './chart';
import { chartTick, chartMargin } from './chart-style';
import type { ChartConfig } from './chart';

// ──────────────────────────────────────────────────────────────────────────────
// BarChartCard
// ──────────────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DataPoint = any;

interface BarChartCardProps {
  data: DataPoint[];
  /** Primary data key to render. Can also be an array of keys for grouped bars. */
  dataKey: string | string[];
  config: ChartConfig;
  title?: React.ReactNode;
  metric?: React.ReactNode;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  /** The key used for the category axis label */
  categoryKey?: string;
  layout?: 'horizontal' | 'vertical';
  showGrid?: boolean;
  showYAxis?: boolean;
  showXAxis?: boolean;
  /** Height of the chart area in px */
  height?: number;
  /** recharts syncId for linked tooltips */
  syncId?: string;
  /** Stack multi-series bars into one column per category instead of grouping. */
  stacked?: boolean;
  /** Series legend below the chart. Auto-shown when 2+ series; pass false to hide. */
  showLegend?: boolean;
  isLoading?: boolean;
  isDisabled?: boolean;
  isEmpty?: boolean;
  emptyMessage?: string;
  /** Per-bar fill from data point key (e.g. "color") */
  colorKey?: string;
  className?: string;
}

function BarChartCard({
  data,
  dataKey,
  config,
  title,
  metric,
  action,
  footer,
  categoryKey = 'name',
  layout = 'horizontal',
  showGrid = false,
  showYAxis = true,
  showXAxis = true,
  height = 224,
  syncId,
  stacked = false,
  showLegend,
  isLoading = false,
  isDisabled = false,
  isEmpty,
  emptyMessage,
  colorKey,
  className,
}: BarChartCardProps) {
  const isVertical = layout === 'horizontal'; // recharts: horizontal layout = vertical bars
  const keys = Array.isArray(dataKey) ? dataKey : [dataKey];

  const barRadius: [number, number, number, number] = isVertical ? [4, 4, 0, 0] : [0, 4, 4, 0];

  const resolvedIsEmpty = isEmpty ?? (!isLoading && data.length === 0);
  const renderLegend =
    (showLegend ?? keys.length > 1) ? <RechartsLegend iconType="circle" iconSize={8} /> : null;

  return (
    <ChartCard isLoading={isLoading} isDisabled={isDisabled} config={config} className={className}>
      {(title || metric || action) && <ChartHeader title={title} metric={metric} action={action} />}

      <ChartContent height={height} isEmpty={resolvedIsEmpty} emptyMessage={emptyMessage}>
        <ResponsiveContainer width="100%" height="100%">
          <RechartsBarChart data={data} layout={layout} syncId={syncId} margin={chartMargin}>
            {showGrid && (
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--border-default)"
                vertical={!isVertical}
                horizontal={isVertical}
              />
            )}

            {/* Category axis */}
            {isVertical
              ? showXAxis && (
                  <XAxis dataKey={categoryKey} axisLine={false} tickLine={false} tick={chartTick} />
                )
              : showXAxis && (
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    tick={chartTick}
                  />
                )}

            {/* Value axis */}
            {isVertical
              ? showYAxis && (
                  <YAxis
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    tick={chartTick}
                    width={30}
                  />
                )
              : showYAxis && (
                  <YAxis
                    type="category"
                    dataKey={categoryKey}
                    axisLine={false}
                    tickLine={false}
                    tick={chartTick}
                    width={72}
                  />
                )}

            <ChartTooltip shared={false} />

            {keys.map((key, index) => {
              const cfgEntry = config[key];
              const fill = cfgEntry?.color ?? 'var(--brand-default)';

              return (
                <Bar
                  key={key}
                  dataKey={key}
                  name={cfgEntry?.label ?? key}
                  fill={fill}
                  stackId={stacked ? 'stack' : undefined}
                  radius={stacked && index !== keys.length - 1 ? [0, 0, 0, 0] : barRadius}
                >
                  {colorKey &&
                    data.map((entry, idx) => (
                      <Cell key={`cell-${idx}`} fill={(entry[colorKey] as string) ?? fill} />
                    ))}
                </Bar>
              );
            })}
            {renderLegend}
          </RechartsBarChart>
        </ResponsiveContainer>
      </ChartContent>

      {footer && <ChartFooter>{footer}</ChartFooter>}
    </ChartCard>
  );
}

export { BarChartCard };
export type { BarChartCardProps };
