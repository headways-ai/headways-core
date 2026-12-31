import {
  MetricCard,
  MetricCardContent,
  MetricCardDifferential,
  MetricCardHeader,
  MetricCardLabel,
  MetricCardSparkline,
  MetricCardValue,
} from '@repo/ui/metric-card';
import type { ComponentDoc } from '../types';

const trendUp = Array.from({ length: 24 }).map((_, i) => ({
  t: i,
  v: 100 + Math.round(Math.sin(i / 3) * 12) + i * 2,
}));
const trendDown = Array.from({ length: 24 }).map((_, i) => ({
  t: i,
  v: 200 - Math.round(Math.sin(i / 3) * 12) - i * 1.5,
}));

export const doc: ComponentDoc = {
  slug: 'metric-card',
  name: 'Metric Card',
  lead: 'Dashboard stat tile: label, large value, change differential and an optional sparkline.',
  importStatement: `import {
  MetricCard,
  MetricCardHeader,
  MetricCardLabel,
  MetricCardContent,
  MetricCardValue,
  MetricCardDifferential,
  MetricCardSparkline,
} from '@repo/ui/metric-card';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<MetricCard>
  <MetricCardHeader>
    <MetricCardLabel>Active users</MetricCardLabel>
  </MetricCardHeader>
  <MetricCardContent>
    <MetricCardValue>12,481</MetricCardValue>
    <MetricCardDifferential variant="positive">+8.2%</MetricCardDifferential>
  </MetricCardContent>
  <MetricCardSparkline data={trend} dataKey="v" />
</MetricCard>`,
      render: (
        <MetricCard className="w-72">
          <MetricCardHeader>
            <MetricCardLabel>Active users</MetricCardLabel>
          </MetricCardHeader>
          <MetricCardContent>
            <MetricCardValue>12,481</MetricCardValue>
            <MetricCardDifferential variant="positive">+8.2%</MetricCardDifferential>
          </MetricCardContent>
          <MetricCardSparkline data={trendUp} dataKey="v" />
        </MetricCard>
      ),
    },
    {
      id: 'negative',
      title: 'Negative trend',
      whenToUse: 'Differential variants color the change: positive, negative or default (neutral).',
      code: `<MetricCardDifferential variant="negative">-3.4%</MetricCardDifferential>`,
      render: (
        <MetricCard className="w-72">
          <MetricCardHeader>
            <MetricCardLabel>Error rate</MetricCardLabel>
          </MetricCardHeader>
          <MetricCardContent>
            <MetricCardValue>1.8%</MetricCardValue>
            <MetricCardDifferential variant="negative">-3.4%</MetricCardDifferential>
          </MetricCardContent>
          <MetricCardSparkline data={trendDown} dataKey="v" />
        </MetricCard>
      ),
    },
    {
      id: 'loading',
      title: 'Loading',
      code: `<MetricCard isLoading>...</MetricCard>`,
      render: (
        <MetricCard isLoading className="w-72">
          <MetricCardHeader>
            <MetricCardLabel>Active users</MetricCardLabel>
          </MetricCardHeader>
          <MetricCardContent>
            <MetricCardValue>12,481</MetricCardValue>
          </MetricCardContent>
        </MetricCard>
      ),
    },
  ],
  props: [
    {
      component: 'MetricCard',
      props: [
        {
          prop: 'isLoading',
          type: 'boolean',
          default: 'false',
          description: 'Renders skeleton placeholders over the slots.',
        },
      ],
    },
    {
      component: 'MetricCardHeader',
      props: [
        { prop: 'href', type: 'string', description: 'Makes the header a link with hover arrow.' },
      ],
    },
    {
      component: 'MetricCardLabel',
      props: [
        { prop: 'tooltip', type: 'ReactNode', description: 'Info tooltip next to the label.' },
      ],
    },
    {
      component: 'MetricCardDifferential',
      props: [
        {
          prop: 'variant',
          type: "'positive' | 'negative' | 'default'",
          default: "'default'",
          description: 'Color of the change indicator.',
        },
      ],
    },
    {
      component: 'MetricCardSparkline',
      props: [
        { prop: 'data', type: 'Array<Record<string, number | string>>', description: 'Required.' },
        { prop: 'dataKey', type: 'string', description: 'Key plotted on the sparkline. Required.' },
        { prop: 'color', type: 'string', description: 'Line color; defaults to the brand token.' },
        { prop: 'height', type: 'number', default: '48' },
        {
          prop: 'animate',
          type: 'boolean',
          default: 'false',
          description: 'Opt in to the draw-on animation.',
        },
      ],
    },
  ],
  accessibility: [
    'The value and differential are plain text, readable by screen readers.',
    'Sparklines are decorative; the differential carries the trend information.',
  ],
};
