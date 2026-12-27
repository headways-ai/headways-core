import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Nav } from './nav';

const meta: Meta<typeof Nav> = {
  title: 'Layout/Nav',
  component: Nav,
};

export default meta;
type Story = StoryObj<typeof Nav>;

const links = [
  { href: '/', label: 'Home' },
  { href: '/docs', label: 'Docs' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/blog', label: 'Blog' },
];

export const Default: Story = {
  render: () => (
    <div style={{ height: 96, position: 'relative' }}>
      <Nav links={links} currentPath="/" />
    </div>
  ),
};

export const CustomBrand: Story = {
  render: () => (
    <div style={{ height: 96, position: 'relative' }}>
      <Nav links={links} brand="Northstar Design" currentPath="/" />
    </div>
  ),
};

export const Minimal: Story = {
  render: () => (
    <div style={{ height: 96, position: 'relative' }}>
      <Nav links={[{ href: '/', label: 'Home' }]} currentPath="/" />
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, position: 'relative' }}>
      <div style={{ position: 'relative', height: 72 }}>
        <Nav links={links} currentPath="/" />
      </div>
      <div style={{ position: 'relative', height: 72 }}>
        <Nav links={links} brand="Northstar Design" currentPath="/" />
      </div>
    </div>
  ),
};
