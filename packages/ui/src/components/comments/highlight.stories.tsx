import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

import { CommentHighlight, CommentHighlightKeyframes } from './highlight';

const meta = {
  title: 'Comments/CommentHighlight',
  component: CommentHighlight,
  parameters: { layout: 'padded' },
} satisfies Meta<typeof CommentHighlight>;

export default meta;
type Story = StoryObj<typeof meta>;

const PASSAGE = 'The acceptance rate metric shows how often a team keeps what the agent produced.';

/** A paragraph with a mark over one phrase, positioned as the layer does it. */
function Passage({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ position: 'relative', maxWidth: 520, fontSize: 14, lineHeight: '24px' }}>
      <p style={{ margin: 0 }}>{PASSAGE}</p>
      {children}
    </div>
  );
}

const RECT = { top: 0, left: 32, width: 162, height: 20 };

export const Default: Story = {
  render: () => (
    <Passage>
      <CommentHighlight rect={RECT} aria-label="Open comment thread" />
    </Passage>
  ),
};

export const Tones: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
      <Passage>
        <CommentHighlight rect={RECT} tone="selection" aria-label="Open comment thread" />
      </Passage>
      <Passage>
        <CommentHighlight rect={RECT} tone="review" aria-label="Open comment thread" />
      </Passage>
    </div>
  ),
};

export const States: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
      <Passage>
        <CommentHighlight rect={RECT} state="open" aria-label="Open comment thread" />
      </Passage>
      <Passage>
        <CommentHighlight rect={RECT} state="composing" interactive={false} />
      </Passage>
      <Passage>
        <CommentHighlight rect={RECT} state="resolved" aria-label="Open comment thread" />
      </Passage>
    </div>
  ),
};

export const Pulsing: Story = {
  render: () => (
    <Passage>
      <CommentHighlightKeyframes />
      <CommentHighlight rect={RECT} pulse aria-label="Open comment thread" />
    </Passage>
  ),
};

/** Multi-line passages carry one mark per visual line. */
export const WrappedPassage: Story = {
  render: () => (
    <div style={{ position: 'relative', maxWidth: 240, fontSize: 14, lineHeight: '24px' }}>
      <p style={{ margin: 0 }}>{PASSAGE}</p>
      <CommentHighlight
        rect={{ top: 0, left: 32, width: 208, height: 20 }}
        aria-label="Open comment thread"
      />
      <CommentHighlight
        rect={{ top: 24, left: 0, width: 240, height: 20 }}
        aria-label="Open comment thread"
      />
      <CommentHighlight
        rect={{ top: 48, left: 0, width: 96, height: 20 }}
        aria-label="Open comment thread"
      />
    </div>
  ),
};
