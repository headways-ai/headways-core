import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { CommentHighlight } from './highlight';
import {
  COMMENT_POPOVER,
  CommentGutterMarker,
  CommentPopover,
  CommentRail,
  CommentRailCard,
  commentPopoverPlacement,
  layoutCommentRail,
} from './rail';
import { selectionPillBox } from './selection-actions';
import {
  CommentEntry,
  CommentEntryGroup,
  CommentThreadCard,
  CommentThreadEntries,
} from './thread-card';

const meta = {
  title: 'Comments/CommentRail',
  component: CommentRail,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof CommentRail>;

export default meta;
type Story = StoryObj<typeof meta>;

// Three anchors close enough together that the cards cannot all sit on their
// anchor at once, which is the arrangement worth showing.
const THREADS = [
  { id: 'a', top: 96, author: 'Olivia Owner', body: 'Is this the number on the homepage?' },
  { id: 'b', top: 144, author: 'Avery Admin', body: 'Two anchors on neighbouring lines.' },
  { id: 'c', top: 192, author: 'Morgan Member', body: 'And one further down the page.' },
];

const LINES = [
  'The acceptance rate metric shows how often a team keeps what the agent produced.',
  'Every skill version can be rolled back in one click, and the rollback is recorded.',
  'Publishing follows one rule: review before publish. Drafts stay private to their author.',
  'Partners deliver the first thirty days of a deployment, inside the customer runtime.',
  'A skill carries its own context files, so the agent reads the same brief every run.',
  'Acceptance is recorded per run, so a version that stops being kept shows up early.',
];

/**
 * A reading column with its rail, the arrangement every commenting surface
 * uses: text on the left, threads pinned beside the passage they are about.
 */
export const WithThreads: Story = {
  render: () => <Rail />,
};

/**
 * An open thread takes its anchor exactly and the rest of the stack gives way
 * around it: the card above moves up, the card below moves down.
 */
export const OpenThread: Story = {
  render: () => <Rail openId="b" />,
};

function Rail({ openId }: { openId?: string }) {
  const positioned = layoutCommentRail(
    THREADS.map((t) => ({ key: t.id, desiredTop: t.top, height: 96 })),
    { activeKey: openId },
  );
  return (
    <div style={{ padding: 24, minHeight: 460 }}>
      <div
        style={{
          position: 'relative',
          maxWidth: 800,
          margin: '0 auto',
          padding: '0 24px',
          fontSize: 14,
          lineHeight: '24px',
        }}
      >
        <div>
          {LINES.map((line) => (
            <p key={line} style={{ margin: '0 0 24px' }}>
              {line}
            </p>
          ))}
        </div>
        {THREADS.map((t) => (
          <CommentHighlight
            key={t.id}
            rect={{ top: t.top, left: 24, width: 196, height: 20 }}
            state={t.id === openId ? 'open' : 'default'}
            interactive={false}
          />
        ))}
        <CommentRail>
          {positioned.map((item) => {
            const thread = THREADS.find((t) => t.id === item.key)!;
            return (
              <CommentRailCard key={item.key} id={item.key} top={item.top} width={240}>
                <CommentThreadCard
                  expanded={item.key === openId}
                  onOpen={item.key === openId ? undefined : () => {}}
                >
                  <CommentThreadEntries>
                    <CommentEntryGroup>
                      <CommentEntry author={thread.author} body={thread.body} showName />
                    </CommentEntryGroup>
                  </CommentThreadEntries>
                </CommentThreadCard>
              </CommentRailCard>
            );
          })}
        </CommentRail>
      </div>
    </div>
  );
}

/**
 * A page laid out around its own full width has no margin for a column of
 * cards, so each thread is a mark in the gutter and only the open one floats,
 * beside the passage it is about.
 */
export const OneThreadAtATime: Story = {
  render: function Render() {
    const [openId, setOpenId] = React.useState<string | null>('b');
    const containerWidth = 760;
    const open = THREADS.find((t) => t.id === openId);
    const anchor = { top: open?.top ?? 0, left: 24, width: 420, height: 20 };
    return (
      <div style={{ padding: 24, minHeight: 460 }}>
        <div
          style={{
            position: 'relative',
            width: containerWidth,
            margin: '0 auto',
            fontSize: 14,
            lineHeight: '24px',
          }}
        >
          <div>
            {LINES.map((line) => (
              <p key={line} style={{ margin: '0 0 24px' }}>
                {line}
              </p>
            ))}
          </div>
          {THREADS.map((t) => (
            <CommentHighlight
              key={t.id}
              rect={{ top: t.top, left: 24, width: 420, height: 20 }}
              state={t.id === openId ? 'open' : 'default'}
              interactive={false}
            />
          ))}
          <CommentRail className="absolute inset-0">
            {THREADS.map((t) => (
              <CommentGutterMarker
                key={t.id}
                top={t.top}
                left={containerWidth - COMMENT_POPOVER.markerSize}
                active={t.id === openId}
                aria-label={`Open ${t.author}'s thread`}
                onClick={() => setOpenId(t.id)}
              >
                <span aria-hidden>💬</span>
              </CommentGutterMarker>
            ))}
            {open ? (
              <CommentPopover
                placement={commentPopoverPlacement({
                  pill: selectionPillBox(
                    anchor.left + anchor.width,
                    anchor.top + anchor.height,
                    COMMENT_POPOVER.actions,
                  ),
                  containerWidth,
                })}
              >
                <CommentThreadCard expanded className="shadow-lg">
                  <CommentThreadEntries>
                    <CommentEntryGroup>
                      <CommentEntry author={open.author} body={open.body} showName />
                    </CommentEntryGroup>
                  </CommentThreadEntries>
                </CommentThreadCard>
              </CommentPopover>
            ) : null}
          </CommentRail>
        </div>
      </div>
    );
  },
};
