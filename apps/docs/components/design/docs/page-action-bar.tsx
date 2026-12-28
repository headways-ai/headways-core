import { PageActionBar } from '@repo/ui/page-action-bar';
import { Button } from '@repo/ui/button';
import { Badge } from '@repo/ui/badge';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'page-action-bar',
  name: 'Page Action Bar',
  lead: 'Sticky top bar for page-level context and actions. Spreads children with space-between: identity on the left, actions on the right.',
  importStatement: "import { PageActionBar } from '@repo/ui/page-action-bar';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<PageActionBar>
  <div className="flex items-center gap-2">
    {/* Breadcrumbs share the page-title recipe: text-base semibold, first crumb is the title. */}
    <nav className="flex items-center gap-1 text-base font-semibold">
      <span className="text-muted-foreground">Reports</span>
      <span className="text-muted-foreground px-0.5 select-none">/</span>
      <span className="text-foreground">Quarterly report</span>
    </nav>
    <Badge variant="muted">Draft</Badge>
  </div>
  <div className="flex items-center gap-2">
    <Button variant="outline" size="xl">Share</Button>
    <Button size="xl">Publish</Button>
  </div>
</PageActionBar>`,
      previewClassName: 'block p-0',
      render: (
        <PageActionBar className="static">
          <div className="flex items-center gap-2">
            <nav className="flex items-center gap-1 text-base font-semibold">
              <span className="text-muted-foreground">Reports</span>
              <span className="text-muted-foreground px-0.5 select-none">/</span>
              <span className="text-foreground">Quarterly report</span>
            </nav>
            <Badge variant="muted">Draft</Badge>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="xl">
              Share
            </Button>
            <Button size="xl">Publish</Button>
          </div>
        </PageActionBar>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Height', 'topbar token (h-topbar)'],
      ['Horizontal padding', '24px (px-6)'],
      ['Position', 'sticky to the top of the scroll container'],
    ],
  },
  props: [
    {
      component: 'PageActionBar',
      props: [
        {
          prop: 'children',
          type: 'ReactNode',
          description: 'Typically two groups; the bar uses justify-between.',
        },
        {
          prop: '...props',
          type: 'React.HTMLAttributes<HTMLDivElement>',
        },
      ],
    },
  ],
  accessibility: [
    'A layout container only; give buttons inside their own labels.',
    'Keep the bar to one row; it does not wrap on narrow viewports.',
  ],
};
