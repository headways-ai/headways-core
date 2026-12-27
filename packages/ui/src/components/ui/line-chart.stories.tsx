import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { LineChartCard } from './line-chart';
import type { ChartConfig } from './chart';

const meta: Meta<typeof LineChartCard> = {
  title: 'UI/LineChart',
  component: LineChartCard,
};

export default meta;
type Story = StoryObj<typeof LineChartCard>;

// Deterministic data for stable visual baselines.
const data = Array.from({ length: 24 }).map((_, i) => ({
  name: `${i}:00`,
  cpu: 30 + Math.round(Math.sin(i / 3) * 15 + ((Math.cos(i / 1.7) + 1) / 2) * 5),
  memory: 50 + Math.round(Math.cos(i / 4) * 10 + ((Math.sin(i / 2.3) + 1) / 2) * 4),
}));

const config: ChartConfig = {
  cpu: { label: 'CPU %', color: 'var(--brand-default)' },
  memory: { label: 'Memory %', color: 'var(--warning-default)' },
};

export const Default: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LineChartCard data={data} dataKey="cpu" config={config} title="CPU usage" />
    </div>
  ),
};

export const MultiSeries: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LineChartCard data={data} dataKey={['cpu', 'memory']} config={config} title="CPU & Memory" />
    </div>
  ),
};

export const NoFill: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LineChartCard
        data={data}
        dataKey="cpu"
        config={config}
        title="CPU (no fill)"
        showArea={false}
      />
    </div>
  ),
};

export const WithDots: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LineChartCard data={data} dataKey="cpu" config={config} title="CPU with dots" showDots />
    </div>
  ),
};

export const Loading: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LineChartCard data={[]} dataKey="cpu" config={config} title="Loading" isLoading />
    </div>
  ),
};

export const Empty: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LineChartCard data={[]} dataKey="cpu" config={config} title="Empty" emptyMessage="No data" />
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
      <LineChartCard data={data} dataKey="cpu" config={config} title="Area (default)" />
      <LineChartCard data={data} dataKey="cpu" config={config} title="No fill" showArea={false} />
      <LineChartCard data={data} dataKey={['cpu', 'memory']} config={config} title="Multi" />
      <LineChartCard data={[]} dataKey="cpu" config={config} title="Empty" />
    </div>
  ),
};
