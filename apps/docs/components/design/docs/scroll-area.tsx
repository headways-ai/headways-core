import { ScrollArea } from '@repo/ui/scroll-area';
import { Separator } from '@repo/ui/separator';
import { Fragment } from 'react';
import type { ComponentDoc } from '../types';

const tags = Array.from({ length: 20 }).map((_, i) => `release-v1.${20 - i}`);

export const doc: ComponentDoc = {
  slug: 'scroll-area',
  name: 'Scroll Area',
  lead: 'Custom-styled scroll container with consistent cross-platform scrollbars, built on the Radix ScrollArea primitive.',
  importStatement: "import { ScrollArea, ScrollBar } from '@repo/ui/scroll-area';",
  examples: [
    {
      id: 'default',
      title: 'Vertical',
      code: `<ScrollArea className="h-48 w-56 rounded-md border">
  <div className="p-4">
    <h4 className="mb-3 text-sm font-semibold">Releases</h4>
    {tags.map((tag) => (
      <Fragment key={tag}>
        <div className="text-sm">{tag}</div>
        <Separator className="my-2" />
      </Fragment>
    ))}
  </div>
</ScrollArea>`,
      render: (
        <ScrollArea className="border-border h-48 w-56 rounded-md border">
          <div className="p-4">
            <h4 className="mb-3 text-sm font-semibold">Releases</h4>
            {tags.map((tag) => (
              <Fragment key={tag}>
                <div className="text-sm">{tag}</div>
                <Separator className="my-2" />
              </Fragment>
            ))}
          </div>
        </ScrollArea>
      ),
    },
    {
      id: 'horizontal',
      title: 'Horizontal',
      whenToUse:
        'Set orientation="horizontal" for sideways content like image strips or wide tables. Radix only enables the axis whose scrollbar is rendered, so this prop is required for horizontal scrolling to work.',
      code: `<ScrollArea orientation="horizontal" className="w-80 rounded-md border whitespace-nowrap">
  <div className="flex gap-4 p-4">
    {items.map((item) => (
      <figure key={item} className="shrink-0">...</figure>
    ))}
  </div>
</ScrollArea>`,
      render: (
        <ScrollArea
          orientation="horizontal"
          className="border-border w-80 rounded-md border whitespace-nowrap"
        >
          <div className="flex gap-4 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="bg-surface-200 text-foreground-muted flex h-20 w-28 shrink-0 items-center justify-center rounded-md text-xs"
              >
                Item {i + 1}
              </div>
            ))}
          </div>
        </ScrollArea>
      ),
    },
  ],
  props: [
    {
      component: 'ScrollArea',
      props: [
        {
          prop: 'orientation',
          type: "'vertical' | 'horizontal' | 'both'",
          default: "'vertical'",
          description: 'Which axis can scroll. Required for horizontal scrolling to work.',
        },
        {
          prop: 'className',
          type: 'string',
          description: 'Set explicit height or width to create the scroll viewport.',
        },
        { prop: '...props', type: 'React.ComponentProps<typeof ScrollAreaPrimitive.Root>' },
      ],
    },
    {
      component: 'ScrollBar',
      props: [
        {
          prop: 'orientation',
          type: "'vertical' | 'horizontal'",
          default: "'vertical'",
        },
      ],
    },
  ],
  accessibility: [
    'The viewport stays keyboard scrollable and focusable.',
    'Content is normal DOM; screen readers read it like any region.',
  ],
};
