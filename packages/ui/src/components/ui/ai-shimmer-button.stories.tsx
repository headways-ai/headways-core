import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { AIShimmerButton } from './ai-shimmer-button';

/**
 * Visual-parity checklist for AIShimmerButton. Covers default, custom-icon,
 * hover, and reduced-motion states so Chromatic can baseline the shimmer.
 */
const SparkGlyph = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M8 1l1.6 4.4L14 7l-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.6L8 1z" />
  </svg>
);

const StarGlyph = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M8 0l2 6h6l-5 3.5L13 16l-5-3.5L3 16l2-6.5L0 6h6z" />
  </svg>
);

const meta = {
  title: 'Form/AIShimmerButton',
  component: AIShimmerButton,
  argTypes: {
    size: {
      control: 'select',
      options: ['icon-xs', 'icon-sm', 'icon', 'icon-md', 'icon-lg'],
    },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof AIShimmerButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    'aria-label': 'Open AI menu',
    children: <SparkGlyph />,
  },
};

export const WithCustomIcon: Story = {
  args: {
    'aria-label': 'Open AI menu',
    children: <StarGlyph />,
  },
};

export const Hover: Story = {
  parameters: { pseudo: { hover: true } },
  args: {
    'aria-label': 'Open AI menu',
    children: <SparkGlyph />,
  },
};

export const ReducedMotion: Story = {
  parameters: {
    chromatic: { prefersReducedMotion: 'reduce' },
  },
  args: {
    'aria-label': 'Open AI menu',
    children: <SparkGlyph />,
  },
};

export const AllSizes: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      {(['icon-xs', 'icon-sm', 'icon', 'icon-md', 'icon-lg'] as const).map((size) => (
        <AIShimmerButton key={size} size={size} aria-label={size}>
          <SparkGlyph />
        </AIShimmerButton>
      ))}
    </div>
  ),
};
