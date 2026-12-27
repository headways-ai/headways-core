import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Separator } from './separator';

const meta = {
  title: 'UI/Separator',
  component: Separator,
} satisfies Meta<typeof Separator>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Horizontal: Story = {
  render: () => (
    <div style={{ width: 320 }}>
      <p>Above</p>
      <Separator />
      <p>Below</p>
    </div>
  ),
};

export const Vertical: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', height: 24 }}>
      <span>Left</span>
      <Separator orientation="vertical" />
      <span>Middle</span>
      <Separator orientation="vertical" />
      <span>Right</span>
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 24, width: 320 }}>
      <div>
        <p style={{ marginBottom: 4 }}>Horizontal</p>
        <Separator />
      </div>
      <div>
        <p style={{ marginBottom: 4 }}>Vertical</p>
        <div style={{ display: 'flex', gap: 12, height: 24 }}>
          <span>A</span>
          <Separator orientation="vertical" />
          <span>B</span>
        </div>
      </div>
    </div>
  ),
};
