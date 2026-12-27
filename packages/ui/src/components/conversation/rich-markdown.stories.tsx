import type { Meta, StoryObj } from '@storybook/react';

import { RichMarkdown } from './rich-markdown';

const meta = {
  title: 'Conversation/RichMarkdown',
  component: RichMarkdown,
  parameters: { layout: 'padded' },
} satisfies Meta<typeof RichMarkdown>;

export default meta;
type Story = StoryObj<typeof meta>;

// Mirror the production callsites in ConversationPane so the visual baselines
// represent shipped output.
const PROSE = 'prose prose-base max-w-none break-words';

const KITCHEN_SINK = `# Heading one

A paragraph with **bold**, _italic_, \`inline code\`, and a [link](https://headways.ai).

## Lists

- First item
- Second item
  - Nested item
- Third item

1. Step one
2. Step two
3. Step three

## A table

| Connector | Action | Status |
| --- | --- | --- |
| Google Drive | files.list | done |
| Notion | pages.search | running |
| Slack | chat.post | failed |

## A code block

\`\`\`ts
export function greet(name: string): string {
  return \`Hello, \${name}\`;
}
\`\`\`

> A blockquote that Phase 1 promotes to a first-class Callout.
`;

export const KitchenSink: Story = {
  args: { source: KITCHEN_SINK, className: PROSE },
};

export const Streaming: Story = {
  args: {
    streaming: true,
    source: 'The agent is still writing this answer and the markdown is incomp',
    className: PROSE,
  },
};

export const TableOnly: Story = {
  args: {
    source: `| Metric | Value |\n| --- | --- |\n| Runs today | 42 |\n| Success rate | 96% |`,
    className: PROSE,
  },
};

export const MentionPills: Story = {
  args: {
    source:
      'Done. @[Jane Doe](user:u1) please review the artifact — @[Bob Smith](user:u2) is CC’d.',
    className: PROSE,
    resolveMention: (id: string) =>
      id === 'u1'
        ? { name: 'Jane Doe', image: null }
        : id === 'u2'
          ? { name: 'Bob Smith', image: 'https://i.pravatar.cc/40?img=12' }
          : null,
  },
};

const FILE_LINKS_RESOLVER = (path: string) =>
  path === 'report.md' ||
  path === 'Drafts/spec.md' ||
  path === 'knowledge/engineering/acme-notes.md'
    ? { id: path }
    : null;

export const FileLinks: Story = {
  args: {
    className: PROSE,
    source: [
      'Wrote the spec: [the spec](ws:Drafts/spec.md).',
      'The KB page [Acme notes](ws:knowledge/engineering/acme-notes.md) has context.',
      'A stale link: [gone](ws:deleted.md).',
      'It is also at `report.md`, saved to report.md, and mirrored in `Drafts/spec.md`.',
    ].join('\n\n'),
    resolveFileTarget: FILE_LINKS_RESOLVER,
    onOpenFileTarget: () => {},
  },
};
