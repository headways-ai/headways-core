import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  Badge,
  BADGE_SEMANTIC_VARIANTS,
  BADGE_PALETTE_VARIANTS,
  BADGE_SUBTLE_TONES,
} from './badge';

// Derived from the badge recipe maps — adding a variant there flows here.
const SEMANTIC = [...BADGE_SEMANTIC_VARIANTS, 'link'] as const;
const PALETTE = BADGE_PALETTE_VARIANTS;

const meta = {
  title: 'UI/Badge',
  component: Badge,
  argTypes: {
    variant: {
      control: 'select',
      options: [...SEMANTIC, ...PALETTE],
    },
    size: { control: 'select', options: ['sm', 'default', 'lg'] },
  },
} satisfies Meta<typeof Badge>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { children: 'Badge' } };

export const Semantic: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', maxWidth: 600 }}>
      {SEMANTIC.map((v) => (
        <Badge key={v} variant={v}>
          {v}
        </Badge>
      ))}
    </div>
  ),
};

export const Palette: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {PALETTE.map((v) => (
        <Badge key={v} variant={v}>
          {v}
        </Badge>
      ))}
    </div>
  ),
};

export const Subtle: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {BADGE_SUBTLE_TONES.map((tone) => (
          <Badge key={tone} variant="subtle" tone={tone}>
            {tone}
          </Badge>
        ))}
        {/* `pulse` animates the dot for in-progress states (e.g. a running task). */}
        <Badge variant="subtle" tone="success" pulse>
          working
        </Badge>
      </div>
      {/* The subtle pill honors the `size` axis (sm / default / lg). */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Badge variant="subtle" tone="success" size="sm">
          small
        </Badge>
        <Badge variant="subtle" tone="success" size="default">
          default
        </Badge>
        <Badge variant="subtle" tone="success" size="lg">
          large
        </Badge>
      </div>
    </div>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <Badge size="sm">Small</Badge>
      <Badge size="default">Default</Badge>
      <Badge size="lg">Large</Badge>
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, max-content)', gap: 8 }}>
      {[...SEMANTIC, ...PALETTE].map((v) => (
        <Badge key={v} variant={v}>
          {v}
        </Badge>
      ))}
    </div>
  ),
};
