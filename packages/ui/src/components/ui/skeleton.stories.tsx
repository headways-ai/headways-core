import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Skeleton } from './skeleton';

const meta = {
  title: 'UI/Skeleton',
  component: Skeleton,
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => <Skeleton style={{ height: 16, width: 200 }} />,
};

export const Shapes: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: 320 }}>
      <Skeleton style={{ height: 12, width: '60%' }} />
      <Skeleton style={{ height: 12, width: '90%' }} />
      <Skeleton style={{ height: 12, width: '40%' }} />
    </div>
  ),
};

export const CardSkeleton: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 12, width: 320 }}>
      <Skeleton style={{ height: 48, width: 48, borderRadius: 999 }} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Skeleton style={{ height: 12, width: '80%' }} />
        <Skeleton style={{ height: 12, width: '60%' }} />
      </div>
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 16, width: 320 }}>
      <Skeleton style={{ height: 16, width: '100%' }} />
      <Skeleton style={{ height: 32, width: '100%' }} />
      <Skeleton style={{ height: 64, width: '100%' }} />
      <Skeleton style={{ height: 48, width: 48, borderRadius: 999 }} />
    </div>
  ),
};
