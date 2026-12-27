import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Home, FolderKanban, Users, Settings, FileText, ExternalLink } from 'lucide-react';
import { AppIconRail } from './app-icon-rail';

const meta: Meta<typeof AppIconRail> = {
  title: 'Layout/AppIconRail',
  component: AppIconRail,
};

export default meta;
type Story = StoryObj<typeof AppIconRail>;

const items = [
  { icon: Home, href: '/', label: 'Home' },
  { icon: FolderKanban, href: '/projects', label: 'Projects' },
  { icon: Users, href: '/team', label: 'Team' },
  { icon: FileText, href: '/docs', label: 'Docs', dividerBefore: true },
];

const bottomItems = [
  { icon: Settings, href: '/settings', label: 'Settings' },
  { icon: ExternalLink, href: 'https://example.com', label: 'Help', external: true },
];

export const Default: Story = {
  render: () => (
    <div style={{ display: 'flex', height: 520, width: 260 }}>
      <AppIconRail items={items} bottomItems={bottomItems} currentPath="/" />
    </div>
  ),
};

export const WithLogo: Story = {
  render: () => (
    <div style={{ display: 'flex', height: 520, width: 260 }}>
      <AppIconRail
        items={items}
        bottomItems={bottomItems}
        logo={<div style={{ fontWeight: 'var(--font-weight-semibold)' }}>Northstar</div>}
        currentPath="/"
      />
    </div>
  ),
};

export const WithFooter: Story = {
  render: () => (
    <div style={{ display: 'flex', height: 520, width: 260 }}>
      <AppIconRail
        items={items}
        bottomItems={bottomItems}
        footerSlot={<div style={{ fontSize: 12 }}>alex@example.test</div>}
        currentPath="/"
      />
    </div>
  ),
};

export const WithStatus: Story = {
  render: () => (
    <div style={{ display: 'flex', height: 520, width: 260 }}>
      <AppIconRail
        items={items}
        bottomItems={bottomItems}
        statusSlot={<div style={{ fontSize: 11 }}>main · clean</div>}
        currentPath="/"
      />
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 16, height: 480 }}>
      <div style={{ width: 240 }}>
        <AppIconRail items={items} currentPath="/" />
      </div>
      <div style={{ width: 240 }}>
        <AppIconRail items={items} bottomItems={bottomItems} currentPath="/" />
      </div>
      <div style={{ width: 240 }}>
        <AppIconRail
          items={items}
          bottomItems={bottomItems}
          footerSlot={<div style={{ fontSize: 12 }}>alex@example.test</div>}
          currentPath="/"
        />
      </div>
    </div>
  ),
};
