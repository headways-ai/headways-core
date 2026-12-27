import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { toast } from 'sonner';
import { Toaster } from './toast';

/**
 * Toasts are fired from a play function with `duration: Infinity` so they
 * never auto-dismiss, and the Toaster gets `expand` so every toast is fully
 * visible instead of stacked. The full-viewport decorator keeps the
 * fixed-position toasts inside the snapshot clip region.
 */
const meta: Meta<typeof Toaster> = {
  title: 'Overlay/Toaster',
  component: Toaster,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div style={{ height: '100vh', width: '100%' }}>
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof Toaster>;

export const Default: Story = {
  render: () => <Toaster position="bottom-right" expand />,
  play: async () => {
    toast('Workspace saved', {
      description: 'All changes synced a moment ago.',
      duration: Infinity,
    });
  },
};

export const AllTypes: Story = {
  render: () => <Toaster position="bottom-right" expand />,
  play: async () => {
    toast.success('Report exported', { duration: Infinity });
    toast.info('A new version is available', { duration: Infinity });
    toast.warning('Storage is almost full', { duration: Infinity });
    toast.error('Failed to sync workspace', { duration: Infinity });
  },
};

export const WithAction: Story = {
  render: () => <Toaster position="bottom-right" expand />,
  play: async () => {
    toast('Member removed', {
      description: 'They no longer have access to this workspace.',
      duration: Infinity,
      action: { label: 'Undo', onClick: () => undefined },
    });
  },
};
