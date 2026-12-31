import { Checkbox } from '@repo/ui/checkbox';
import { Label } from '@repo/ui/label';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'checkbox',
  name: 'Checkbox',
  lead: 'Binary choice control built on the Radix Checkbox primitive. Use for independent on/off options and multi-select lists.',
  importStatement: "import { Checkbox } from '@repo/ui/checkbox';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<div className="flex items-center gap-2">
  <Checkbox id="updates" />
  <Label htmlFor="updates">Email me product updates</Label>
</div>`,
      render: (
        <div className="flex items-center gap-2">
          <Checkbox id="docs-checkbox-updates" />
          <Label htmlFor="docs-checkbox-updates">Email me product updates</Label>
        </div>
      ),
    },
    {
      id: 'states',
      title: 'States',
      code: `<Checkbox />
<Checkbox defaultChecked />
<Checkbox disabled />
<Checkbox disabled defaultChecked />`,
      render: (
        <div className="flex items-center gap-4">
          <Checkbox aria-label="Unchecked" />
          <Checkbox defaultChecked aria-label="Checked" />
          <Checkbox disabled aria-label="Disabled" />
          <Checkbox disabled defaultChecked aria-label="Disabled checked" />
        </div>
      ),
    },
    {
      id: 'group',
      title: 'Checkbox group',
      whenToUse:
        'Stack checkboxes for multi-select lists; use RadioGroup when only one option may be active.',
      code: `<div className="grid gap-3">
  <div className="flex items-center gap-2">
    <Checkbox id="email" defaultChecked />
    <Label htmlFor="email">Email</Label>
  </div>
  <div className="flex items-center gap-2">
    <Checkbox id="slack" />
    <Label htmlFor="slack">Slack</Label>
  </div>
  <div className="flex items-center gap-2">
    <Checkbox id="sms" />
    <Label htmlFor="sms">SMS</Label>
  </div>
</div>`,
      render: (
        <div className="grid gap-3">
          <div className="flex items-center gap-2">
            <Checkbox id="docs-checkbox-email" defaultChecked />
            <Label htmlFor="docs-checkbox-email">Email</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="docs-checkbox-slack" />
            <Label htmlFor="docs-checkbox-slack">Slack</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="docs-checkbox-sms" />
            <Label htmlFor="docs-checkbox-sms">SMS</Label>
          </div>
        </div>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Control', '16px square'],
      ['Check icon', '14px'],
      ['Radius', '4px'],
    ],
  },
  props: [
    {
      component: 'Checkbox',
      props: [
        {
          prop: 'checked',
          type: "boolean | 'indeterminate'",
          description: 'Controlled checked state.',
        },
        {
          prop: 'defaultChecked',
          type: 'boolean',
          default: 'false',
          description: 'Uncontrolled initial state.',
        },
        {
          prop: 'onCheckedChange',
          type: "(checked: boolean | 'indeterminate') => void",
          description: 'Change handler.',
        },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
  ],
  accessibility: [
    'Space toggles the focused checkbox.',
    'Pair with Label via htmlFor so the text is clickable.',
    'aria-invalid switches the border and ring to destructive.',
  ],
};
