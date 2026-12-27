import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { BarChartCard } from './bar-chart';
import type { ChartConfig } from './chart';

const meta: Meta<typeof BarChartCard> = {
  title: 'UI/BarChart',
  component: BarChartCard,
};

export default meta;
type Story = StoryObj<typeof BarChartCard>;

const data = [
  { name: 'Mon', visits: 120, signups: 28 },
  { name: 'Tue', visits: 220, signups: 41 },
  { name: 'Wed', visits: 180, signups: 32 },
  { name: 'Thu', visits: 260, signups: 55 },
  { name: 'Fri', visits: 310, signups: 62 },
  { name: 'Sat', visits: 200, signups: 39 },
  { name: 'Sun', visits: 150, signups: 24 },
];

const config: ChartConfig = {
  visits: { label: 'Visits', color: 'var(--brand-default)' },
  signups: { label: 'Sign-ups', color: 'var(--warning-default)' },
};

export const Default: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <BarChartCard data={data} dataKey="visits" config={config} title="Daily visits" />
    </div>
  ),
};

export const Grouped: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <BarChartCard
        data={data}
        dataKey={['visits', 'signups']}
        config={config}
        title="Visits vs sign-ups"
      />
    </div>
  ),
};

export const Vertical: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <BarChartCard
        data={data}
        dataKey="visits"
        config={config}
        title="Visits (vertical)"
        layout="vertical"
      />
    </div>
  ),
};

export const Stacked: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <BarChartCard
        data={data}
        dataKey={['visits', 'signups']}
        config={config}
        title="Visits vs sign-ups (stacked)"
        stacked
      />
    </div>
  ),
};

export const Loading: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <BarChartCard data={[]} dataKey="visits" config={config} title="Loading" isLoading />
    </div>
  ),
};

export const Empty: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <BarChartCard
        data={[]}
        dataKey="visits"
        config={config}
        title="Empty"
        emptyMessage="No data yet"
      />
    </div>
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
      <BarChartCard data={data} dataKey="visits" config={config} title="Default" />
      <BarChartCard data={data} dataKey={['visits', 'signups']} config={config} title="Grouped" />
      <BarChartCard
        data={data}
        dataKey={['visits', 'signups']}
        config={config}
        title="Stacked"
        stacked
      />
      <BarChartCard
        data={data}
        dataKey="visits"
        config={config}
        title="Vertical"
        layout="vertical"
      />
      <BarChartCard data={[]} dataKey="visits" config={config} title="Empty" />
    </div>
  ),
};
