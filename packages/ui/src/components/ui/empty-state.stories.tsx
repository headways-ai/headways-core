import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Inbox, FileText, Search, Users } from 'lucide-react';

import { EmptyState } from './empty-state';

const meta = {
  title: 'UI/EmptyState',
  component: EmptyState,
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    icon: Inbox,
    title: 'No items yet',
    description: 'Items will appear here once added.',
  },
};

export const WithAction: Story = {
  args: {
    icon: FileText,
    title: 'No documents',
    description: 'Upload your first document to get started.',
    action: { label: 'Upload', onClick: () => {} },
  },
};

export const VariantsGrid: Story = {
  args: { icon: Inbox, title: '', description: '' },
  render: () => (
    <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'repeat(2, minmax(280px, 1fr))' }}>
      <EmptyState
        icon={Inbox}
        title="Inbox empty"
        description="No incoming items yet."
      />
      <EmptyState
        icon={Search}
        title="No matches"
        description="Try a different filter or search term."
      />
      <EmptyState
        icon={FileText}
        title="No documents"
        description="Upload your first document."
        action={{ label: 'Upload', onClick: () => {} }}
      />
      <EmptyState
        icon={Users}
        title="No members"
        description="Invite teammates to collaborate."
        action={{ label: 'Invite', onClick: () => {} }}
      />
    </div>
  ),
};
