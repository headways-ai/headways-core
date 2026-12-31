import { Popover, PopoverContent, PopoverTrigger } from '@repo/ui/popover';
import { Button } from '@repo/ui/button';
import { Input } from '@repo/ui/input';
import { Label } from '@repo/ui/label';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'popover',
  name: 'Popover',
  lead: 'Floating non-modal panel anchored to a trigger, built on the Radix Popover primitive. Use for filters, pickers and small inline forms; use Tooltip for plain hints.',
  importStatement: `import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverAnchor,
} from '@repo/ui/popover';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Popover>
  <PopoverTrigger asChild>
    <Button variant="outline">Dimensions</Button>
  </PopoverTrigger>
  <PopoverContent className="w-72">
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor="width">Width</Label>
        <Input id="width" defaultValue="100%" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="height">Height</Label>
        <Input id="height" defaultValue="25px" />
      </div>
    </div>
  </PopoverContent>
</Popover>`,
      render: (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline">Dimensions</Button>
          </PopoverTrigger>
          <PopoverContent className="w-72">
            <div className="grid gap-3">
              <div className="grid gap-2">
                <Label htmlFor="docs-popover-width">Width</Label>
                <Input id="docs-popover-width" defaultValue="100%" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="docs-popover-height">Height</Label>
                <Input id="docs-popover-height" defaultValue="25px" />
              </div>
            </div>
          </PopoverContent>
        </Popover>
      ),
    },
    {
      id: 'placement',
      title: 'Placement',
      code: `<PopoverContent side="right" align="start">...</PopoverContent>`,
      render: (
        <div className="flex flex-wrap items-center gap-3">
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <Popover key={side}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  {side}
                </Button>
              </PopoverTrigger>
              <PopoverContent side={side} className="w-auto px-3 py-2 text-sm">
                Anchored to the {side}
              </PopoverContent>
            </Popover>
          ))}
        </div>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Default width', '288px (w-72)'],
      ['Padding', '16px (p-4)'],
      ['Offset from trigger', '4px (sideOffset default)'],
    ],
  },
  props: [
    {
      component: 'Popover',
      props: [
        { prop: 'open', type: 'boolean', description: 'Controlled open state.' },
        { prop: 'defaultOpen', type: 'boolean', default: 'false' },
        { prop: 'onOpenChange', type: '(open: boolean) => void' },
      ],
    },
    {
      component: 'PopoverContent',
      props: [
        { prop: 'side', type: "'top' | 'right' | 'bottom' | 'left'", default: "'bottom'" },
        { prop: 'align', type: "'start' | 'center' | 'end'", default: "'center'" },
        { prop: 'sideOffset', type: 'number', default: '4' },
      ],
    },
  ],
  accessibility: [
    'Escape closes; clicking outside dismisses without trapping focus.',
    'Focus moves into the panel on open and returns to the trigger on close.',
  ],
};
