import type { Meta, StoryObj } from '@storybook/react';

import { MentionPill } from './mention-pill';

const meta = {
  title: 'Conversation/MentionPill',
  component: MentionPill,
  parameters: { layout: 'centered' },
} satisfies Meta<typeof MentionPill>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithImage: Story = {
  args: { userId: 'u1', name: '@Jane Doe', image: 'https://i.pravatar.cc/40?img=5' },
};

export const Initials: Story = {
  args: { userId: 'u2', name: '@Bob Smith', image: null },
};

export const Headways: Story = {
  args: { userId: 'agent', name: '@Headways', image: null },
};