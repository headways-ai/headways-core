import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Line, LineChart as RechartsLineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';

import {
  Chart,
  ChartCard,
  ChartContent,
  ChartFooter,
  ChartHeader,
  ChartTooltip,
  type ChartConfig,
} from './chart';
import { chartMargin, chartTick } from './chart-style';
import { Button } from './button';

/**
 * Stories for the chart primitives themselves (ChartCard / ChartHeader /
 * ChartContent / ChartFooter). The composed cards have their own stories in
 * bar-chart, line-chart, and logs-bar-chart.
 */
const meta: Meta<typeof ChartCard> = {
  title: 'UI/Chart',
  component: ChartCard,
};

export default meta;
type Story = StoryObj<typeof ChartCard>;

const data = [
  { name: 'Mon', sessions: 120 },
  { name: 'Tue', sessions: 220 },
  { name: 'Wed', sessions: 180 },
  { name: 'Thu', sessions: 260 },
  { name: 'Fri', sessions: 310 },
  { name: 'Sat', sessions: 200 },
  { name: 'Sun', sessions: 150 },
];

const config: ChartConfig = {
  sessions: { label: 'Sessions', color: 'var(--brand-default)' },
};

const axisProps = { axisLine: false as const, tickLine: false as const, tick: chartTick };

function DemoLineChart() {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <RechartsLineChart data={data} margin={chartMargin}>
        <XAxis dataKey="name" {...axisProps} />
        <YAxis allowDecimals={false} width={30} {...axisProps} />
        <ChartTooltip />
        <Line
          type="monotone"
          dataKey="sessions"
          stroke="var(--brand-default)"
          strokeWidth={2}
          dot={false}
        />
      </RechartsLineChart>
    </ResponsiveContainer>
  );
}

function CardFrame({ children }: { children: React.ReactNode }) {
  return <div style={{ width: '100%', maxWidth: 520, minWidth: 360 }}>{children}</div>;
}

export const Default: Story = {
  render: () => (
    <CardFrame>
      <ChartCard config={config}>
        <ChartHeader
          title="Weekly sessions"
          metric="1,440 total"
          action={
            <Button variant="outline" size="xs">
              Export
            </Button>
          }
        />
        <ChartContent>
          <DemoLineChart />
        </ChartContent>
        <ChartFooter>Updated 5 minutes ago</ChartFooter>
      </ChartCard>
    </CardFrame>
  ),
};

export const Loading: Story = {
  render: () => (
    <CardFrame>
      <ChartCard config={config} isLoading>
        <ChartHeader title="Weekly sessions" />
        <ChartContent>
          <DemoLineChart />
        </ChartContent>
      </ChartCard>
    </CardFrame>
  ),
};

export const Empty: Story = {
  render: () => (
    <CardFrame>
      <ChartCard config={config}>
        <ChartHeader title="Weekly sessions" />
        <ChartContent isEmpty emptyMessage="No sessions yet" />
      </ChartCard>
    </CardFrame>
  ),
};

export const Disabled: Story = {
  render: () => (
    <CardFrame>
      <ChartCard config={config} isDisabled>
        <ChartHeader title="Weekly sessions" metric="Upgrade to unlock" />
        <ChartContent>
          <DemoLineChart />
        </ChartContent>
      </ChartCard>
    </CardFrame>
  ),
};

/** Bare Chart provider without the Card chrome. */
export const Standalone: Story = {
  render: () => (
    <Chart config={config} style={{ width: 480, height: 200 }}>
      <DemoLineChart />
    </Chart>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 320px))',
        gap: 16,
        width: '100%',
      }}
    >
      <ChartCard config={config}>
        <ChartHeader title="Default" />
        <ChartContent height={140}>
          <DemoLineChart />
        </ChartContent>
      </ChartCard>
      <ChartCard config={config} isLoading>
        <ChartHeader title="Loading" />
        <ChartContent height={140} />
      </ChartCard>
      <ChartCard config={config}>
        <ChartHeader title="Empty" />
        <ChartContent height={140} isEmpty />
      </ChartCard>
      <ChartCard config={config} isDisabled>
        <ChartHeader title="Disabled" />
        <ChartContent height={140}>
          <DemoLineChart />
        </ChartContent>
      </ChartCard>
    </div>
  ),
};
