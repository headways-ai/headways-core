import { Toggle } from '@repo/ui/toggle';
import { IconMail, IconSettings } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'toggle',
  name: 'Toggle',
  lead: 'Two-state button that stays pressed, built on the Radix Toggle primitive. Use for formatting controls and view options, not for settings (use Switch).',
  importStatement: "import { Toggle } from '@repo/ui/toggle';",
  examples: [
    {
      id: 'variants',
      title: 'Variants',
      code: `<Toggle aria-label="Toggle mail">Default</Toggle>
<Toggle variant="outline" aria-label="Toggle settings">Outline</Toggle>`,
      render: (
        <div className="flex items-center gap-3">
          <Toggle aria-label="Toggle default">Default</Toggle>
          <Toggle variant="outline" aria-label="Toggle outline">
            Outline
          </Toggle>
        </div>
      ),
    },
    {
      id: 'with-icon',
      title: 'With icon',
      code: `<Toggle aria-label="Toggle mail"><MailIcon /></Toggle>
<Toggle variant="outline" aria-label="Toggle settings"><SettingsIcon /></Toggle>`,
      render: (
        <div className="flex items-center gap-3">
          <Toggle aria-label="Toggle mail">
            <IconMail />
          </Toggle>
          <Toggle variant="outline" aria-label="Toggle settings">
            <IconSettings />
          </Toggle>
        </div>
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      code: `<Toggle size="sm">Small</Toggle>
<Toggle>Default</Toggle>
<Toggle size="lg">Large</Toggle>`,
      render: (
        <div className="flex items-center gap-3">
          <Toggle size="sm" aria-label="Small toggle">
            Small
          </Toggle>
          <Toggle aria-label="Default toggle">Default</Toggle>
          <Toggle size="lg" aria-label="Large toggle">
            Large
          </Toggle>
        </div>
      ),
    },
    {
      id: 'states',
      title: 'States',
      code: `<Toggle defaultPressed>Pressed</Toggle>
<Toggle disabled>Disabled</Toggle>`,
      render: (
        <div className="flex items-center gap-3">
          <Toggle defaultPressed aria-label="Pressed toggle">
            Pressed
          </Toggle>
          <Toggle disabled aria-label="Disabled toggle">
            Disabled
          </Toggle>
        </div>
      ),
    },
  ],
  sizes: {
    columns: ['Size', 'Height', 'Min width', 'Padding'],
    rows: [
      ['sm', '32px', '32px', '8px horizontal'],
      ['default', '36px', '36px', '12px horizontal'],
      ['lg', '40px', '40px', '12px horizontal'],
    ],
  },
  props: [
    {
      component: 'Toggle',
      props: [
        {
          prop: 'variant',
          type: "'default' | 'outline'",
          default: "'default'",
        },
        {
          prop: 'size',
          type: "'sm' | 'default' | 'lg'",
          default: "'default'",
        },
        { prop: 'pressed', type: 'boolean', description: 'Controlled pressed state.' },
        { prop: 'defaultPressed', type: 'boolean', default: 'false' },
        { prop: 'onPressedChange', type: '(pressed: boolean) => void' },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
  ],
  accessibility: [
    'Exposes aria-pressed; icon-only toggles need an aria-label.',
    'Space and Enter toggle the pressed state.',
  ],
};
