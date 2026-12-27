import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { AsciiWaves } from './ascii-waves';

/**
 * Canvas-driven ASCII flow field. The animation loop is time-based
 * (performance.now), so frames are nondeterministic run-to-run; the whole
 * file is tagged `no-snapshot` so the Playwright visual suite skips it.
 * Chromatic may still capture it, which is acceptable.
 */
const meta: Meta<typeof AsciiWaves> = {
  title: 'UI/AsciiWaves',
  component: AsciiWaves,
  tags: ['no-snapshot'],
  decorators: [
    (Story) => (
      <div style={{ width: 480, height: 280 }}>
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof AsciiWaves>;

export const Default: Story = {};

export const Inverted: Story = {
  args: { invert: true },
};

export const DenseField: Story = {
  args: { elementSize: 10, noiseScale: 3, intensity: 1 },
};

export const SlowDrift: Story = {
  args: { speed: 0.15, waveTension: 0.15, waveTwist: 0.04 },
};
