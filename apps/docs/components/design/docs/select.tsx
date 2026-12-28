import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@repo/ui/select';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'select',
  name: 'Select',
  lead: 'Dropdown picker for choosing one option from a list, built on the Radix Select primitive. Use RadioGroup when all options should stay visible.',
  importStatement: `import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@repo/ui/select';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Select>
  <SelectTrigger className="w-48">
    <SelectValue placeholder="Select a role" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="admin">Admin</SelectItem>
    <SelectItem value="editor">Editor</SelectItem>
    <SelectItem value="viewer">Viewer</SelectItem>
  </SelectContent>
</Select>`,
      render: (
        <Select>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Select a role" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="admin">Admin</SelectItem>
            <SelectItem value="editor">Editor</SelectItem>
            <SelectItem value="viewer">Viewer</SelectItem>
          </SelectContent>
        </Select>
      ),
    },
    {
      id: 'groups',
      title: 'Grouped options',
      whenToUse:
        'Group long lists with SelectGroup and SelectLabel; separate groups with SelectSeparator.',
      code: `<Select>
  <SelectTrigger className="w-56">
    <SelectValue placeholder="Pick a timezone" />
  </SelectTrigger>
  <SelectContent>
    <SelectGroup>
      <SelectLabel>Americas</SelectLabel>
      <SelectItem value="pst">Pacific (PST)</SelectItem>
      <SelectItem value="est">Eastern (EST)</SelectItem>
    </SelectGroup>
    <SelectSeparator />
    <SelectGroup>
      <SelectLabel>Europe</SelectLabel>
      <SelectItem value="cet">Central European (CET)</SelectItem>
      <SelectItem value="gmt">Greenwich (GMT)</SelectItem>
    </SelectGroup>
  </SelectContent>
</Select>`,
      render: (
        <Select>
          <SelectTrigger className="w-56">
            <SelectValue placeholder="Pick a timezone" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Americas</SelectLabel>
              <SelectItem value="pst">Pacific (PST)</SelectItem>
              <SelectItem value="est">Eastern (EST)</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>Europe</SelectLabel>
              <SelectItem value="cet">Central European (CET)</SelectItem>
              <SelectItem value="gmt">Greenwich (GMT)</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      whenToUse:
        'Sizes come from the shared control ladder, so a SelectTrigger, an Input and a Button at the same size are the same height. `lg` is the default.',
      code: `<SelectTrigger size="sm" className="w-44">...</SelectTrigger>
<SelectTrigger size="md" className="w-44">...</SelectTrigger>
<SelectTrigger className="w-44">...</SelectTrigger>`,
      render: (
        <div className="flex items-center gap-4">
          <Select>
            <SelectTrigger size="sm" className="w-44">
              <SelectValue placeholder="Small trigger" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="one">Option one</SelectItem>
            </SelectContent>
          </Select>
          <Select>
            <SelectTrigger size="md" className="w-44">
              <SelectValue placeholder="Medium trigger" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="one">Option one</SelectItem>
            </SelectContent>
          </Select>
          <Select>
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Default trigger" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="one">Option one</SelectItem>
            </SelectContent>
          </Select>
        </div>
      ),
    },
    {
      id: 'disabled',
      title: 'Disabled',
      code: `<Select disabled>
  <SelectTrigger className="w-48">
    <SelectValue placeholder="Unavailable" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="one">Option one</SelectItem>
  </SelectContent>
</Select>`,
      render: (
        <Select disabled>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Unavailable" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="one">Option one</SelectItem>
          </SelectContent>
        </Select>
      ),
    },
  ],
  sizes: {
    columns: ['Trigger size', 'Height'],
    rows: [
      ['sm', '32px'],
      ['default', '36px'],
    ],
  },
  props: [
    {
      component: 'Select',
      props: [
        { prop: 'value', type: 'string', description: 'Controlled selected value.' },
        { prop: 'defaultValue', type: 'string' },
        { prop: 'onValueChange', type: '(value: string) => void' },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
    {
      component: 'SelectTrigger',
      props: [
        {
          prop: 'size',
          type: "'sm' | 'default'",
          default: "'default'",
          description: 'Trigger height.',
        },
      ],
    },
    {
      component: 'SelectItem',
      props: [
        { prop: 'value', type: 'string', description: 'Value reported when selected. Required.' },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
  ],
  accessibility: [
    'Full keyboard support: arrows navigate, type-ahead jumps to matching options.',
    'The trigger exposes the selected value to screen readers via SelectValue.',
  ],
};
