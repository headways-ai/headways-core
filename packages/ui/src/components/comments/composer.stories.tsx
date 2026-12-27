import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { CommentComposer } from './composer';
import { CommentMentionPicker, filterMentions, mentionComboboxProps } from './mention-picker';
import { CommentThreadCard } from './thread-card';

const meta = {
  title: 'Comments/CommentComposer',
  component: CommentComposer,
} satisfies Meta<typeof CommentComposer>;

export default meta;
type Story = StoryObj<typeof meta>;

const TEAM = [
  { id: '1', name: 'Olivia Owner', email: 'olivia@example.com' },
  { id: '2', name: 'Avery Admin', email: 'avery@example.com' },
  { id: '3', name: 'Morgan Member', email: 'morgan@example.com' },
];

function Rail({ children }: { children: React.ReactNode }) {
  return <div style={{ width: 260 }}>{children}</div>;
}

export const NewComment: Story = {
  render: function Render() {
    const [body, setBody] = React.useState('');
    return (
      <Rail>
        <CommentComposer
          value={body}
          onValueChange={setBody}
          onSubmit={() => setBody('')}
          onCancel={() => setBody('')}
          onMention={() => setBody(`${body}@`)}
          autoFocus={false}
        />
      </Rail>
    );
  },
};

/** A reply sits at the foot of its thread, full width. */
export const Reply: Story = {
  render: function Render() {
    const [body, setBody] = React.useState('Agreed, this should say which tier.');
    return (
      <Rail>
        <CommentThreadCard expanded>
          <CommentComposer
            value={body}
            onValueChange={setBody}
            onSubmit={() => setBody('')}
            onCancel={() => setBody('')}
            onMention={() => setBody(`${body}@`)}
            submitLabel="Reply"
            placeholder="Reply…"
            autoFocus={false}
          />
        </CommentThreadCard>
      </Rail>
    );
  },
};

/** Typing `@` offers the roster; the card stops clipping so the list shows. */
export const WithMentionPicker: Story = {
  render: function Render() {
    const [body, setBody] = React.useState('cc @');
    const listboxId = React.useId();
    const open = /@[^\s@]*$/.test(body);
    const matches = open ? filterMentions(TEAM, body.slice(body.lastIndexOf('@') + 1)) : [];
    return (
      <Rail>
        <CommentThreadCard expanded>
          <CommentComposer
            value={body}
            onValueChange={setBody}
            onSubmit={() => setBody('')}
            onCancel={() => setBody('')}
            autoFocus={false}
            textareaProps={mentionComboboxProps({
              open,
              count: matches.length,
              listboxId,
              activeIndex: 0,
            })}
            picker={
              open ? (
                <CommentMentionPicker
                  users={matches}
                  activeIndex={0}
                  listboxId={listboxId}
                  onPick={(user) => setBody(`${body}${user.name} `)}
                />
              ) : null
            }
          />
        </CommentThreadCard>
      </Rail>
    );
  },
};
