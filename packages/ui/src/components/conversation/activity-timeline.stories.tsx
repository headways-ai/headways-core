import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { ActivityTimeline, type ActivityStepData } from './activity-timeline';

const meta = {
  title: 'Conversation/ActivityTimeline',
  component: ActivityTimeline,
  parameters: { layout: 'padded' },
  args: { steps: [] },
} satisfies Meta<typeof ActivityTimeline>;

export default meta;
type Story = StoryObj<typeof meta>;

const wrap = (steps: ActivityStepData[]) => ({
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline steps={steps} onSelectFile={() => {}} />
    </div>
  ),
});

export const AllDone: Story = wrap([
  { name: 'Read', target: 'app.tsx', status: 'done', count: 1, selectable: true },
  { name: 'Gmail · messages list', status: 'done', count: 1 },
  { name: 'Wrote', target: 'plan.md', status: 'done', count: 1, selectable: true },
]);

export const Mixed: Story = wrap([
  { name: 'Read', target: 'config.ts', status: 'done', count: 1, selectable: true },
  {
    name: 'Google Drive · files get',
    target: 'Q3-report.pdf',
    status: 'error',
    count: 1,
    detail:
      'connector error [HTTP_401]: The credential for Google Drive has expired. Ask the user to reconnect it, then retry.',
  },
  { name: 'Slack · post message', target: '#general', status: 'denied', count: 1 },
  { name: 'Wrote', target: 'MEMORY.md', status: 'memory', count: 1 },
]);

// Opens an error row so the expanded `<pre>` detail body + "Open {target}"
// button get a Chromatic baseline (no story rendered the expanded state).
// defaultExpanded so the group's rows are visible for the play to click into.
export const Expanded: Story = {
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline
        steps={[
          { name: 'Read', target: 'config.ts', status: 'done', count: 1, selectable: true },
          {
            name: 'Google Drive · files get',
            target: 'Q3-report.pdf',
            status: 'error',
            count: 1,
            selectable: true,
            detail:
              'connector error [HTTP_401]: The credential for Google Drive has expired. Ask the user to reconnect it, then retry.',
          },
          { name: 'Slack · post message', target: '#general', status: 'denied', count: 1 },
        ]}
        onSelectFile={() => {}}
        defaultExpanded
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const trigger = Array.from(
      canvasElement.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'),
    ).find((b) => b.textContent?.includes('Google Drive'));
    trigger?.click();
  },
};

export const Collapsed: Story = wrap([
  { name: 'Read', target: 'src/', status: 'done', count: 1 },
  { name: 'Gmail · messages get', status: 'done', count: 8 },
  { name: 'Edit', target: 'index.ts', status: 'done', count: 3, selectable: true },
]);

export const Streaming: Story = wrap([
  { name: 'Read', target: 'schema.prisma', status: 'done', count: 1, selectable: true },
  { name: 'Gmail · messages list', status: 'done', count: 1 },
  { name: 'Wrote', target: 'migration.sql', status: 'running', count: 1 },
]);

export const SingleStep: Story = wrap([
  { name: 'Read', target: 'README.md', status: 'done', count: 1, selectable: true },
]);

// Rows with captured input/output expand to the INPUT / RESULT panel.
export const WithDetail: Story = wrap([
  {
    name: 'Bash',
    target: 'pnpm test',
    status: 'done',
    count: 1,
    input: '{\n  "command": "pnpm --filter @repo/ui test"\n}',
    output: 'Test Files  8 passed (8)\n     Tests  64 passed (64)',
  },
  {
    name: 'Read',
    target: 'config.ts',
    status: 'done',
    count: 1,
    selectable: true,
    input: '{\n  "file_path": "apps/web/config.ts"\n}',
    output:
      'export const config = {\n  apiKey: "[REDACTED:credential]",\n  region: "us-east-1",\n};',
  },
  {
    name: 'Google Drive · files get',
    target: 'budget.xlsx',
    status: 'error',
    count: 1,
    input: '{\n  "fileId": "1aBcD..."\n}',
    detail: 'connector error [HTTP_403]: insufficient permissions on the requested file.',
  },
]);

// Same-name calls with distinct outputs (the Gmail-fetch case) — the burst that
// motivated collapsing.
const gmailBurst: ActivityStepData[] = Array.from({ length: 14 }, (_, i) => ({
  name: 'Headways Connectors · gmail messages get',
  status: 'done' as const,
  count: 1,
  input: `{\n  "id": "msg_${i + 1}"\n}`,
  output: `From: sender${i + 1}@example.com\nSubject: Re: proposal`,
}));

const mixedBurst: ActivityStepData[] = [
  { name: 'Read', target: 'package.json', status: 'done', count: 1, selectable: true },
  { name: 'Gmail · messages list', status: 'done', count: 1 },
  { name: 'Gmail · messages get', status: 'done', count: 12 },
  { name: 'Google Calendar · events list', status: 'done', count: 1 },
  { name: 'Notion · search', target: 'roadmap', status: 'done', count: 1 },
  { name: 'Slack · post message', target: '#design', status: 'denied', count: 1 },
  {
    name: 'Google Drive · files get',
    target: 'budget.xlsx',
    status: 'error',
    count: 1,
    detail: 'connector error [HTTP_403]: insufficient permissions on the requested file.',
  },
  { name: 'Wrote', target: 'summary.md', status: 'done', count: 1, selectable: true },
  { name: 'Wrote', target: 'MEMORY.md', status: 'memory', count: 1 },
];

export const GroupedCollapsed: Story = wrap(gmailBurst);

export const GroupedExpanded: Story = {
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline steps={gmailBurst} onSelectFile={() => {}} defaultExpanded />
    </div>
  ),
};

// A very long burst — the expanded list caps its height and scrolls in place.
const longBurst: ActivityStepData[] = Array.from({ length: 40 }, (_, i) => ({
  name: 'Headways Connectors · gmail messages get',
  status: 'done' as const,
  count: 1,
  input: `{\n  "id": "msg_${i + 1}"\n}`,
  output: `From: sender${i + 1}@example.com\nSubject: Re: proposal`,
}));

export const GroupedExpandedScrollable: Story = {
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline steps={longBurst} onSelectFile={() => {}} defaultExpanded />
    </div>
  ),
};

// Distinct names + error/denied/memory: the summary collapses to "N tool calls"
// and surfaces the burst's error status.
export const GroupedMixedStatus: Story = wrap(mixedBurst);

// defaultExpanded keeps the mixed-status rows visible — the glyph-per-status view
// this story exists to show.
export const ManySteps: Story = {
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline steps={mixedBurst} onSelectFile={() => {}} defaultExpanded />
    </div>
  ),
};

// An image tool result (a Read of a PNG) expands to a thumbnail. The runner
// surfaces the workspace path; the host resolves it to a URL. A data-URL SVG
// stands in here (Storybook has no blob store).
const thumbSrc =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160">' +
      '<rect width="240" height="160" fill="slategray"/>' +
      '<circle cx="120" cy="80" r="48" fill="white"/></svg>',
  );

export const WithImage: Story = {
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline
        steps={[
          {
            name: 'Read a file',
            target: 'chart.png',
            status: 'done',
            count: 1,
            image: { path: 'Drafts/chart.png', mimeType: 'image/png' },
          },
        ]}
        onLoadImage={async () => thumbSrc}
        onSelectFile={() => {}}
        defaultExpanded
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const trigger = Array.from(
      canvasElement.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'),
    ).find((b) => b.textContent?.includes('chart.png'));
    trigger?.click();
  },
};

// The transcript's burst row: the caller composes the summary, the fold drops its
// card chrome and draws plain rows — one row per burst, whatever its size.
export const LineBurst: Story = {
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline
        steps={[
          {
            name: 'Read a file',
            target: 'schema.prisma',
            status: 'done',
            count: 1,
            selectable: true,
          },
          { name: 'Run a command', target: 'rg cursor', status: 'done', count: 1 },
        ]}
        onSelectFile={() => {}}
        title="Read a file and ran a command"
        meta="2 steps"
        variant="line"
        plainRows
        grouped
      />
    </div>
  ),
};

export const LineBurstRunning: Story = {
  render: () => (
    <div className="max-w-md">
      <ActivityTimeline
        steps={[{ name: 'Run a command', target: 'rg cursor', status: 'running', count: 1 }]}
        onSelectFile={() => {}}
        title="Ran a command"
        status="running"
        variant="line"
        plainRows
        grouped
        defaultExpanded
      />
    </div>
  ),
};
