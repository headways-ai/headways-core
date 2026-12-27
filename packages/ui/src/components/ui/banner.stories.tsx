import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Banner } from './banner';

const meta: Meta<typeof Banner> = {
  title: 'UI/Banner',
  component: Banner,
  parameters: { layout: 'fullscreen' },
  argTypes: {
    variant: { control: 'select', options: ['info', 'success', 'warning', 'destructive'] },
  },
};

export default meta;
type Story = StoryObj<typeof Banner>;

const Action = ({ label = 'View updates' }: { label?: string }) => (
  <a href="#" className="underline underline-offset-2">
    {label}
  </a>
);

export const Info: Story = {
  render: () => <Banner variant="info">Scheduled maintenance tonight from 11pm–12am PT.</Banner>,
};

export const Success: Story = {
  render: () => (
    <Banner variant="success" action={<Action />}>
      Completed. Your changes to <strong>Daily important email check</strong> have been applied.
    </Banner>
  ),
};

export const Warning: Story = {
  render: () => (
    <Banner variant="warning" onDismiss={() => {}}>
      A connector needs to be reconnected before this routine can run.
    </Banner>
  ),
};

export const Destructive: Story = {
  render: () => (
    <Banner variant="destructive" action={<Action label="Status page" />}>
      We're experiencing a partial outage. Some runs may be delayed.
    </Banner>
  ),
};

export const NoIcon: Story = {
  render: () => (
    <Banner variant="info" icon={null}>
      A plain banner with no leading icon.
    </Banner>
  ),
};

export const CustomIcon: Story = {
  render: () => (
    <Banner variant="info" icon={<span aria-hidden>🛠️</span>}>
      Custom leading icon via the icon slot.
    </Banner>
  ),
};

export const AllVariants: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <Banner variant="info" action={<Action label="Learn more" />}>
        Info — scheduled maintenance tonight.
      </Banner>
      <Banner variant="success" action={<Action />}>
        Success — your changes have been applied.
      </Banner>
      <Banner variant="warning" onDismiss={() => {}}>
        Warning — a connector needs attention.
      </Banner>
      <Banner variant="destructive" action={<Action label="Status page" />}>
        Destructive — partial outage in progress.
      </Banner>
    </div>
  ),
};
