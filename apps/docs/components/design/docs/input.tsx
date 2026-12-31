import { Input } from '@repo/ui/input';
import { FileInput } from '@repo/ui/file-input';
import { Label } from '@repo/ui/label';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'input',
  name: 'Input',
  lead: 'Single-line text field. A styled native input that accepts every standard input attribute.',
  importStatement: "import { Input } from '@repo/ui/input';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Input type="email" placeholder="you@company.com" />`,
      render: <Input type="email" placeholder="you@company.com" className="max-w-xs" />,
    },
    {
      id: 'with-label',
      title: 'With label',
      whenToUse: 'Always pair inputs with a Label connected via htmlFor for accessible forms.',
      code: `<div className="grid gap-2">
  <Label htmlFor="workspace">Workspace name</Label>
  <Input id="workspace" placeholder="Acme Inc" />
</div>`,
      render: (
        <div className="grid w-full max-w-xs gap-2">
          <Label htmlFor="docs-input-workspace">Workspace name</Label>
          <Input id="docs-input-workspace" placeholder="Acme Inc" />
        </div>
      ),
    },
    {
      id: 'invalid',
      title: 'Invalid',
      whenToUse:
        'Set aria-invalid when validation fails; the border and ring switch to destructive. Pair it with a caption-sized error message below the field.',
      code: `<div className="grid gap-1.5">
  <Input aria-invalid placeholder="Required field" />
  <p className="text-destructive text-xs">This field is required.</p>
</div>`,
      render: (
        <div className="grid w-full max-w-xs gap-1.5">
          <Input aria-invalid placeholder="Required field" />
          <p className="text-destructive text-xs">This field is required.</p>
        </div>
      ),
    },
    {
      id: 'disabled',
      title: 'Disabled',
      code: `<Input disabled value="Read only value" />`,
      render: <Input disabled defaultValue="Read only value" className="max-w-xs" />,
    },
    {
      id: 'file',
      title: 'File',
      whenToUse:
        'FileInput hides the native control and shows a small "Choose file:" button with placeholder-styled filename text.',
      code: `<FileInput />`,
      render: <FileInput className="max-w-xs" />,
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Height', '36px'],
      ['Horizontal padding', '12px'],
      ['Font', '14px (16px on small screens)'],
      ['Radius', 'rounded-md'],
    ],
  },
  props: [
    {
      component: 'Input',
      props: [
        {
          prop: 'type',
          type: 'string',
          default: "'text'",
          description: 'Any native input type (text, email, password, file...).',
        },
        {
          prop: '...props',
          type: "React.ComponentProps<'input'>",
          description: 'All native input attributes pass through.',
        },
      ],
    },
  ],
  accessibility: [
    'Pair with Label via htmlFor / id.',
    'aria-invalid styles the field with destructive border and ring.',
    'Placeholder text is italic and muted, never the only label.',
  ],
};
