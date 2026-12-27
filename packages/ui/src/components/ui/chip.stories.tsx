import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Chip, CHIP_VARIANTS } from './chip';

const meta = {
  title: 'UI/Chip',
  component: Chip,
} satisfies Meta<typeof Chip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Variants: Story = {
  render: () => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      {CHIP_VARIANTS.map((variant) => (
        <Chip key={variant} variant={variant} label={`@${variant}`} />
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <Chip variant="skill" size="sm" label="research-video" />
      <Chip variant="skill" size="default" label="research-video" />
    </div>
  ),
};

export const LongLabels: Story = {
  render: () => (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center',
        maxWidth: 480,
      }}
    >
      <Chip
        variant="file"
        label="compass_artifact_wf-02b3f384-d5f1-4bc4-bf8d-c8bc0059491b_text_markdown.md"
      />
      <Chip variant="connector" label="a-very-long-connector-display-name-with-suffix" />
    </div>
  ),
};
