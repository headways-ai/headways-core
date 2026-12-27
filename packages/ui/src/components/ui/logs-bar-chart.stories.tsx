import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { LogsBarChart, type LogsDataPoint } from './logs-bar-chart';

const meta: Meta<typeof LogsBarChart> = {
  title: 'UI/LogsBarChart',
  component: LogsBarChart,
};

export default meta;
type Story = StoryObj<typeof LogsBarChart>;

// Deterministic, snapshot-friendly story data. Uses a stable epoch and
// stable cosine-based jitter so visual baselines don't drift between runs.
function genData(count: number, opts?: { errRate?: number; warnRate?: number }): LogsDataPoint[] {
  const errRate = opts?.errRate ?? 0.05;
  const warnRate = opts?.warnRate ?? 0.15;
  const start = Date.UTC(2026, 0, 1);
  return Array.from({ length: count }).map((_, i) => {
    const jitter = (Math.cos(i / 2.7) + 1) / 2; // 0..1, deterministic
    const total = 80 + Math.round(Math.sin(i / 4) * 30 + jitter * 20);
    const error_count = Math.round(total * errRate * (0.5 + jitter));
    const warning_count = Math.round(total * warnRate * (0.5 + jitter));
    const ok_count = Math.max(0, total - error_count - warning_count);
    return {
      timestamp: new Date(start + i * 60_000).toISOString(),
      ok_count,
      error_count,
      warning_count,
    };
  });
}

const healthy = genData(60);
const noisy = genData(60, { errRate: 0.25, warnRate: 0.2 });
const calm = genData(60, { errRate: 0.01, warnRate: 0.03 });

export const Default: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LogsBarChart data={healthy} />
    </div>
  ),
};

export const WithTimestamps: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LogsBarChart data={healthy} showTimestamps height={140} />
    </div>
  ),
};

export const Noisy: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LogsBarChart data={noisy} />
    </div>
  ),
};

export const Calm: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LogsBarChart data={calm} />
    </div>
  ),
};

export const Loading: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LogsBarChart data={[]} isLoading />
    </div>
  ),
};

export const Empty: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 520 }}>
      <LogsBarChart data={[]} />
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
      <LogsBarChart data={healthy} />
      <LogsBarChart data={noisy} />
      <LogsBarChart data={calm} />
      <LogsBarChart data={[]} />
    </div>
  ),
};
