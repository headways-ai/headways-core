import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@repo/ui/dropdown-menu';
import { Button } from '@repo/ui/button';
import { IconMore } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'dropdown-menu',
  name: 'Dropdown Menu',
  lead: 'Action menu opened from a trigger, built on the Radix DropdownMenu primitive. Use Select for choosing a value; use DropdownMenu for running commands.',
  importStatement: `import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@repo/ui/dropdown-menu';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="ghost" size="icon" aria-label="More actions">
      <MoreHorizontalIcon />
    </Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent align="end">
    <DropdownMenuLabel>Actions</DropdownMenuLabel>
    <DropdownMenuItem>Rename</DropdownMenuItem>
    <DropdownMenuItem>Duplicate</DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>`,
      render: (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="More actions">
              <IconMore />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Actions</DropdownMenuLabel>
            <DropdownMenuItem>Rename</DropdownMenuItem>
            <DropdownMenuItem>Duplicate</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
    {
      id: 'advanced',
      title: 'Checkboxes, shortcuts and submenus',
      code: `<DropdownMenuCheckboxItem checked>Show toolbar</DropdownMenuCheckboxItem>
<DropdownMenuItem>
  Save
  <DropdownMenuShortcut>S</DropdownMenuShortcut>
</DropdownMenuItem>
<DropdownMenuSub>
  <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
  <DropdownMenuSubContent>
    <DropdownMenuItem>Archive</DropdownMenuItem>
    <DropdownMenuItem>Trash</DropdownMenuItem>
  </DropdownMenuSubContent>
</DropdownMenuSub>`,
      render: (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">View options</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuCheckboxItem checked>Show toolbar</DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem>Show sidebar</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem>
              Save
              <DropdownMenuShortcut>S</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem>Archive</DropdownMenuItem>
                <DropdownMenuItem>Trash</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ],
  props: [
    {
      component: 'DropdownMenuContent',
      props: [
        { prop: 'align', type: "'start' | 'center' | 'end'", default: "'start'" },
        { prop: 'sideOffset', type: 'number', default: '4' },
      ],
    },
    {
      component: 'DropdownMenuItem',
      props: [
        {
          prop: 'variant',
          type: "'default' | 'destructive'",
          default: "'default'",
          description: 'Destructive items render in the destructive color.',
        },
        {
          prop: 'inset',
          type: 'boolean',
          default: 'false',
          description: 'Indents the item to align with checkbox items.',
        },
        { prop: 'onSelect', type: '(event: Event) => void' },
        { prop: 'disabled', type: 'boolean', default: 'false' },
      ],
    },
    {
      component: 'DropdownMenuCheckboxItem',
      props: [
        { prop: 'checked', type: 'boolean' },
        { prop: 'onCheckedChange', type: '(checked: boolean) => void' },
      ],
    },
  ],
  accessibility: [
    'Full keyboard support: arrows navigate, type-ahead jumps, Escape closes.',
    'Icon-only triggers need an aria-label.',
  ],
};
