import type { Meta, StoryObj } from '@storybook/react';
import * as React from 'react';
import { Home, FolderKanban, Users, Settings } from 'lucide-react';
import { PageTabs } from './page-tabs';

const meta: Meta<typeof PageTabs> = {
  title: 'Layout/PageTabs',
  component: PageTabs,
};

export default meta;
type Story = StoryObj<typeof PageTabs>;

const tabs = [
  { id: 'overview', label: 'Overview' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'settings', label: 'Settings' },
];

const tabsWithIcons = [
  { id: 'overview', label: 'Overview', icon: Home },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'team', label: 'Team', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Default: Story = {
  render: () => {
    const [active, setActive] = React.useState('overview');
    return <PageTabs tabs={tabs} active={active} onChange={setActive} />;
  },
};

export const WithIcons: Story = {
  render: () => {
    const [active, setActive] = React.useState('overview');
    return <PageTabs tabs={tabsWithIcons} active={active} onChange={setActive} />;
  },
};

export const VariantsGrid: Story = {
  render: () => {
    const [a, setA] = React.useState('overview');
    const [b, setB] = React.useState('overview');
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 24, width: 640 }}>
        <PageTabs tabs={tabs} active={a} onChange={setA} />
        <PageTabs tabs={tabsWithIcons} active={b} onChange={setB} />
      </div>
    );
  },
};
