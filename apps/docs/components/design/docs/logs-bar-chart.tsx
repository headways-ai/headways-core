import { LogsBarChart } from '@repo/ui/logs-bar-chart';
import type { ComponentDoc } from '../types';

const data = Array.from({ length: 24 }).map((_, i) => ({
  timestamp: `2026-06-11T${String(i).padStart(2, '0')}:00:00Z`,
  ok_count: 40 + Math.round(Math.sin(i / 3) * 18) + (i % 5) * 4,
  error_count: i % 7 === 0 ? 9 : i % 3 === 0 ? 3 : 0,
  warning_count: i % 4 === 0 ? 5 : 1,
}));

export const doc: ComponentDoc = {
  slug: 'logs-bar-chart',
  name: 'Logs Bar Chart',
  lead: 'Stacked status histogram for log volume over time: ok, warning and error counts per bucket with fixed semantic colors.',
  importStatement: "import { LogsBarChart, type LogsDataPoint } from '@repo/ui/logs-bar-chart';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `const data: LogsDataPoint[] = [
  { timestamp: '2026-06-11T00:00:00Z', ok_count: 42, error_count: 0, warning_count: 1 },
  // ...one entry per time bucket
];

<LogsBarChart data={data} />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto w-full max-w-lg">
          <LogsBarChart data={data} />
        </div>
      ),
    },
    {
      id: 'loading',
      title: 'Loading',
      code: `<LogsBarChart data={[]} isLoading />`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto w-full max-w-lg">
          <LogsBarChart data={[]} isLoading />
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'LogsBarChart',
      props: [
        {
          prop: 'data',
          type: 'LogsDataPoint[] ({ timestamp, ok_count, error_count, warning_count })',
          description: 'One entry per time bucket. Required.',
        },
        { prop: 'height', type: 'number', description: 'Chart height in px.' },
        { prop: 'isLoading', type: 'boolean', default: 'false' },
        { prop: 'showTimestamps', type: 'boolean', description: 'Render axis timestamps.' },
        { prop: 'className', type: 'string' },
      ],
    },
  ],
  accessibility: [
    'Status colors are fixed semantic tokens (ok, warning, error) consistent across themes.',
    'Summarize notable spikes in text near the chart for screen reader users.',
  ],
};
