import { CommentComposerDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'comment-composer',
  name: 'Comment Composer',
  lead: 'The box someone writes a comment in: one line that grows with the text, with its actions inside it on the right. Used for a new thread and for a reply, with labels that say which. Send stays disabled until there is something to send.',
  importStatement: `import { CommentComposer } from '@repo/ui/comments/composer';`,
  examples: [
    {
      id: 'default',
      title: 'New comment',
      whenToUse:
        'Opened from the selection pill, on the passage the comment is about. A new comment is the box on its own: there is no thread to card up yet.',
      code: `<CommentComposer
  value={body}
  onValueChange={setBody}
  onSubmit={post}
  onCancel={close}
  onMention={startMention}
/>`,
      render: <CommentComposerDemo variant="new" />,
    },
    {
      id: 'reply',
      title: 'Reply',
      whenToUse:
        'At the foot of an open thread, full width. It carries no avatar: whoever is typing knows who they are. The thread-level action (Resolve, Reopen) belongs in the card’s badge row.',
      code: `<CommentComposer
  value={body}
  onValueChange={setBody}
  onSubmit={reply}
  onCancel={close}
  onMention={startMention}
  submitLabel="Reply"
  placeholder="Reply…"
/>`,
      render: <CommentComposerDemo variant="reply" />,
    },
  ],
  props: [
    {
      component: 'CommentComposer',
      props: [
        { prop: 'value', type: 'string', description: 'Draft text, owned by the caller.' },
        { prop: 'onValueChange', type: '(value: string) => void' },
        {
          prop: 'onSubmit',
          type: '() => void',
          description: 'Called by the send button and by Cmd or Ctrl with Enter.',
        },
        {
          prop: 'onCancel',
          type: '() => void',
          description:
            'Called by Escape. There is no Cancel button: the surface that opened the box closes it on Escape or a click outside.',
        },
        {
          prop: 'onMention',
          type: '() => void',
          description:
            'Start a mention. Omit and the @ button is not rendered. The surface writes the @ and opens its picker.',
        },
        {
          prop: 'submitLabel',
          type: 'string',
          default: "'Comment'",
          description: 'Names the send button, which carries an icon rather than words.',
        },
        {
          prop: 'placeholder',
          type: 'string',
          default: "'Add a comment…'",
        },
        {
          prop: 'label',
          type: 'string',
          default: 'the submit label',
          description:
            'Accessible name for the box. The placeholder is gone after one keystroke, so it cannot be the name.',
        },
        {
          prop: 'autoFocus',
          type: 'boolean',
          default: 'true',
          description: 'The composer opens in response to an action, so it takes focus.',
        },
        {
          prop: 'textareaRef',
          type: 'RefObject<HTMLTextAreaElement | null>',
          description: 'Needed to read the caret for mention insertion.',
        },
        {
          prop: 'onKeyDown',
          type: '(e) => void',
          description:
            'Owner keyboard handling, run first. Call preventDefault to take Escape or Cmd/Ctrl+Enter for yourself; a mention picker claims Escape to close itself.',
        },
        {
          prop: 'textareaProps',
          type: "ComponentProps<'textarea'>",
          description: 'Extra attributes, e.g. mentionComboboxProps for a picker.',
        },
        {
          prop: 'leading',
          type: 'ReactNode',
          description: 'Anything that belongs left of the send button.',
        },
        {
          prop: 'picker',
          type: 'ReactNode',
          description: 'Mention picker, positioned against the box.',
        },
      ],
    },
  ],
  accessibility: [
    'The box starts one line tall and grows with the text up to about ten lines, then scrolls, so a long draft never pushes the rail off the page.',
    'The send button is disabled while the draft is empty or only whitespace, so an empty comment cannot be posted; it is neutral until then and filled once there is something to send.',
    'Escape cancels and Cmd or Ctrl with Enter submits, in the component, so every surface that mounts it behaves the same. An owner can claim either key by calling preventDefault in its own handler.',
    'The send and mention buttons carry icons, so both are named: the send button by submitLabel, the mention button by the component.',
    'The composer takes focus when it opens, since it opens in response to an explicit action.',
    'Pair it with mentionComboboxProps whenever a picker is attached, so the highlighted person is announced.',
  ],
};
