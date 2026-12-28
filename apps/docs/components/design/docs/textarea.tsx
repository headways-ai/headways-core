import { Textarea } from '@repo/ui/textarea';
import { Label } from '@repo/ui/label';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'textarea',
  name: 'Textarea',
  lead: 'Multi-line text field for longer free-form content. A styled native textarea.',
  importStatement: "import { Textarea } from '@repo/ui/textarea';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Textarea placeholder="Describe the issue..." />`,
      render: <Textarea placeholder="Describe the issue..." className="max-w-sm" />,
    },
    {
      id: 'with-label',
      title: 'With label',
      code: `<div className="grid gap-2">
  <Label htmlFor="notes">Notes</Label>
  <Textarea id="notes" placeholder="Anything the team should know" />
</div>`,
      render: (
        <div className="grid w-full max-w-sm gap-2">
          <Label htmlFor="docs-textarea-notes">Notes</Label>
          <Textarea id="docs-textarea-notes" placeholder="Anything the team should know" />
        </div>
      ),
    },
    {
      id: 'invalid',
      title: 'Invalid',
      code: `<Textarea aria-invalid placeholder="Required field" />`,
      render: <Textarea aria-invalid placeholder="Required field" className="max-w-sm" />,
    },
    {
      id: 'disabled',
      title: 'Disabled',
      code: `<Textarea disabled value="Locked content" />`,
      render: <Textarea disabled defaultValue="Locked content" className="max-w-sm" />,
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Minimum height', '64px, grows with content'],
      ['Padding', '12px horizontal, 8px vertical'],
      ['Font', '14px (16px on small screens)'],
    ],
  },
  props: [
    {
      component: 'Textarea',
      props: [
        {
          prop: '...props',
          type: "React.ComponentProps<'textarea'>",
          description: 'All native textarea attributes pass through (rows, maxLength...).',
        },
      ],
    },
  ],
  accessibility: [
    'Pair with Label via htmlFor / id.',
    'aria-invalid styles the field with destructive border and ring.',
  ],
};
