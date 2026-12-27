import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { ThemedLogo } from './themed-logo';

/**
 * ThemedLogo swaps between a light and a dark asset via `dark:` utilities.
 * Storybook serves no static logo assets, so the stories pass inline SVG
 * data URIs; the two sources are labeled so the active one is obvious in
 * each theme snapshot.
 */
function svgDataUri(label: string, fg: string, bg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="48"><rect width="160" height="48" rx="8" fill="${bg}"/><text x="80" y="30" font-family="monospace" font-size="14" text-anchor="middle" fill="${fg}">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// Grayscale named colors only; these are story fixtures, not UI chrome
// (data URIs cannot consume CSS variables, and the token audit blocks hex).
const LIGHT_SRC = svgDataUri('light logo', 'dimgray', 'gainsboro');
const DARK_SRC = svgDataUri('dark logo', 'gainsboro', 'dimgray');

const meta: Meta<typeof ThemedLogo> = {
  title: 'Theme/ThemedLogo',
  component: ThemedLogo,
};

export default meta;
type Story = StoryObj<typeof ThemedLogo>;

export const Default: Story = {
  args: {
    lightSrc: LIGHT_SRC,
    darkSrc: DARK_SRC,
    alt: 'Headways',
    width: 160,
    height: 48,
  },
};

export const Small: Story = {
  args: {
    lightSrc: LIGHT_SRC,
    darkSrc: DARK_SRC,
    alt: 'Headways',
    width: 80,
    height: 24,
  },
};
