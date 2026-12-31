import { Progress } from '@repo/ui/progress';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'progress',
  name: 'Progress',
  lead: 'Determinate progress bar built on the Radix Progress primitive. Use Skeleton for indeterminate loading surfaces.',
  importStatement: "import { Progress } from '@repo/ui/progress';",
  examples: [
    {
      id: 'default',
      title: 'Values',
      code: `<Progress value={25} />
<Progress value={60} />
<Progress value={100} />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto flex max-w-sm flex-col gap-4">
          <Progress value={25} />
          <Progress value={60} />
          <Progress value={100} />
        </div>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Track height', '8px (h-2)'],
      ['Radius', 'fully rounded'],
    ],
  },
  props: [
    {
      component: 'Progress',
      props: [
        {
          prop: 'value',
          type: 'number',
          default: '0',
          description: 'Completion percentage from 0 to 100.',
        },
        {
          prop: '...props',
          type: 'React.ComponentProps<typeof ProgressPrimitive.Root>',
        },
      ],
    },
  ],
  accessibility: [
    'Exposes role="progressbar" with aria-valuenow from the value prop.',
    'Add an accessible label (aria-label or aria-labelledby) describing what is progressing.',
  ],
};
