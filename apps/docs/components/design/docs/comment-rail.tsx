import { CommentRailDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'comment-rail',
  name: 'Comment Rail',
  lead: 'The column of threads beside the text. Each card is pinned to the passage it is about and pushed down only as far as it must go to clear the card above it. The rail is a drawer pinned to the container\u2019s right edge, in one of two modes: it either takes its width from the page, which then re-centres what is left, or it floats over the page and takes nothing. Where even a narrow rail would leave the text unreadable it does not open at all.',
  importStatement: `import {
  CommentRail,
  CommentRailCard,
  COMMENT_RAIL,
  COMMENT_RAIL_LEFT_CSS,
  commentLayout,
  useCommentLayout,
  layoutCommentRail,
  sanitizeCommentRect,
  toCommentRect,
} from '@repo/ui/comments/rail';`,
  examples: [
    {
      id: 'default',
      title: 'Threads beside the text',
      whenToUse:
        'The arrangement every commenting surface uses. Two anchors on neighbouring lines produce two cards that cannot both sit at their anchor, so the second one slides down.',
      code: `const positioned = layoutCommentRail(
  threads.map((t) => ({ key: t.id, desiredTop: t.rects[0].top, height: heights[t.id] ?? 88 })),
);

<CommentRail>
  {positioned.map((item) => (
    <CommentRailCard
      key={item.key}
      id={item.key}
      top={item.top}
      left={layout.railLeft}
      width={layout.railWidth}
      onHeight={reportHeight}
    >
      {/* CommentThreadCard */}
    </CommentRailCard>
  ))}
</CommentRail>`,
      render: <CommentRailDemo />,
      previewClassName: 'block',
    },
    {
      id: 'open',
      title: 'An open thread keeps its anchor',
      whenToUse:
        'Pass the open thread’s key as activeKey while someone is reading or answering it. That is when the tie to the passage matters most, so that one card gets its anchor and its neighbours move out of the way.',
      code: `const positioned = layoutCommentRail(items, { activeKey: openId });`,
      render: <CommentRailDemo openId="b" />,
      previewClassName: 'block',
    },
  ],
  sizes: {
    columns: ['Token', 'Value', 'What it sets'],
    rows: [
      ['zoneWidth', '800px', 'Reading column the geometry assumes'],
      ['minWidth / maxWidth', '180px / 360px', 'Card width bounds'],
      ['contentGap', '24px', 'Text to rail, and the page\u2019s padding when squeezed'],
      ['gap', '8px', 'Between stacked cards'],
      [
        'contentMin',
        '380px',
        'Narrowest the text may be squeezed to before the drawer overlays instead',
      ],
    ],
    note: 'Read these from COMMENT_RAIL rather than repeating them: a surface that hosts comments sizes its reading column from the same numbers.',
  },
  props: [
    {
      component: 'CommentRailCard',
      props: [
        { prop: 'id', type: 'string', description: 'Identity reported with the measured height.' },
        { prop: 'top', type: 'number', description: 'Position from layoutCommentRail.' },
        {
          prop: 'left',
          type: 'number | string',
          default: 'COMMENT_RAIL_LEFT_CSS',
          description:
            "Where the rail starts, in the coordinates of whatever it is rendered inside. Pass the layout's railLeft, which pins the drawer to the container's right edge.",
        },
        { prop: 'width', type: 'number', description: "From the layout's railWidth." },
        {
          prop: 'clip',
          type: 'boolean',
          default: 'true',
          description:
            'Hides overflow during the height transition. Turn it off while a mention picker overflows the card.',
        },
        {
          prop: 'onHeight',
          type: '(id, height) => void',
          description: 'Reports the real height so the next layout pass uses it.',
        },
      ],
    },
    {
      component: 'CommentRail',
      props: [
        {
          prop: 'hidden',
          type: 'boolean',
          description:
            "Set it from the layout's railFits. The column ignores pointer events so selecting text under it still works; each card takes them back.",
        },
      ],
    },
    {
      component: 'COMMENT_RAIL',
      props: [
        { prop: 'zoneWidth', type: '800', description: 'Widest a reading column gets.' },
        {
          prop: 'contentMin',
          type: '380',
          description: 'Narrowest the text may be squeezed to before the drawer overlays instead.',
        },
        { prop: 'minWidth / maxWidth', type: '180 / 360', description: 'Card width bounds.' },
        {
          prop: 'contentGap',
          type: '24',
          description: 'Text to rail, and the page\u2019s padding.',
        },
        { prop: 'gap', type: '8', description: 'Between stacked cards.' },
        {
          prop: 'estimatedHeight',
          type: '{ collapsed; expanded; composer }',
          description: 'First-paint fallbacks, used until each card reports its real height.',
        },
      ],
    },
    {
      component: 'COMMENT_RAIL_LEFT_CSS',
      props: [
        {
          prop: '(value)',
          type: "'100%'",
          description:
            "Fallback left for a card, the column's right edge. Surfaces that lay out a drawer pass the layout's railLeft instead.",
        },
      ],
    },
    {
      component: 'toCommentRect',
      props: [
        {
          prop: '(rect, zoneRect)',
          type: 'CommentRect',
          description:
            'A viewport rect from getClientRects in the reading column\u2019s coordinates, which is what highlights and rail items are positioned in.',
        },
      ],
    },
    {
      component: 'layoutCommentRail',
      props: [
        {
          prop: '(items, { gap?, activeKey? })',
          type: '{ key; desiredTop; height }[] => (item & { top })[]',
          description:
            'At rest, one pass in anchor order, pushing down whatever would overlap. With activeKey, the open card is placed on its anchor exactly and the rest give way around it: cards above move up, cards below move down. The whole stack slides back down if the upward run would leave the page.',
        },
      ],
    },
    {
      component: 'commentPopoverPlacement',
      props: [
        {
          prop: '({ anchor, bottom, containerWidth, width?, gap?, actions? })',
          type: "{ top; left; side: 'below' }",
          description:
            'Places one floating thread card under the selection pill, which is the one way a card opens: below the passage so it never covers the words, and on the pill’s left edge so the two stack into a column, swapping to the pill’s right edge where the card would run past the container from there. actions is how many actions that pill carries, which is what sizes it (default COMMENT_POPOVER.actions, 2). bottom is the pill’s lower edge, not the passage’s.',
        },
      ],
    },
    {
      component: 'CommentGutterMarker',
      props: [
        {
          prop: 'top',
          type: 'number',
          description: 'The foot of its passage. Omitted inside a group, which places its own.',
        },
        { prop: 'left', type: 'number', description: 'The container’s right edge.' },
        { prop: 'z', type: 'number', description: 'Paint order in a stack; higher sits on top.' },
        { prop: 'active', type: 'boolean', default: 'false', description: 'Its thread is open.' },
      ],
    },
    {
      component: 'CommentGutterMarkerGroup',
      props: [
        { prop: 'top', type: 'number', description: 'The line the stack belongs to.' },
        {
          prop: 'right',
          type: 'number',
          description: 'The margin’s right edge; the stack grows leftward from it.',
        },
      ],
    },
    {
      component: 'CommentPopover',
      props: [
        {
          prop: 'placement',
          type: 'CommentPopoverPlacement',
          description: 'From commentPopoverPlacement.',
        },
        { prop: 'width', type: 'number', default: 'COMMENT_POPOVER.width (320)' },
      ],
    },
    {
      component: 'commentLayout',
      props: [
        {
          prop: '({ containerWidth, open, mode?, contentMax? })',
          type: '{ contentWidth; contentOffset; railWidth; railLeft; railFits; mode }',
          description:
            'Splits a container between the page and the drawer. In push mode the column keeps its own width and re-centres in what the drawer leaves, so opening comments never reflows the text; it narrows only once the two outgrow the container, and then keeps contentGap clear on each side. Narrower still it overlays instead, and the returned mode says which happened. railFits is false only where no drawer fits at all; surfaces gate their comment controls on it.',
        },
        {
          prop: 'mode',
          type: "'push' | 'overlay'",
          default: "'push'",
          description:
            'push gives the drawer its own width. overlay floats it over the page instead, for pages authored wider than a reading column, where taking width would reflow their tables and diagrams.',
        },
        {
          prop: 'contentMax',
          type: 'number',
          default: 'COMMENT_RAIL.zoneWidth',
          description:
            'Widest the page\u2019s inner container gets. Knowledge base HTML uses 1100.',
        },
      ],
    },
    {
      component: 'useCommentLayout',
      props: [
        {
          prop: '(container, open, { mode?, contentMax? }?)',
          type: 'CommentLayout',
          description:
            'The same split, tracked against a live element. Pass the area the reading column lives in, not the viewport: the sidebars take their share first.',
        },
      ],
    },
    {
      component: 'sanitizeCommentRect',
      props: [
        {
          prop: '(rect, contentRight, maxHeight?)',
          type: 'CommentRect | null',
          description:
            'Fits a stored rect to the content width and caps its height, so a capture from a wider layout cannot bleed into the rail. The cap defaults to one line of a diff; authored pages carry display headings and pass a larger one. Null for a degenerate rect.',
        },
      ],
    },
  ],
  accessibility: [
    'The rail is not a landmark or a list: threads are pinned beside the text they annotate, and each card carries its own control semantics.',
    'On a window too narrow for the text and the drawer side by side, the drawer overlays the page rather than disappearing, so threads stay readable and answerable on a phone. Only where no drawer fits at all is it not rendered, and the comment controls go with it.',
    'The column ignores pointer events so selecting text under it still works; each card takes them back.',
    'Cards animate their height and position; the first measured height is applied without a transition, so nothing grows from zero on load.',
    'Below the breakpoint the rail is absent rather than hidden, so nothing is announced that cannot be reached.',
    'An overlaid drawer sits above the page it floats over, so its cards carry the elevation that says so rather than relying on position alone.',
  ],
};
