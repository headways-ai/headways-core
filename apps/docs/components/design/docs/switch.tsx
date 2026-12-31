import { Switch } from '@repo/ui/switch';
import { Label } from '@repo/ui/label';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'switch',
  name: 'Switch',
  lead: 'Toggle for settings that take effect immediately. Use Checkbox instead when the choice is submitted with a form.',
  importStatement: "import { Switch } from '@repo/ui/switch';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<div className="flex items-center gap-2">
  <Switch id="notifications" />
  <Label htmlFor="notifications">Enable notifications</Label>
</div>`,
      render: (
        <div className="flex items-center gap-2">
          <Switch id="docs-switch-notifications" />
          <Label htmlFor="docs-switch-notifications">Enable notifications</Label>
        </div>
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      code: `<Switch size="sm" />
<Switch />`,
      render: (
        <div className="flex items-center gap-4">
          <Switch size="sm" aria-label="Small switch" />
          <Switch aria-label="Default switch" />
        </div>
      ),
    },
    {
      id: 'states',
      title: 'States',
      code: `<Switch defaultChecked />
<Switch disabled />
<Switch disabled defaultChecked />`,
      render: (
        <div className="flex items-center gap-4">
          <Switch defaultChecked aria-label="Checked" />
          <Switch disabled aria-label="Disabled" />
          <Switch disabled defaultChecked aria-label="Disabled checked" />
        </div>
      ),
    },
  ],
  sizes: {
    columns: ['Size', 'Track', 'Thumb'],
    rows: [
      ['sm', '24px x 14px', '12px'],
      ['default', '32px x 18.4px', '16px'],
    ],
  },
  props: [
    {
      component: 'Switch',
      props: [
        {
          prop: 'size',
          type: "'sm' | 'default'",
          default: "'default'",
          description: 'Track and thumb scale.',
        },
        { prop: 'checked', type: 'boolean', description: 'Controlled state.' },
        { prop: 'defaultChecked', type: 'boolean', default: 'false' },
        { prop: 'onCheckedChange', type: '(checked: boolean) => void' },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
  ],
  accessibility: [
    'Renders role="switch"; Space and Enter toggle it.',
    'Pair with Label via htmlFor, or provide aria-label when standalone.',
  ],
};
