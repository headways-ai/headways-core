import { LineChartCard } from '@repo/ui/line-chart';
import type { ComponentDoc } from '../types';

const data = [
  { name: 'Jan', active: 420 },
  { name: 'Feb', active: 480 },
  { name: 'Mar', active: 460 },
  { name: 'Apr', active: 560 },
  { name: 'May', active: 640 },
  { name: 'Jun', active: 720 },
];

const config = {
  active: { label: 'Active users', color: 'var(--brand-default)' },
};

export const doc: ComponentDoc = {
  slug: 'line-chart',
  name: 'Line Chart',
  lead: 'Card-wrapped line chart for trends over time, built on recharts with theme-token colors. Includes a gradient area fill by default, with optional dots.',
  importStatement: `import { LineChartCard } from '@repo/ui/line-chart';
import type { ChartConfig } from '@repo/ui/chart';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `const config: ChartConfig = {
  active: { label: 'Active users', color: 'var(--brand-default)' },
};

<LineChartCard data={data} dataKey="active" config={config} title="Active users" />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto w-full max-w-lg">
          <LineChartCard data={data} dataKey="active" config={config} title="Active users" />
        </div>
      ),
    },
    {
      id: 'no-fill',
      title: 'No fill',
      whenToUse:
        'Pass showArea={false} for a plain line — useful for multi-series charts where overlapping fills get muddy.',
      code: `<LineChartCard data={data} dataKey="active" config={config} title="Active users" showArea={false} />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto w-full max-w-lg">
          <LineChartCard
            data={data}
            dataKey="active"
            config={config}
            title="Active users"
            showArea={false}
          />
        </div>
      ),
    },
    {
      id: 'dots',
      title: 'With dots',
      code: `<LineChartCard data={data} dataKey="active" config={config} title="Active users" showDots />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto w-full max-w-lg">
          <LineChartCard
            data={data}
            dataKey="active"
            config={config}
            title="Active users"
            showDots
          />
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'LineChartCard',
      props: [
        { prop: 'data', type: 'DataPoint[]', description: 'Required.' },
        {
          prop: 'dataKey',
          type: 'string | string[]',
          description: 'Series key(s) to plot as lines. Required.',
        },
        {
          prop: 'config',
          type: 'ChartConfig',
          description: 'Label and color per series. Required.',
        },
        { prop: 'title / metric / action / footer', type: 'ReactNode', description: 'Card slots.' },
        { prop: 'categoryKey', type: 'string', default: "'name'" },
        {
          prop: 'showArea',
          type: 'boolean',
          default: 'true',
          description: 'Gradient fill under the line. Pass false for a plain line.',
        },
        { prop: 'showDots', type: 'boolean', default: 'false' },
        { prop: 'showGrid', type: 'boolean', default: 'false' },
        { prop: 'showXAxis / showYAxis', type: 'boolean', default: 'true' },
        { prop: 'height', type: 'number', default: '224' },
        { prop: 'isLoading / isDisabled / isEmpty', type: 'boolean', default: 'false' },
        { prop: 'emptyMessage', type: 'string' },
        { prop: 'syncId', type: 'string' },
      ],
    },
  ],
  accessibility: [
    'Provide the takeaway as text (title or metric); the plot is decorative for screen readers.',
    'Series colors come from theme tokens so both themes stay legible.',
  ],
};
