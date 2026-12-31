import { Label } from '@repo/ui/label';
import { Input } from '@repo/ui/input';
import { Checkbox } from '@repo/ui/checkbox';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'label',
  name: 'Label',
  lead: 'Accessible caption for form controls, built on the Radix Label primitive. Clicking a label focuses or toggles its control.',
  importStatement: "import { Label } from '@repo/ui/label';",
  examples: [
    {
      id: 'with-input',
      title: 'With input',
      code: `<div className="grid gap-2">
  <Label htmlFor="email">Email</Label>
  <Input id="email" type="email" placeholder="you@company.com" />
</div>`,
      render: (
        <div className="grid w-full max-w-xs gap-2">
          <Label htmlFor="docs-label-email">Email</Label>
          <Input id="docs-label-email" type="email" placeholder="you@company.com" />
        </div>
      ),
    },
    {
      id: 'with-checkbox',
      title: 'With checkbox',
      whenToUse:
        'Wrapping control and text in a flex row keeps the hit area large; clicking the label toggles the checkbox.',
      code: `<div className="flex items-center gap-2">
  <Checkbox id="terms" />
  <Label htmlFor="terms">Accept terms and conditions</Label>
</div>`,
      render: (
        <div className="flex items-center gap-2">
          <Checkbox id="docs-label-terms" />
          <Label htmlFor="docs-label-terms">Accept terms and conditions</Label>
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'Label',
      props: [
        {
          prop: 'htmlFor',
          type: 'string',
          description: 'Id of the control this label describes.',
        },
        {
          prop: '...props',
          type: 'React.ComponentProps<typeof LabelPrimitive.Root>',
          description: 'All Radix Label props pass through.',
        },
      ],
    },
  ],
  accessibility: [
    'Always connect labels to controls with htmlFor / id; placeholder text is not a label.',
    'Labels dim automatically when the associated group or peer control is disabled.',
  ],
};
