import { CommentThreadCardDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'comment-thread-card',
  name: 'Comment Thread Card',
  lead: 'One comment thread as it appears in the rail: who wrote what, every entry beside its author\u2019s avatar, with a state badge when the thread is resolved. Collapsed it shows the opening comment and a count of the rest, the whole card is the control that opens the thread, and it leans a few pixels toward that passage on hover; expanded it is raised and holds every entry plus a reply box.',
  importStatement: `import {
  CommentThreadCard,
  CommentThreadEntries,
  CommentEntryGroup,
  CommentEntry,
  CommentBody,
  CommentMoreReplies,
  CommentEntryActions,
  CommentBadge,
  CommentBadgeRow,
  CommentResolvedBadge,
} from '@repo/ui/comments/thread-card';`,
  examples: [
    {
      id: 'default',
      title: 'Collapsed',
      whenToUse:
        'The resting state in the rail. Every entry sits beside its author\u2019s avatar and carries their name, so a thread with three voices in it reads as three voices at a glance rather than on hover.',
      code: `<CommentThreadCard onOpen={() => openThread(id)}>
  <CommentThreadEntries>
    {entries.map((entry) => (
      <CommentEntry
        key={entry.id}
        author={entry.author}
        image={entry.authorImage}
        time={relativeTime(entry.createdAt)}
        body={entry.body}
        showName
      />
    ))}
  </CommentThreadEntries>
</CommentThreadCard>`,
      render: <CommentThreadCardDemo variant="collapsed" />,
    },
    {
      id: 'resolved',
      title: 'Resolved',
      whenToUse:
        'A thread someone has closed. Muted, badged, and still readable: resolve stays reversible, so the card offers Reopen once it is open.',
      code: `<CommentThreadCard resolved onOpen={onOpen}>
  <CommentThreadEntries>
    <CommentBadgeRow>
      <CommentResolvedBadge />
    </CommentBadgeRow>
    {/* entries */}
  </CommentThreadEntries>
</CommentThreadCard>`,
      render: <CommentThreadCardDemo variant="resolved" />,
    },
    {
      id: 'badges',
      title: 'Other states',
      whenToUse:
        'CommentBadge carries any one-word state. Reviews use it for a thread whose anchor has been edited away, which they keep on screen; reading surfaces drop those threads instead.',
      code: `<CommentBadgeRow>
  <CommentBadge className="text-foreground" title="Anchor no longer matches">
    Orphaned
  </CommentBadge>
</CommentBadgeRow>`,
      render: <CommentThreadCardDemo variant="orphaned" />,
    },
    {
      id: 'body-tokens',
      title: 'Links and mentions',
      whenToUse:
        'Bodies are plain text. CommentBody finds http and https links and @mentions in them; no other scheme is ever linked.',
      code: `<CommentBody body="@Olivia Owner see https://headways.ai/docs/acceptance-rate." />`,
      render: <CommentThreadCardDemo variant="tokens" />,
    },
  ],
  props: [
    {
      component: 'CommentThreadCard',
      props: [
        {
          prop: 'expanded',
          type: 'boolean',
          default: 'false',
          description:
            'Open thread: a higher-contrast border and a deeper shadow, plus a lighter ground in dark mode, where there is room above the card colour to go. It draws no focus ring of its own, since the reply box inside it already shows one. It also stops being a single control, and stops leaning on hover.',
        },
        {
          prop: 'resolved',
          type: 'boolean',
          default: 'false',
          description: 'Mutes the card.',
        },
        {
          prop: 'onOpen',
          type: '() => void',
          description: 'Makes the collapsed card the open control. Omit on read-only surfaces.',
        },
        {
          prop: 'openLabel',
          type: 'string',
          default: "'Open comment thread'",
          description: 'Accessible name for that control.',
        },
      ],
    },
    {
      component: 'CommentThreadEntries',
      props: [
        {
          prop: 'scroll',
          type: 'boolean',
          default: 'false',
          description:
            'Caps the height and scrolls. Set it only when expanded: a collapsed card must not be a scroll region, or Space cannot page the document.',
        },
      ],
    },
    {
      component: 'CommentEntry',
      props: [
        {
          prop: 'author',
          type: 'string',
          description: 'Display name, also the initials fallback.',
        },
        { prop: 'image', type: 'string | null', description: 'Avatar image.' },
        { prop: 'initials', type: 'string', description: 'Override the derived initials.' },
        {
          prop: 'time',
          type: 'ReactNode',
          description: 'Shown with the name on the run head, and on the avatar on hover.',
        },
        { prop: 'body', type: 'string', description: 'Plain text; tokens are found in it.' },
        {
          prop: 'mentions',
          type: 'readonly string[]',
          description:
            'Display names that may appear in the body, so a multi-word one is matched whole. Without it “@Olivia Owner” renders as a mention of “@Olivia” followed by stray text.',
        },
        {
          prop: 'showName',
          type: 'boolean',
          default: 'false',
          description: 'Write the name above the text. Set it on the first entry of each run.',
        },
        {
          prop: 'actions',
          type: 'ReactNode',
          description:
            'This comment’s own actions, revealed at its top right on hover. Pass a CommentEntryActions row. Resolve belongs on the thread’s first comment only; a reply cannot be resolved on its own.',
        },
      ],
    },
    {
      component: 'CommentEntryActions',
      props: [
        {
          prop: 'pinned',
          type: 'boolean',
          default: 'false',
          description:
            'Keeps the row visible while its menu is open, which would otherwise vanish the moment the pointer left the comment to reach the menu.',
        },
      ],
    },
    {
      component: 'CommentBody',
      props: [
        { prop: 'body', type: 'string', description: 'Plain text; tokens are found in it.' },
        {
          prop: 'mentions',
          type: 'readonly string[]',
          description:
            'Display names that may appear as mentions. Without it the pattern stops at the first space, so a two-word name only half-marks.',
        },
      ],
    },
    {
      component: 'CommentMoreReplies',
      props: [
        {
          prop: 'count',
          type: 'number',
          description: 'Replies hidden under a collapsed card. Renders nothing below 1.',
        },
      ],
    },
    {
      component: 'CommentBadge',
      props: [{ prop: 'icon', type: 'ReactNode', description: 'Leading icon, size-3.' }],
    },
    {
      component: 'CommentBadgeRow',
      props: [
        {
          prop: 'children',
          type: 'ReactNode',
          description: 'Badges for one thread, laid out in a row above its text.',
        },
      ],
    },
    {
      component: 'CommentResolvedBadge',
      props: [
        {
          prop: '—',
          type: "ComponentProps<'span'>",
          description:
            'A CommentBadge that reads “Resolved”, for a thread someone has closed and anyone can reopen. Takes no props of its own.',
        },
      ],
    },
    {
      component: 'CommentEntryGroup',
      props: [
        {
          prop: 'children',
          type: 'ReactNode',
          description: 'A run of entries by one author, spaced tighter than the gap between runs.',
        },
      ],
    },
  ],
  accessibility: [
    'A comment\u2019s actions float at its top right and appear on hover or when something inside it takes focus, so they cost the rail no height. Every one is an icon button named in text.',
    'Offer them only on an open card: a collapsed card is a single control, and a button inside it would be nested interactive content that a screen reader cannot reach.',
    'A collapsed card is a single control: it takes focus, announces its open label, and responds to Enter and Space.',
    'Entry avatars are not tab stops, since nothing inside a collapsed card is reachable anyway. Every entry names its author in text, so the thread is readable without hovering anything.',
    'Because of that, links and mentions inside a collapsed card are not separately reachable; they become reachable once the thread is open.',
    'A click on a link inside a collapsed card opens the link and does not also open the thread.',
    'Entries carry no heading levels, so a thread does not disturb the document outline of the page it sits beside.',
  ],
};
