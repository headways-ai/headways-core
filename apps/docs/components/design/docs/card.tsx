import {
  Card,
  CardAction,
  CardContent,
  CardSubtitle,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@repo/ui/card';
import { Button } from '@repo/ui/button';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'card',
  name: 'Card',
  lead: 'Bordered surface that groups related content. Composes from header, content and footer slots. By default the header holds only the title (plus an optional action); supporting copy lives in CardContent. CardSubtitle is opt-in — use it only when a header subtitle is explicitly wanted.',
  importStatement: `import {
  Card,
  CardHeader,
  CardTitle,
  CardSubtitle,
  CardAction,
  CardContent,
  CardFooter,
} from '@repo/ui/card';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      whenToUse: 'The header carries the title; supporting copy goes in CardContent.',
      code: `<Card className="w-80">
  <CardHeader>
    <CardTitle>Weekly summary</CardTitle>
  </CardHeader>
  <CardContent>
    <p>12 documents updated, 3 new members joined.</p>
  </CardContent>
  <CardFooter>
    <Button variant="outline" size="sm">View report</Button>
  </CardFooter>
</Card>`,
      render: (
        <Card className="w-80">
          <CardHeader>
            <CardTitle>Weekly summary</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">12 documents updated, 3 new members joined.</p>
          </CardContent>
          <CardFooter>
            <Button variant="outline" size="sm">
              View report
            </Button>
          </CardFooter>
        </Card>
      ),
    },
    {
      id: 'with-subtitle',
      title: 'With subtitle (opt-in)',
      whenToUse:
        'Opt-in only. CardSubtitle adds a muted line under the title — reach for it solely when a header subtitle is explicitly wanted; otherwise keep supporting copy in CardContent. Never combine it with a CardAction.',
      code: `<Card className="w-80">
  <CardHeader>
    <CardTitle>Weekly summary</CardTitle>
    <CardSubtitle>What changed across your workspaces.</CardSubtitle>
  </CardHeader>
  <CardContent>
    <p>12 documents updated, 3 new members joined.</p>
  </CardContent>
</Card>`,
      render: (
        <Card className="w-80">
          <CardHeader>
            <CardTitle>Weekly summary</CardTitle>
            <CardSubtitle>What changed across your workspaces.</CardSubtitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">12 documents updated, 3 new members joined.</p>
          </CardContent>
        </Card>
      ),
    },
    {
      id: 'with-action',
      title: 'With header action',
      whenToUse:
        'CardAction pins a control to the top-right corner of the header row. Keep the header to title and action only; put supporting copy in CardContent.',
      code: `<Card className="w-80">
  <CardHeader>
    <CardTitle>API keys</CardTitle>
    <CardAction>
      <Button size="sm">New key</Button>
    </CardAction>
  </CardHeader>
  <CardContent className="space-y-1">
    <CardSubtitle>Manage programmatic access.</CardSubtitle>
    <p>2 active keys.</p>
  </CardContent>
</Card>`,
      render: (
        <Card className="w-80">
          <CardHeader>
            <CardTitle>API keys</CardTitle>
            <CardAction>
              <Button size="sm">New key</Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-1">
            <CardSubtitle>Manage programmatic access.</CardSubtitle>
            <p className="text-sm">2 active keys.</p>
          </CardContent>
        </Card>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Radius', 'rounded-xl'],
      ['Vertical padding', '24px (py-6)'],
      ['Slot horizontal padding', '24px (px-6)'],
      ['Slot gap', '16px (gap-4)'],
    ],
  },
  props: [
    {
      component: 'Card (and slots)',
      props: [
        {
          prop: '...props',
          type: "React.ComponentProps<'div'>",
          description:
            'Card, CardHeader, CardTitle, CardSubtitle, CardAction, CardContent and CardFooter are all styled divs; every native prop passes through.',
        },
      ],
    },
  ],
  accessibility: [
    'Cards are generic containers; add headings inside CardTitle for document structure.',
    'When a whole card is clickable, wrap it in a link and keep interactive children out of it.',
  ],
};
