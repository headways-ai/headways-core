import * as React from 'react';
import { Check, MoreHorizontal } from 'lucide-react';

import { Button } from '../ui/button';
import type { Meta, StoryObj } from '@storybook/react';

import {
  CommentBadge,
  CommentBadgeRow,
  CommentEntry,
  CommentEntryActions,
  CommentEntryGroup,
  CommentReactionPicker,
  CommentReactionPill,
  CommentReactionRow,
  CommentResolvedBadge,
  CommentThreadCard,
  CommentThreadEntries,
  CommentUnreadDot,
} from './thread-card';
import { CommentComposer } from './composer';

const meta = {
  title: 'Comments/CommentThreadCard',
  component: CommentThreadCard,
} satisfies Meta<typeof CommentThreadCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const ENTRIES = [
  {
    id: '1',
    author: 'Olivia Owner',
    time: '2 hours ago',
    body: 'Is this the number we show on the homepage today?',
  },
  {
    id: '2',
    author: 'Avery Admin',
    time: 'an hour ago',
    body: 'Yes. The analytics page still reads "coming soon", so this is the gap.',
  },
  {
    id: '3',
    author: 'Avery Admin',
    time: '20 minutes ago',
    body: 'Tracking it in the value analytics task.',
  },
];

/** The rail is 260px at a typical window; stories match it. */
function Rail({ children }: { children: React.ReactNode }) {
  return <div style={{ width: 260 }}>{children}</div>;
}

function Entries({ scroll = false }: { scroll?: boolean }) {
  return (
    <CommentThreadEntries scroll={scroll}>
      {ENTRIES.map((entry) => (
        <CommentEntry
          key={entry.id}
          author={entry.author}
          time={entry.time}
          body={entry.body}
          showName
        />
      ))}
    </CommentThreadEntries>
  );
}

export const Collapsed: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard onOpen={() => {}}>
        <Entries />
      </CommentThreadCard>
    </Rail>
  ),
};

export const Expanded: Story = {
  render: function Render() {
    const [body, setBody] = React.useState('');
    return (
      <Rail>
        <CommentThreadCard expanded>
          <Entries scroll />
          <CommentComposer
            value={body}
            onValueChange={setBody}
            onSubmit={() => setBody('')}
            onCancel={() => setBody('')}
            submitLabel="Reply"
            placeholder="Reply…"
            autoFocus={false}
          />
        </CommentThreadCard>
      </Rail>
    );
  },
};

export const Resolved: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard resolved onOpen={() => {}}>
        <CommentThreadEntries>
          <CommentBadgeRow>
            <CommentResolvedBadge />
          </CommentBadgeRow>
          <Entries />
        </CommentThreadEntries>
      </CommentThreadCard>
    </Rail>
  ),
};

/** Reviews keep a thread whose anchor has been edited away, marked as such. */
export const Orphaned: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard onOpen={() => {}}>
        <CommentThreadEntries>
          <CommentBadgeRow>
            <CommentBadge className="text-foreground" title="Anchor no longer matches">
              Orphaned
            </CommentBadge>
          </CommentBadgeRow>
          <Entries />
        </CommentThreadEntries>
      </CommentThreadCard>
    </Rail>
  ),
};

/** Links open in a new tab and mentions read as brand text. */
export const BodyTokens: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard>
        <CommentThreadEntries>
          <CommentEntryGroup>
            <CommentEntry
              author="Morgan Member"
              time="2 hours ago"
              body="@Olivia Owner see https://headways.ai/docs/acceptance-rate. Worth a look."
              showName
            />
          </CommentEntryGroup>
        </CommentThreadEntries>
      </CommentThreadCard>
    </Rail>
  ),
};

/**
 * A comment's own actions, revealed at its top right on hover: Resolve on the
 * thread's first comment, then a menu of what can be done to the comment.
 */
export const WithEntryActions: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard expanded>
        <CommentThreadEntries>
          <CommentEntry
            author="Olivia Owner"
            time="2h"
            body="Is this the number on the homepage?"
            showName
            actions={
              <CommentEntryActions pinned>
                <Button variant="ghost" size="icon-xs" aria-label="Resolve thread">
                  <Check />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label="Comment actions">
                  <MoreHorizontal />
                </Button>
              </CommentEntryActions>
            }
          />
        </CommentThreadEntries>
      </CommentThreadCard>
    </Rail>
  ),
};

/**
 * A comment this reader has not read: a dot at the card's top right, the same
 * corner the action row takes, so only one of the two ever shows.
 */
export const Unread: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard onOpen={() => {}}>
        <CommentThreadEntries>
          <CommentEntry
            author="Olivia Owner"
            time="2h"
            body="Is this the number on the homepage?"
            showName
            marker={<CommentUnreadDot />}
          />
        </CommentThreadEntries>
      </CommentThreadCard>
    </Rail>
  ),
};

/** Reactions under the body: the reader's own carries the stronger border. */
export const WithReactions: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard expanded>
        <CommentThreadEntries>
          <CommentEntry
            author="Olivia Owner"
            time="2h"
            body="Is this the number on the homepage?"
            showName
            footer={
              <CommentReactionRow>
                <CommentReactionPill emoji="👍" count={3} mine />
                <CommentReactionPill emoji="👀" count={1} />
              </CommentReactionRow>
            }
          />
        </CommentThreadEntries>
      </CommentThreadCard>
    </Rail>
  ),
};

/** The picker that adds one: a row of emoji, the reader's own ones checked. */
export const ReactionPicker: Story = {
  render: () => (
    <Rail>
      <CommentThreadCard expanded>
        <CommentThreadEntries>
          <CommentEntry
            author="Olivia Owner"
            time="2h"
            body="Is this the number on the homepage?"
            showName
            actions={
              <CommentEntryActions pinned>
                <CommentReactionPicker
                  emoji={['👍', '👀', '🎉', '🙏', '😄', '🚀']}
                  mine={['👍']}
                  open
                  onToggle={() => {}}
                />
              </CommentEntryActions>
            }
          />
        </CommentThreadEntries>
      </CommentThreadCard>
    </Rail>
  ),
};
