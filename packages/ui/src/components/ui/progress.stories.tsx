import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Progress } from './progress';

const meta = {
  title: 'UI/Progress',
  component: Progress,
} satisfies Meta<typeof Progress>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { value: 60 },
  render: (args) => (
    <div style={{ width: 320 }}>
      <Progress {...args} />
    </div>
  ),
};

export const Steps: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: 320 }}>
      {[0, 25, 50, 75, 100].map((v) => (
        <div key={v}>
          <p style={{ fontSize: 12, marginBottom: 4 }}>{v}%</p>
          <Progress value={v} />
        </div>
      ))}
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12, width: 320 }}>
      <Progress value={10} />
      <Progress value={40} />
      <Progress value={70} />
      <Progress value={100} />
    </div>
  ),
};
