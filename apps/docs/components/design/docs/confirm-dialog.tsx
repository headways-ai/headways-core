import { ConfirmDialogDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'confirm-dialog',
  name: 'Confirm Dialog',
  lead: 'Preconfigured yes/no dialog for confirming consequential actions. One prop call instead of composing Dialog slots.',
  importStatement: "import { ConfirmDialog } from '@repo/ui/confirm-dialog';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `const [open, setOpen] = useState(false);

<ConfirmDialog
  open={open}
  onOpenChange={setOpen}
  title="Archive this project?"
  description="The project moves to your archive. You can restore it later."
  confirmLabel="Archive"
  onConfirm={() => archive()}
/>`,
      render: <ConfirmDialogDemo />,
    },
    {
      id: 'destructive',
      title: 'Destructive',
      whenToUse:
        'Use the destructive variant for irreversible actions; the confirm button turns red.',
      code: `<ConfirmDialog
  open={open}
  onOpenChange={setOpen}
  title="Delete this project?"
  description="This permanently removes the project and all of its data."
  confirmLabel="Delete"
  variant="destructive"
  onConfirm={() => destroy()}
/>`,
      render: <ConfirmDialogDemo variant="destructive" />,
    },
  ],
  props: [
    {
      component: 'ConfirmDialog',
      props: [
        { prop: 'open', type: 'boolean', description: 'Controlled open state. Required.' },
        { prop: 'onOpenChange', type: '(open: boolean) => void', description: 'Required.' },
        { prop: 'title', type: 'string', description: 'Required.' },
        { prop: 'description', type: 'string', description: 'Required.' },
        { prop: 'confirmLabel', type: 'string', default: "'Confirm'" },
        { prop: 'cancelLabel', type: 'string', default: "'Cancel'" },
        {
          prop: 'variant',
          type: "'default' | 'destructive'",
          default: "'default'",
          description: 'Styles the confirm button.',
        },
        {
          prop: 'loading',
          type: 'boolean',
          default: 'false',
          description: 'Disables both buttons while the action runs.',
        },
        { prop: 'onConfirm', type: '() => void', description: 'Required.' },
      ],
    },
  ],
  accessibility: [
    'Inherits Dialog focus trapping and Escape handling.',
    'Phrase the title as a question and the confirm label as the verb (Delete, Archive), never just "OK".',
  ],
};
