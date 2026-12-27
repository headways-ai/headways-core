import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  MetricCard,
  MetricCardHeader,
  MetricCardLabel,
  MetricCardContent,
  MetricCardValue,
  MetricCardDifferential,
  MetricCardSparkline,
} from './metric-card';

const meta = {
  title: 'UI/MetricCard',
  component: MetricCard,
} satisfies Meta<typeof MetricCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const trendUp = Array.from({ length: 24 }).map((_, i) => ({
  t: i,
  v: 100 + Math.round(Math.sin(i / 3) * 12) + i * 2,
}));
const trendDown = Array.from({ length: 24 }).map((_, i) => ({
  t: i,
  v: 200 - Math.round(Math.sin(i / 3) * 12) - i * 1.5,
}));
const trendFlat = Array.from({ length: 24 }).map((_, i) => ({
  t: i,
  v: 50 + Math.round(Math.sin(i / 2) * 4),
}));

export const Default: Story = {
  render: () => (
    <MetricCard style={{ width: 280 }}>
      <MetricCardHeader>
        <MetricCardLabel>Active users</MetricCardLabel>
      </MetricCardHeader>
      <MetricCardContent>
        <MetricCardValue>12,481</MetricCardValue>
        <MetricCardDifferential variant="positive">+8.2%</MetricCardDifferential>
      </MetricCardContent>
      <MetricCardSparkline data={trendUp} dataKey="v" />
    </MetricCard>
  ),
};

export const Positive: Story = {
  render: () => (
    <MetricCard style={{ width: 280 }}>
      <MetricCardHeader>
        <MetricCardLabel>Revenue</MetricCardLabel>
      </MetricCardHeader>
      <MetricCardContent>
        <MetricCardValue>$84,210</MetricCardValue>
        <MetricCardDifferential variant="positive">+12.4%</MetricCardDifferential>
      </MetricCardContent>
      <MetricCardSparkline data={trendUp} dataKey="v" />
    </MetricCard>
  ),
};

export const Negative: Story = {
  render: () => (
    <MetricCard style={{ width: 280 }}>
      <MetricCardHeader>
        <MetricCardLabel>Churn</MetricCardLabel>
      </MetricCardHeader>
      <MetricCardContent>
        <MetricCardValue>3.2%</MetricCardValue>
        <MetricCardDifferential variant="negative">-1.1%</MetricCardDifferential>
      </MetricCardContent>
      <MetricCardSparkline data={trendDown} dataKey="v" color="var(--destructive)" />
    </MetricCard>
  ),
};

export const Neutral: Story = {
  render: () => (
    <MetricCard style={{ width: 280 }}>
      <MetricCardHeader>
        <MetricCardLabel>Avg session</MetricCardLabel>
      </MetricCardHeader>
      <MetricCardContent>
        <MetricCardValue>3m 12s</MetricCardValue>
        <MetricCardDifferential>0%</MetricCardDifferential>
      </MetricCardContent>
      <MetricCardSparkline data={trendFlat} dataKey="v" color="var(--foreground-muted)" />
    </MetricCard>
  ),
};

export const Loading: Story = {
  render: () => (
    <MetricCard style={{ width: 280 }} isLoading>
      <MetricCardHeader>
        <MetricCardLabel>Loading…</MetricCardLabel>
      </MetricCardHeader>
      <MetricCardContent>
        <MetricCardValue>—</MetricCardValue>
        <MetricCardDifferential>—</MetricCardDifferential>
      </MetricCardContent>
      <MetricCardSparkline data={trendUp} dataKey="v" />
    </MetricCard>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 280px)', gap: 16 }}>
      <MetricCard>
        <MetricCardHeader>
          <MetricCardLabel>Sign-ups</MetricCardLabel>
        </MetricCardHeader>
        <MetricCardContent>
          <MetricCardValue>1,204</MetricCardValue>
          <MetricCardDifferential variant="positive">+4.1%</MetricCardDifferential>
        </MetricCardContent>
        <MetricCardSparkline data={trendUp} dataKey="v" />
      </MetricCard>
      <MetricCard>
        <MetricCardHeader>
          <MetricCardLabel>Errors</MetricCardLabel>
        </MetricCardHeader>
        <MetricCardContent>
          <MetricCardValue>27</MetricCardValue>
          <MetricCardDifferential variant="negative">-12%</MetricCardDifferential>
        </MetricCardContent>
        <MetricCardSparkline data={trendDown} dataKey="v" color="var(--destructive)" />
      </MetricCard>
      <MetricCard>
        <MetricCardHeader>
          <MetricCardLabel>Latency p95</MetricCardLabel>
        </MetricCardHeader>
        <MetricCardContent>
          <MetricCardValue>248ms</MetricCardValue>
          <MetricCardDifferential>0%</MetricCardDifferential>
        </MetricCardContent>
        <MetricCardSparkline data={trendFlat} dataKey="v" color="var(--foreground-muted)" />
      </MetricCard>
      <MetricCard isLoading>
        <MetricCardHeader>
          <MetricCardLabel>Loading</MetricCardLabel>
        </MetricCardHeader>
        <MetricCardContent>
          <MetricCardValue>—</MetricCardValue>
          <MetricCardDifferential>—</MetricCardDifferential>
        </MetricCardContent>
        <MetricCardSparkline data={trendUp} dataKey="v" />
      </MetricCard>
    </div>
  ),
};

// Light/dark variants — Storybook theme toolbar handles document-level theming.
// These stories duplicate the default layout under fixed backgrounds for a
// quick side-by-side parity check.
export const LightDarkPair: Story = {
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 280px)', gap: 16 }}>
      <div
        data-theme="light"
        style={{ background: 'var(--background-default)', padding: 8, borderRadius: 8 }}
      >
        <MetricCard>
          <MetricCardHeader>
            <MetricCardLabel>Light</MetricCardLabel>
          </MetricCardHeader>
          <MetricCardContent>
            <MetricCardValue>12,481</MetricCardValue>
            <MetricCardDifferential variant="positive">+8.2%</MetricCardDifferential>
          </MetricCardContent>
          <MetricCardSparkline data={trendUp} dataKey="v" />
        </MetricCard>
      </div>
      <div
        data-theme="dark"
        className="dark"
        style={{ background: 'var(--background-default)', padding: 8, borderRadius: 8 }}
      >
        <MetricCard>
          <MetricCardHeader>
            <MetricCardLabel>Dark</MetricCardLabel>
          </MetricCardHeader>
          <MetricCardContent>
            <MetricCardValue>12,481</MetricCardValue>
            <MetricCardDifferential variant="positive">+8.2%</MetricCardDifferential>
          </MetricCardContent>
          <MetricCardSparkline data={trendUp} dataKey="v" />
        </MetricCard>
      </div>
    </div>
  ),
};
