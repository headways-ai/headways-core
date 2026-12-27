import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { HeadwaysAvatar, HeadwaysMark } from './headways-avatar';

const meta = {
  title: 'UI/HeadwaysAvatar',
  component: HeadwaysAvatar,
} satisfies Meta<typeof HeadwaysAvatar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => <HeadwaysAvatar />,
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      {/* 16px chip spec (default), 24px agent-turn spec, 32px rail spec */}
      <HeadwaysAvatar />
      <HeadwaysAvatar className="size-6" />
      <HeadwaysAvatar className="size-8" />
    </div>
  ),
};

export const DisabledAgent: Story = {
  // The muted treatment ConversationPane applies when the agent is not
  // participating in the selected thread.
  render: () => <HeadwaysAvatar className="size-6 opacity-40 grayscale" />,
};

export const Mark: Story = {
  render: () => <HeadwaysMark className="text-foreground size-8" />,
};
