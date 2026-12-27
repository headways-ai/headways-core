import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { ThemeProvider } from './theme-provider';
import { ThemeToggle } from './theme-toggle';

const meta: Meta<typeof ThemeToggle> = {
  title: 'Theme/ThemeToggle',
  component: ThemeToggle,
  decorators: [
    (Story) => (
      <ThemeProvider>
        <Story />
      </ThemeProvider>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof ThemeToggle>;

export const Default: Story = {
  render: () => <ThemeToggle />,
};

export const SmallSize: Story = {
  render: () => <ThemeToggle size="sm" />,
};

export const ExtraSmall: Story = {
  render: () => <ThemeToggle size="xs" />,
};

export const HideSystem: Story = {
  render: () => <ThemeToggle hideSystem />,
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
      <ThemeToggle size="xs" />
      <ThemeToggle size="sm" />
      <ThemeToggle size="default" />
      <ThemeToggle hideSystem />
    </div>
  ),
};
