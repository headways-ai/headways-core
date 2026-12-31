import { CommentMentionPickerDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'comment-mention-picker',
  name: 'Comment Mention Picker',
  lead: 'The list of people offered while typing an @ mention in a comment. Positioned against the composer textarea, and overflowing its card, so the card has to stop clipping while it is open.',
  importStatement: `import {
  CommentMentionPicker,
  filterMentions,
  insertMention,
  mentionComboboxProps,
  mentionFragmentAt,
  mentionOptionId,
} from '@repo/ui/comments/mention-picker';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      whenToUse: 'Opens as soon as an @ is typed, before any characters narrow it.',
      code: `<CommentMentionPicker
  users={matches}
  activeIndex={index}
  listboxId={listboxId}
  onPick={insert}
/>`,
      render: <CommentMentionPickerDemo variant="default" />,
    },
    {
      id: 'active-row',
      title: 'Keyboard highlight',
      whenToUse:
        'Arrow keys move the highlight, Enter or Tab picks it. The highlighted row is what aria-activedescendant points at.',
      code: `<CommentMentionPicker users={matches} activeIndex={2} listboxId={id} onPick={insert} />`,
      render: <CommentMentionPickerDemo variant="active" />,
    },
    {
      id: 'filtered',
      title: 'Filtered by name or email',
      whenToUse:
        'Two people can share a first name, so the address is matched too and shown under each name.',
      code: `const matches = filterMentions(members, mentionFragmentAt(body, caret) ?? '');`,
      render: <CommentMentionPickerDemo variant="filtered" />,
    },
  ],
  props: [
    {
      component: 'CommentMentionPicker',
      props: [
        {
          prop: 'users',
          type: 'MentionUser[]',
          description: 'Matches to offer; empty renders nothing.',
        },
        { prop: 'activeIndex', type: 'number', description: 'Keyboard-highlighted row.' },
        {
          prop: 'listboxId',
          type: 'string',
          description: 'Shared with mentionComboboxProps so the textarea can point at a row.',
        },
        { prop: 'onPick', type: '(user: MentionUser) => void' },
        { prop: 'label', type: 'string', default: "'Mention a teammate'" },
        {
          prop: 'optionRefs',
          type: 'RefObject<(HTMLButtonElement | null)[]>',
          description: 'Collects rows so the owner can scroll the active one into view.',
        },
      ],
    },
    {
      component: 'filterMentions',
      props: [
        {
          prop: '(users, fragment, limit?)',
          type: 'MentionUser[]',
          description:
            'Case-insensitive match on name or email. Every match is offered by default: the list scrolls, and hiding matches with no sign of it strands whoever is last.',
        },
      ],
    },
    {
      component: 'mentionFragmentAt',
      props: [
        {
          prop: '(value, cursor)',
          type: 'string | null',
          description: 'What has been typed after the @ under the cursor, or null.',
        },
      ],
    },
    {
      component: 'insertMention',
      props: [
        {
          prop: '(value, cursor, user)',
          type: '{ value, cursor }',
          description:
            'Replaces the fragment with the mention and reports the new caret. The trailing space is part of the contract: it is the delimiter that later tells a short name from a longer one it prefixes.',
        },
      ],
    },
    {
      component: 'mentionComboboxProps',
      props: [
        {
          prop: '({ open, count, listboxId, activeIndex })',
          type: 'AriaAttributes',
          description: 'Spread onto the composer textarea.',
        },
      ],
    },
  ],
  accessibility: [
    'The picker is a listbox of options; the textarea is the combobox that owns it through aria-controls and aria-activedescendant.',
    'Rows are picked on mousedown, not click: the textarea must keep focus, and a click would land after the blur that closes the list.',
    'The owner keeps the highlighted row scrolled into view as the arrow keys move it.',
    'Every match is reachable by keyboard; nothing is hidden behind a cap.',
  ],
};
