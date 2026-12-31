import { Button } from '@repo/ui/button';
import { IconMail, IconPlus, IconMore } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'button',
  name: 'Button',
  lead: 'The primary action component. Variants map to semantic intent; all variants share the same size scale and focus ring.',
  importStatement: "import { Button } from '@repo/ui/button';",
  examples: [
    {
      id: 'variants',
      title: 'Variants',
      whenToUse:
        'default for the main action on a surface, secondary or outline for supporting actions, ghost for low-emphasis actions, destructive for irreversible ones.',
      code: `<Button>Default</Button>
<Button variant="secondary">Secondary</Button>
<Button variant="outline">Outline</Button>
<Button variant="ghost">Ghost</Button>
<Button variant="destructive">Destructive</Button>
<Button variant="warning">Warning</Button>
<Button variant="link">Link</Button>`,
      render: (
        <div className="flex flex-wrap items-center gap-3">
          <Button>Default</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="warning">Warning</Button>
          <Button variant="link">Link</Button>
        </div>
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      code: `<Button size="xs">Extra small</Button>
<Button size="sm">Small</Button>
<Button size="md">Medium</Button>
<Button size="lg">Large</Button>
<Button size="xl">Extra large</Button>
<Button size="2xl">2XL</Button>
<Button size="icon" aria-label="New"><PlusIcon /></Button>
<Button variant="outline" size="icon-sm" aria-label="Mail"><MailIcon /></Button>
<Button variant="ghost" size="icon" aria-label="More"><MoreHorizontalIcon /></Button>`,
      render: (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="xs">Extra small</Button>
          <Button size="sm">Small</Button>
          <Button size="md">Medium</Button>
          <Button size="lg">Large</Button>
          <Button size="xl">Extra large</Button>
          <Button size="2xl">2XL</Button>
          <Button size="icon" aria-label="New">
            <IconPlus />
          </Button>
          <Button variant="outline" size="icon-sm" aria-label="Mail">
            <IconMail />
          </Button>
          <Button variant="ghost" size="icon" aria-label="More">
            <IconMore />
          </Button>
        </div>
      ),
    },
    {
      id: 'disabled',
      title: 'Disabled',
      code: `<Button disabled>Saving...</Button>
<Button variant="outline" disabled>Cancel</Button>`,
      render: (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled>Saving...</Button>
          <Button variant="outline" disabled>
            Cancel
          </Button>
        </div>
      ),
    },
  ],
  sizes: {
    columns: ['Size', 'Height', 'Padding', 'Font'],
    rows: [
      ['sm', '28px', '10px horizontal', '12px'],
      ['md', '32px', '12px horizontal', '12px'],
      ['default', '36px', '16px horizontal', '14px'],
      ['lg', '40px', '24px horizontal', '14px'],
      ['xs', '24px', '8px horizontal', '12px'],
      ['xl', '48px', '32px horizontal', '16px'],
      ['icon / icon-md', '36px square', 'none', 'icon 16px'],
      ['icon-xs', '24px square', 'none', 'icon 12px'],
      ['icon-sm', '32px square', 'none', 'icon 16px'],
      ['icon-lg', '40px square', 'none', 'icon 16px'],
    ],
    note: 'sm, md and lg follow the design-spec scale. default, xs and xl are legacy sizes kept for existing call sites.',
  },
  props: [
    {
      component: 'Button',
      props: [
        {
          prop: 'variant',
          type: "'default' | 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'warning' | 'link'",
          default: "'default'",
          description: 'Visual style mapped to semantic intent.',
        },
        {
          prop: 'size',
          type: "'sm' | 'md' | 'lg' | 'default' | 'xs' | 'xl' | 'icon' | 'icon-xs' | 'icon-sm' | 'icon-md' | 'icon-lg'",
          default: "'default'",
          description: 'Size scale, including square icon-only sizes.',
        },
        {
          prop: 'asChild',
          type: 'boolean',
          default: 'false',
          description: 'Render styles on the child element instead of a button.',
        },
      ],
    },
  ],
  accessibility: [
    'Renders a native button element by default; Enter and Space activate it.',
    'Icon-only sizes require an aria-label.',
    'Keyboard focus shows a 2px ring offset from the control.',
    'Disabled state removes pointer events and reduces opacity.',
  ],
};
