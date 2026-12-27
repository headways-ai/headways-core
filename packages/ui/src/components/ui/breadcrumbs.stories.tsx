import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { Breadcrumbs } from './breadcrumbs';

const meta = {
  title: 'UI/Breadcrumbs',
  component: Breadcrumbs,
} satisfies Meta<typeof Breadcrumbs>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    items: [
      { label: 'Workspaces', to: '/workspaces' },
      { label: 'Acme', to: '/workspaces/acme' },
      { label: 'Settings' },
    ],
  },
};

export const TwoLevel: Story = {
  args: {
    items: [{ label: 'Home', to: '/' }, { label: 'Profile' }],
  },
};

export const Deep: Story = {
  args: {
    items: [
      { label: 'Workspaces', to: '/workspaces' },
      { label: 'Acme', to: '/workspaces/acme' },
      { label: 'Projects', to: '/workspaces/acme/projects' },
      { label: 'Launch plan', to: '/workspaces/acme/projects/launch' },
      { label: 'Edit' },
    ],
  },
};

export const Sizes: Story = {
  args: { items: [] },
  render: () => (
    <div className="grid w-[480px] gap-4">
      <Breadcrumbs
        size="default"
        items={[{ label: 'Skills', to: '/skills' }, { label: 'wiki-query' }]}
      />
      <Breadcrumbs
        size="sm"
        items={[{ label: 'Skills', to: '/skills' }, { label: 'wiki-query' }]}
      />
    </div>
  ),
};

export const LastCrumbTruncation: Story = {
  args: { items: [] },
  render: () => (
    <div className="w-64">
      <Breadcrumbs
        items={[
          { label: 'Routines', to: '/routines' },
          { label: 'Weekly design digest with a very long routine name that should truncate' },
        ]}
      />
    </div>
  ),
};

export const VariantsGrid: Story = {
  args: { items: [] },
  render: () => (
    <div className="grid w-[480px] gap-6">
      <Breadcrumbs items={[{ label: 'Home' }]} />
      <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Profile' }]} />
      <Breadcrumbs
        items={[
          { label: 'Workspaces', to: '/workspaces' },
          { label: 'Acme', to: '/workspaces/acme' },
          { label: 'Settings' },
        ]}
      />
      <Breadcrumbs
        items={[
          { label: 'Workspaces', to: '/workspaces' },
          { label: 'Acme', to: '/workspaces/acme' },
          { label: 'Projects', to: '/workspaces/acme/projects' },
          { label: 'Launch plan' },
        ]}
      />
    </div>
  ),
};
