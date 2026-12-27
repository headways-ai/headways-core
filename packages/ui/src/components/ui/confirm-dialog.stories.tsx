import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { ConfirmDialog } from './confirm-dialog';
import { Button } from './button';

const meta: Meta<typeof ConfirmDialog> = {
  title: 'Overlay/ConfirmDialog',
  component: ConfirmDialog,
};

export default meta;
type Story = StoryObj<typeof ConfirmDialog>;

function Harness(props: Partial<React.ComponentProps<typeof ConfirmDialog>>) {
  const [open, setOpen] = React.useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Are you sure?"
        description="This will affect downstream data."
        onConfirm={() => setOpen(false)}
        {...props}
      />
    </>
  );
}

export const Default: Story = { render: () => <Harness /> };

export const Destructive: Story = {
  render: () => (
    <Harness
      title="Delete project?"
      description="This action cannot be undone."
      variant="destructive"
      confirmLabel="Delete"
    />
  ),
};

export const Loading: Story = {
  render: () => <Harness loading title="Saving…" description="Working on it." />,
};

export const CustomLabels: Story = {
  render: () => (
    <Harness
      title="Publish to production?"
      description="The change goes live immediately."
      confirmLabel="Publish"
      cancelLabel="Not yet"
    />
  ),
};
