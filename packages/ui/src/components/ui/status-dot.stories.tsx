import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { StatusDot } from './status-dot';

const meta = {
  title: 'UI/StatusDot',
  component: StatusDot,
  argTypes: {
    size: { control: 'select', options: ['sm', 'default', 'lg'] },
  },
} satisfies Meta<typeof StatusDot>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    className: 'bg-brand',
  },
};

export const Sizes: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <div className="flex items-center gap-1.5">
        <StatusDot size="sm" className="bg-brand" />
        <span className="text-foreground-light text-xs">sm</span>
      </div>
      <div className="flex items-center gap-1.5">
        <StatusDot size="default" className="bg-brand" />
        <span className="text-foreground-light text-xs">default</span>
      </div>
      <div className="flex items-center gap-1.5">
        <StatusDot size="lg" className="bg-brand" />
        <span className="text-foreground-light text-xs">lg</span>
      </div>
    </div>
  ),
};

export const SemanticColors: Story = {
  render: () => (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <StatusDot className="bg-brand" />
        <span className="text-foreground-light text-xs">brand / active / online</span>
      </div>
      <div className="flex items-center gap-1.5">
        <StatusDot className="bg-warning" />
        <span className="text-foreground-light text-xs">warning / degraded</span>
      </div>
      <div className="flex items-center gap-1.5">
        <StatusDot className="bg-destructive" />
        <span className="text-foreground-light text-xs">destructive / failing</span>
      </div>
      <div className="flex items-center gap-1.5">
        <StatusDot className="bg-info" />
        <span className="text-foreground-light text-xs">info</span>
      </div>
      <div className="flex items-center gap-1.5">
        <StatusDot className="bg-foreground-lighter/40" />
        <span className="text-foreground-light text-xs">muted / inactive</span>
      </div>
    </div>
  ),
};

export const Pulsing: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <StatusDot className="bg-primary animate-pulse" />
      <span className="text-foreground-light text-xs">Running</span>
    </div>
  ),
};
