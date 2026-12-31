import { BarChartCard } from '@repo/ui/bar-chart';
import type { ComponentDoc } from '../types';

const data = [
  { name: 'Mon', visits: 120, signups: 28 },
  { name: 'Tue', visits: 220, signups: 41 },
  { name: 'Wed', visits: 180, signups: 32 },
  { name: 'Thu', visits: 260, signups: 55 },
  { name: 'Fri', visits: 310, signups: 62 },
  { name: 'Sat', visits: 200, signups: 39 },
  { name: 'Sun', visits: 150, signups: 24 },
];

const config = {
  visits: { label: 'Visits', color: 'var(--brand-default)' },
  signups: { label: 'Sign-ups', color: 'var(--warning-default)' },
};

export const doc: ComponentDoc = {
  slug: 'bar-chart',
  name: 'Bar Chart',
  lead: 'Card-wrapped bar chart for categorical comparisons, built on recharts with theme-token colors and built-in loading and empty states.',
  importStatement: `import { BarChartCard } from '@repo/ui/bar-chart';
import type { ChartConfig } from '@repo/ui/chart';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `const config: ChartConfig = {
  visits: { label: 'Visits', color: 'var(--brand-default)' },
};

<BarChartCard data={data} dataKey="visits" config={config} title="Daily visits" />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto w-full max-w-lg">
          <BarChartCard data={data} dataKey="visits" config={config} title="Daily visits" />
        </div>
      ),
    },
    {
      id: 'grouped',
      title: 'Grouped bars',
      whenToUse: 'Pass an array of dataKeys to compare series side by side.',
      code: `<BarChartCard
  data={data}
  dataKey={['visits', 'signups']}
  config={config}
  title="Visits vs sign-ups"
/>`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto w-full max-w-lg">
          <BarChartCard
            data={data}
            dataKey={['visits', 'signups']}
            config={config}
            title="Visits vs sign-ups"
          />
        </div>
      ),
    },
    {
      id: 'states',
      title: 'Loading and empty',
      code: `<BarChartCard data={[]} dataKey="visits" config={config} title="Loading" isLoading />
<BarChartCard data={[]} dataKey="visits" config={config} title="Empty" emptyMessage="No data yet" />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
          <BarChartCard data={[]} dataKey="visits" config={config} title="Loading" isLoading />
          <BarChartCard
            data={[]}
            dataKey="visits"
            config={config}
            title="Empty"
            emptyMessage="No data yet"
          />
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'BarChartCard',
      props: [
        { prop: 'data', type: 'DataPoint[]', description: 'Required.' },
        {
          prop: 'dataKey',
          type: 'string | string[]',
          description: 'Series key(s) to plot. Array renders grouped bars. Required.',
        },
        {
          prop: 'config',
          type: 'ChartConfig',
          description: 'Label and color per series; use theme token colors. Required.',
        },
        { prop: 'title / metric / action / footer', type: 'ReactNode', description: 'Card slots.' },
        {
          prop: 'categoryKey',
          type: 'string',
          default: "'name'",
          description: 'Category axis key.',
        },
        { prop: 'layout', type: "'horizontal' | 'vertical'", default: "'horizontal'" },
        { prop: 'height', type: 'number', default: '224' },
        { prop: 'showGrid', type: 'boolean', default: 'false' },
        { prop: 'showXAxis / showYAxis', type: 'boolean', default: 'true' },
        { prop: 'isLoading / isDisabled / isEmpty', type: 'boolean', default: 'false' },
        { prop: 'emptyMessage', type: 'string' },
        { prop: 'colorKey', type: 'string', description: 'Per-bar fill from a data point key.' },
        { prop: 'syncId', type: 'string', description: 'recharts syncId for linked tooltips.' },
      ],
    },
  ],
  accessibility: [
    'Provide the takeaway as text (title or metric); charts alone are not readable by screen readers.',
    'Series colors come from theme tokens so both themes stay legible.',
  ],
};
