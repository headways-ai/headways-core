import { Skeleton } from '@repo/ui/skeleton';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'skeleton',
  name: 'Skeleton',
  lead: 'Animated placeholder that mirrors the shape of loading content. Size it with utility classes to match the final layout.',
  importStatement: "import { Skeleton } from '@repo/ui/skeleton';",
  examples: [
    {
      id: 'default',
      title: 'Shapes',
      code: `<Skeleton className="h-4 w-48" />
<Skeleton className="h-10 w-10 rounded-full" />
<Skeleton className="h-24 w-64 rounded-xl" />`,
      render: (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-24 w-64 rounded-xl" />
        </div>
      ),
    },
    {
      id: 'card',
      title: 'Card placeholder',
      whenToUse:
        'Compose skeleton rows that match the real card layout so content does not jump on load.',
      code: `<div className="flex items-center gap-3">
  <Skeleton className="h-10 w-10 rounded-full" />
  <div className="space-y-2">
    <Skeleton className="h-4 w-40" />
    <Skeleton className="h-3 w-24" />
  </div>
</div>`,
      render: (
        <div className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'Skeleton',
      props: [
        {
          prop: 'className',
          type: 'string',
          description: 'Width, height and radius utilities define the placeholder shape.',
        },
        {
          prop: '...props',
          type: "React.ComponentProps<'div'>",
        },
      ],
    },
  ],
  accessibility: [
    'Skeletons are decorative; announce loading with aria-busy on the region instead.',
    'The shimmer animation is paused under prefers-reduced-motion.',
  ],
};
