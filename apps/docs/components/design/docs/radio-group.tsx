import { RadioGroup, RadioGroupItem } from '@repo/ui/radio-group';
import { Label } from '@repo/ui/label';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'radio-group',
  name: 'Radio Group',
  lead: 'Single choice among a small set of visible options, built on the Radix RadioGroup primitive. Use Select when options exceed roughly five.',
  importStatement: "import { RadioGroup, RadioGroupItem } from '@repo/ui/radio-group';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<RadioGroup defaultValue="comfortable">
  <div className="flex items-center gap-2">
    <RadioGroupItem value="compact" id="compact" />
    <Label htmlFor="compact">Compact</Label>
  </div>
  <div className="flex items-center gap-2">
    <RadioGroupItem value="comfortable" id="comfortable" />
    <Label htmlFor="comfortable">Comfortable</Label>
  </div>
  <div className="flex items-center gap-2">
    <RadioGroupItem value="spacious" id="spacious" />
    <Label htmlFor="spacious">Spacious</Label>
  </div>
</RadioGroup>`,
      render: (
        <RadioGroup defaultValue="comfortable">
          <div className="flex items-center gap-2">
            <RadioGroupItem value="compact" id="docs-radio-compact" />
            <Label htmlFor="docs-radio-compact">Compact</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="comfortable" id="docs-radio-comfortable" />
            <Label htmlFor="docs-radio-comfortable">Comfortable</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="spacious" id="docs-radio-spacious" />
            <Label htmlFor="docs-radio-spacious">Spacious</Label>
          </div>
        </RadioGroup>
      ),
    },
    {
      id: 'disabled',
      title: 'Disabled option',
      code: `<RadioGroup defaultValue="monthly">
  <div className="flex items-center gap-2">
    <RadioGroupItem value="monthly" id="monthly" />
    <Label htmlFor="monthly">Monthly</Label>
  </div>
  <div className="flex items-center gap-2">
    <RadioGroupItem value="annual" id="annual" disabled />
    <Label htmlFor="annual">Annual (coming soon)</Label>
  </div>
</RadioGroup>`,
      render: (
        <RadioGroup defaultValue="monthly">
          <div className="flex items-center gap-2">
            <RadioGroupItem value="monthly" id="docs-radio-monthly" />
            <Label htmlFor="docs-radio-monthly">Monthly</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="annual" id="docs-radio-annual" disabled />
            <Label htmlFor="docs-radio-annual">Annual (coming soon)</Label>
          </div>
        </RadioGroup>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Control', '16px circle'],
      ['Indicator dot', '8px'],
      ['Stack gap', '12px (gap-3 default)'],
    ],
  },
  props: [
    {
      component: 'RadioGroup',
      props: [
        { prop: 'value', type: 'string', description: 'Controlled selected value.' },
        { prop: 'defaultValue', type: 'string', description: 'Uncontrolled initial value.' },
        { prop: 'onValueChange', type: '(value: string) => void' },
        {
          prop: 'disabled',
          type: 'boolean',
          default: 'false',
          description: 'Disables every item.',
        },
      ],
    },
    {
      component: 'RadioGroupItem',
      props: [
        { prop: 'value', type: 'string', description: 'Value reported when selected. Required.' },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
  ],
  accessibility: [
    'Arrow keys move selection within the group; Tab leaves it.',
    'Pair every item with a Label via htmlFor.',
  ],
};
