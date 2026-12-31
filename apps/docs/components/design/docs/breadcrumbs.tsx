import { Breadcrumbs } from '@repo/ui/breadcrumbs';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'breadcrumbs',
  name: 'Breadcrumbs',
  lead: 'Hierarchical location trail. The current page carries the foreground emphasis; prior crumbs are muted links. Use size="sm" for compact in-content trails.',
  importStatement: "import { Breadcrumbs } from '@repo/ui/breadcrumbs';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      whenToUse: 'Omit "to" on the final crumb; it renders as the current page, not a link.',
      code: `<Breadcrumbs
  items={[
    { label: 'Workspaces', to: '/workspaces' },
    { label: 'Acme Inc', to: '/workspaces/acme' },
    { label: 'Settings' },
  ]}
/>`,
      render: (
        <Breadcrumbs
          items={[
            { label: 'Workspaces', to: '#' },
            { label: 'Acme Inc', to: '#' },
            { label: 'Settings' },
          ]}
        />
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      whenToUse: 'Default matches the action bar; sm is the compact in-content trail.',
      code: `<Breadcrumbs size="default" items={items} />
<Breadcrumbs size="sm" items={items} />`,
      render: (
        <div className="grid gap-4">
          <Breadcrumbs
            size="default"
            items={[{ label: 'Skills', to: '#' }, { label: 'wiki-query' }]}
          />
          <Breadcrumbs size="sm" items={[{ label: 'Skills', to: '#' }, { label: 'wiki-query' }]} />
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'Breadcrumbs',
      props: [
        {
          prop: 'items',
          type: 'Array<{ label: string; to?: string }>',
          description: 'Crumbs in order. Omit "to" for the current page. Required.',
        },
        {
          prop: 'linkComponent',
          type: 'React.ComponentType<{ to: string; className?: string; children: ReactNode }>',
          description: 'Router link adapter; defaults to a plain anchor.',
        },
        {
          prop: 'size',
          type: "'default' | 'sm'",
          description:
            "'default' matches the action bar (text-base); 'sm' is the compact in-content trail.",
        },
        { prop: 'className', type: 'string' },
      ],
    },
  ],
  accessibility: [
    'Renders a nav landmark labeled "Breadcrumb"; separators are aria-hidden.',
    'The final crumb gets aria-current="page" and is not a link.',
  ],
};
