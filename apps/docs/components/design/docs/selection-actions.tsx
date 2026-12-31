import type { ReactNode } from 'react';
import { SelectionAction, SelectionActions } from '@repo/ui/comments/selection-actions';
import { IconMessageSquare, IconPencil } from '../demos';
import type { ComponentDoc } from '../types';

/**
 * The pill is viewport-fixed in use. Previews wrap it in a positioned box and
 * place it over a marked phrase, which is what a reader sees.
 */
function Passage({ children }: { children: ReactNode }) {
  return (
    <div className="relative text-sm leading-6" style={{ maxWidth: 420, minHeight: 96 }}>
      <p className="m-0">
        The <span className="bg-brand/30">acceptance rate metric</span> shows how often a team keeps
        what the agent produced.
      </p>
      {children}
    </div>
  );
}

export const doc: ComponentDoc = {
  slug: 'selection-actions',
  name: 'Selection Actions',
  lead: 'The pill that appears beside selected text, holding what can be done with the selection: comment on it, edit its source. A compact chip inside a 44px hit area, with a hairline divider between actions.',
  importStatement: `import {
  SelectionActions,
  SelectionAction,
  selectionActionsWidth,
} from '@repo/ui/comments/selection-actions';`,
  examples: [
    {
      id: 'default',
      title: 'Comment and edit',
      whenToUse:
        'A page someone can both comment on and edit. Comment sits left of the pencil, in the order the actions are passed.',
      code: `import { MessageSquare, Pencil } from 'lucide-react';

<SelectionActions position={{ x: anchor.x, y: anchor.y }}>
  <SelectionAction label="Comment" onClick={() => comment(anchor.text)}>
    <MessageSquare className="size-3.5" />
  </SelectionAction>
  <SelectionAction label="Edit source" onClick={() => edit(anchor.text)}>
    <Pencil className="size-3.5" />
  </SelectionAction>
</SelectionActions>`,
      render: (
        <Passage>
          <SelectionActions position={{ x: 186, y: 34 }} className="absolute">
            <SelectionAction label="Comment">
              <IconMessageSquare className="size-3.5" />
            </SelectionAction>
            <SelectionAction label="Edit source">
              <IconPencil className="size-3.5" />
            </SelectionAction>
          </SelectionActions>
        </Passage>
      ),
      previewClassName: 'block',
    },
    {
      id: 'single',
      title: 'One action',
      whenToUse:
        'A reader who can comment but not edit sees only the comment action, widened to the full touch target. Each action renders only when its handler is supplied, so the pill follows the grants someone actually has.',
      code: `<SelectionActions position={{ x: anchor.x, y: anchor.y }}>
  <SelectionAction label="Comment" onClick={() => comment(anchor.text)}>
    <MessageSquare className="size-3.5" />
  </SelectionAction>
</SelectionActions>`,
      render: (
        <Passage>
          <SelectionActions position={{ x: 186, y: 34 }} className="absolute">
            <SelectionAction label="Comment">
              <IconMessageSquare className="size-3.5" />
            </SelectionAction>
          </SelectionActions>
        </Passage>
      ),
      previewClassName: 'block',
    },
  ],
  sizes: {
    columns: ['Actions', 'Width', 'Slot'],
    rows: [
      ['1', '44px', '44px, the touch minimum'],
      ['2', '68px', '32px each plus the divider'],
    ],
    note: 'selectionActionsWidth(count) returns these, for clamping the anchor at the viewport edge.',
  },
  props: [
    {
      component: 'SelectionActions',
      props: [
        {
          prop: 'position',
          type: '{ x: number; y: number }',
          description:
            "Viewport coordinates: the selection's right edge and vertical midpoint. The pill centres itself on that midpoint.",
        },
        {
          prop: 'label',
          type: 'string',
          default: "'Selection actions'",
          description: 'Accessible name for the group.',
        },
      ],
    },
    {
      component: 'SelectionAction',
      props: [
        {
          prop: 'label',
          type: 'string',
          description: 'Accessible name and tooltip; the action is icon-only.',
        },
        { prop: 'onClick', type: '(e) => void', description: 'Runs the action.' },
      ],
    },
  ],
  accessibility: [
    'The pill is a group with a name; each action is a button named by its label, which is also its tooltip.',
    'Actions prevent default on mousedown so the selection survives the press, and run on click, so keyboard activation behaves the same way.',
    'The visual chip is 28px but the hit area is 44px tall, the touch minimum.',
    'Focus rings are drawn inside the action, against the primary fill, so they stay visible on the pill.',
  ],
};
