import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { CommentMentionPicker, filterMentions } from './mention-picker';

const meta = {
  title: 'Comments/CommentMentionPicker',
  component: CommentMentionPicker,
} satisfies Meta<typeof CommentMentionPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

const TEAM = [
  { id: '1', name: 'Olivia Owner', email: 'olivia@example.com' },
  { id: '2', name: 'Avery Admin', email: 'avery@example.com' },
  { id: '3', name: 'Morgan Member', email: 'morgan@example.com' },
  { id: '4', name: 'Sam', email: 'sam@example.com' },
  { id: '5', name: 'Sam Altman', email: 'altman@example.com' },
];

/** The picker is positioned against a composer's textarea. */
function Anchored({ children }: { children: React.ReactNode }) {
  return <div style={{ position: 'relative', width: 260, height: 220 }}>{children}</div>;
}

export const Default: Story = {
  render: function Render() {
    const listboxId = React.useId();
    return (
      <Anchored>
        <CommentMentionPicker
          users={TEAM}
          activeIndex={0}
          listboxId={listboxId}
          onPick={() => {}}
        />
      </Anchored>
    );
  },
};

/** Arrow keys move the highlight; the active row is what Enter picks. */
export const ActiveRow: Story = {
  render: function Render() {
    const listboxId = React.useId();
    return (
      <Anchored>
        <CommentMentionPicker
          users={TEAM}
          activeIndex={2}
          listboxId={listboxId}
          onPick={() => {}}
        />
      </Anchored>
    );
  },
};

/** Name and email both match, so a shared first name can be narrowed. */
export const Filtered: Story = {
  render: function Render() {
    const listboxId = React.useId();
    return (
      <Anchored>
        <CommentMentionPicker
          users={filterMentions(TEAM, 'sam')}
          activeIndex={0}
          listboxId={listboxId}
          onPick={() => {}}
        />
      </Anchored>
    );
  },
};
