import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Plus, Filter } from 'lucide-react';
import { PageActionBar } from './page-action-bar';
import { Button } from './button';

const meta: Meta<typeof PageActionBar> = {
  title: 'Layout/PageActionBar',
  component: PageActionBar,
};

export default meta;
type Story = StoryObj<typeof PageActionBar>;

export const Default: Story = {
  render: () => (
    <div style={{ width: 720 }}>
      <PageActionBar>
        <h1 style={{ fontSize: 16, fontWeight: 'var(--font-weight-semibold)' }}>Projects</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="outline" size="sm">
            <Filter /> Filter
          </Button>
          <Button size="sm">
            <Plus /> New
          </Button>
        </div>
      </PageActionBar>
    </div>
  ),
};

export const TitleOnly: Story = {
  render: () => (
    <div style={{ width: 720 }}>
      <PageActionBar>
        <h1 style={{ fontSize: 16, fontWeight: 'var(--font-weight-semibold)' }}>Dashboard</h1>
      </PageActionBar>
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: 720 }}>
      <PageActionBar>
        <h1 style={{ fontSize: 16, fontWeight: 'var(--font-weight-semibold)' }}>Title only</h1>
      </PageActionBar>
      <PageActionBar>
        <h1 style={{ fontSize: 16, fontWeight: 'var(--font-weight-semibold)' }}>Title + action</h1>
        <Button size="sm">Action</Button>
      </PageActionBar>
      <PageActionBar>
        <h1 style={{ fontSize: 16, fontWeight: 'var(--font-weight-semibold)' }}>
          Title + multiple
        </h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="outline" size="sm">
            Filter
          </Button>
          <Button size="sm">New</Button>
        </div>
      </PageActionBar>
    </div>
  ),
};
