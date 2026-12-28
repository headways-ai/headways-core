import { PageTabsDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'page-tabs',
  name: 'Page Tabs',
  lead: 'Top-level section switcher for a page header. Controlled by id, with optional per-tab icons. For panel switching inside content, use Tabs.',
  importStatement: "import { PageTabs, type PageTab } from '@repo/ui/page-tabs';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `const [active, setActive] = useState('overview');

<PageTabs
  tabs={[
    { id: 'overview', label: 'Overview' },
    { id: 'activity', label: 'Activity' },
    { id: 'settings', label: 'Settings' },
  ]}
  active={active}
  onChange={setActive}
/>`,
      render: <PageTabsDemo />,
    },
  ],
  props: [
    {
      component: 'PageTabs',
      props: [
        {
          prop: 'tabs',
          type: 'PageTab[] ({ id: string; label: string; icon?: LucideIcon })',
          description: 'Tab definitions. Required.',
        },
        { prop: 'active', type: 'string', description: 'Id of the active tab. Required.' },
        { prop: 'onChange', type: '(id: string) => void', description: 'Required.' },
        { prop: 'className', type: 'string' },
      ],
    },
  ],
  accessibility: [
    'Tabs are real buttons; the active tab is conveyed with aria-current styling.',
    'Pair tab changes with URL or state updates so back navigation behaves predictably.',
  ],
};
