import { Separator } from '@repo/ui/separator';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'separator',
  name: 'Separator',
  lead: 'Thin rule that visually divides content, built on the Radix Separator primitive. Horizontal by default, vertical for inline groups.',
  importStatement: "import { Separator } from '@repo/ui/separator';",
  examples: [
    {
      id: 'horizontal',
      title: 'Horizontal',
      code: `<div>
  <p>Workspace settings</p>
  <Separator className="my-4" />
  <p>Member settings</p>
</div>`,
      previewClassName: 'block',
      render: (
        <div className="text-sm">
          <p>Workspace settings</p>
          <Separator className="my-4" />
          <p>Member settings</p>
        </div>
      ),
    },
    {
      id: 'vertical',
      title: 'Vertical',
      whenToUse: 'Vertical separators need an explicit height from the flex container.',
      code: `<div className="flex h-5 items-center gap-4 text-sm">
  <span>Docs</span>
  <Separator orientation="vertical" />
  <span>Design</span>
  <Separator orientation="vertical" />
  <span>Wiki</span>
</div>`,
      render: (
        <div className="flex h-5 items-center gap-4 text-sm">
          <span>Docs</span>
          <Separator orientation="vertical" />
          <span>Design</span>
          <Separator orientation="vertical" />
          <span>Wiki</span>
        </div>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Thickness', '1px'],
      ['Color', 'border token'],
    ],
  },
  props: [
    {
      component: 'Separator',
      props: [
        {
          prop: 'orientation',
          type: "'horizontal' | 'vertical'",
          default: "'horizontal'",
        },
        {
          prop: 'decorative',
          type: 'boolean',
          default: 'true',
          description: 'When true the rule is hidden from assistive tech.',
        },
      ],
    },
  ],
  accessibility: [
    'Decorative by default (aria-hidden); set decorative={false} when the division is semantic.',
  ],
};
