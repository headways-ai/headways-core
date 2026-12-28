import { EmptyStateDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'empty-state',
  name: 'Empty State',
  lead: 'Centered placeholder for views with no content yet: icon, title, supporting line and an optional primary action.',
  importStatement: "import { EmptyState } from '@repo/ui/empty-state';",
  examples: [
    {
      id: 'default',
      title: 'With action',
      whenToUse:
        'Every empty view should explain what belongs there and offer the next step. Omit the action only when the user cannot create the content themselves.',
      code: `import { Inbox } from 'lucide-react';

<EmptyState
  icon={Inbox}
  title="No conversations yet"
  description="Start a conversation and it will show up here."
  action={{ label: 'New conversation', onClick: () => createConversation() }}
/>`,
      render: <EmptyStateDemo />,
    },
  ],
  props: [
    {
      component: 'EmptyState',
      props: [
        { prop: 'icon', type: 'LucideIcon', description: 'Icon rendered in the circle. Required.' },
        { prop: 'title', type: 'string', description: 'Required.' },
        { prop: 'description', type: 'string', description: 'Required.' },
        {
          prop: 'action',
          type: '{ label: string; onClick: () => void }',
          description: 'Optional primary action button.',
        },
        { prop: 'className', type: 'string' },
      ],
    },
  ],
  accessibility: [
    'Title and description are plain text; the icon is decorative.',
    'The action renders a real button with full keyboard support.',
  ],
};
