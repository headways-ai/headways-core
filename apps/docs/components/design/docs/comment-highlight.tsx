import type { ReactNode } from 'react';
import { CommentHighlight, CommentHighlightKeyframes } from '@repo/ui/comments/highlight';
import type { ComponentDoc } from '../types';

const PASSAGE = 'The acceptance rate metric shows how often a team keeps what the agent produced.';

/** A line of text with a mark over one phrase, the way a surface renders it. */
function Passage({ children, width = 420 }: { children: ReactNode; width?: number }) {
  return (
    <div className="relative text-sm leading-6" style={{ maxWidth: width }}>
      <p className="m-0">{PASSAGE}</p>
      {children}
    </div>
  );
}

const RECT = { top: 0, left: 27, width: 152, height: 20 };

export const doc: ComponentDoc = {
  slug: 'comment-highlight',
  name: 'Comment Highlight',
  lead: 'The mark over a commented passage, and the control that opens its thread. One highlight renders per visual line of the anchor, positioned in the reading column it sits in.',
  importStatement: `import {
  CommentHighlight,
  CommentHighlightKeyframes,
  commentHighlightClass,
} from '@repo/ui/comments/highlight';`,
  examples: [
    {
      id: 'tones',
      title: 'Tones',
      whenToUse:
        'Reading surfaces use selection, so a commented passage reads as the same kind of mark as a selected one. Diffs use review, because added and removed lines already spend green and red.',
      code: `<CommentHighlight rect={rect} tone="selection" aria-label="Open comment thread" />
<CommentHighlight rect={rect} tone="review" aria-label="Open comment thread" />`,
      render: (
        <div className="flex flex-col gap-8">
          <Passage>
            <CommentHighlight rect={RECT} tone="selection" aria-label="Open comment thread" />
          </Passage>
          <Passage>
            <CommentHighlight rect={RECT} tone="review" aria-label="Open comment thread" />
          </Passage>
        </div>
      ),
    },
    {
      id: 'states',
      title: 'States',
      whenToUse:
        'Open rings the mark of the thread showing in the rail. Composing is the passage a comment is being written about. Resolved mutes a closed thread that is still on screen.',
      code: `<CommentHighlight rect={rect} state="open" aria-label="Open comment thread" />
<CommentHighlight rect={rect} state="composing" interactive={false} />
<CommentHighlight rect={rect} state="resolved" aria-label="Open comment thread" />`,
      render: (
        <div className="flex flex-col gap-8">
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
    },
    {
      id: 'wrapped',
      title: 'A passage that wraps',
      whenToUse:
        'An anchor spans one rect per visual line. Render a highlight for each, all carrying the same thread id.',
      code: `{annotation.rects.map((rect, i) => (
  <CommentHighlight key={i} rect={rect} data-annotation-id={annotation.id} />
))}`,
      render: (
        <div className="relative text-sm leading-6" style={{ maxWidth: 240 }}>
          <p className="m-0">{PASSAGE}</p>
          <CommentHighlight
            rect={{ top: 0, left: 27, width: 185, height: 20 }}
            aria-label="Open comment thread"
          />
          <CommentHighlight
            rect={{ top: 24, left: 0, width: 240, height: 20 }}
            aria-label="Open comment thread"
          />
          <CommentHighlight
            rect={{ top: 48, left: 0, width: 88, height: 20 }}
            aria-label="Open comment thread"
          />
        </div>
      ),
    },
    {
      id: 'pulse',
      title: 'Deep-link pulse',
      whenToUse:
        'A notification link that opens one thread pulses its mark so the reader finds the passage. Mount the keyframes once per surface.',
      code: `<CommentHighlightKeyframes />
<CommentHighlight rect={rect} pulse aria-label="Open comment thread" />`,
      render: (
        <Passage>
          <CommentHighlightKeyframes />
          <CommentHighlight rect={RECT} pulse aria-label="Open comment thread" />
        </Passage>
      ),
    },
  ],
  props: [
    {
      component: 'CommentHighlight',
      props: [
        {
          prop: 'rect',
          type: '{ top; left; width; height }',
          description: 'Position in the reading column, one visual line of the anchor.',
        },
        {
          prop: 'tone',
          type: "'selection' | 'review'",
          default: "'selection'",
          description: 'Which colour the passage is marked in.',
        },
        {
          prop: 'state',
          type: "'default' | 'open' | 'composing' | 'resolved'",
          default: "'default'",
          description: 'Ring, stronger tint, or muted.',
        },
        {
          prop: 'pulse',
          type: 'boolean',
          default: 'false',
          description: 'Draw attention after a deep link lands on this thread.',
        },
        {
          prop: 'interactive',
          type: 'boolean',
          default: 'true',
          description: 'False renders a mark instead of a control, for read-only surfaces.',
        },
      ],
    },
    {
      component: 'commentHighlightClass',
      props: [
        {
          prop: '(options)',
          type: '{ tone?; state?; pulse? } => string',
          description:
            'The classes alone, for a surface that paints its own marks (a sandboxed frame) and cannot mount the component.',
        },
      ],
    },
  ],
  accessibility: [
    'Interactive highlights are buttons with an accessible name (pass aria-label "Open comment thread"), reachable by keyboard and carrying a visible focus ring.',
    'Read-only highlights are aria-hidden: they mark text that is already in the page, so a screen reader would otherwise read the passage twice.',
    'The pulse animation is dropped, and the mark keeps its tone under prefers-reduced-motion.',
    'Tints are translucent rather than blended, so text over them keeps its contrast in both themes.',
  ],
};
