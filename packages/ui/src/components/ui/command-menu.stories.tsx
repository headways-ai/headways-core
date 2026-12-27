import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Paperclip, Plug, Sparkles, Bot, BookOpen, FileText, Image, Database } from 'lucide-react';

import { CommandMenu, CommandMenuPopover, type CommandMenuGroup } from './command-menu';
import { Badge } from './badge';
import { Button } from './button';

// Story-local copy of the canonical Skill glyph (apps/web/app/ui/icons.tsx
// SparkIcon) — packages/ui can't import app code, and skills must not render
// as lucide Sparkles anywhere.
function SparkIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M8 2v3M8 11v3M2 8h3M11 8h3M3.7 3.7l2.1 2.1M10.2 10.2l2.1 2.1M3.7 12.3l2.1-2.1M10.2 5.8l2.1-2.1" />
    </svg>
  );
}

const meta = {
  title: 'Overlay/CommandMenu',
  component: CommandMenu,
  parameters: { layout: 'padded' },
} satisfies Meta<typeof CommandMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const groups: CommandMenuGroup[] = [
  {
    heading: 'Attach',
    items: [
      { id: 'file', label: 'Upload a file', icon: <FileText />, hint: '⌘U' },
      { id: 'image', label: 'Add an image', icon: <Image />, keywords: ['photo', 'screenshot'] },
    ],
  },
  {
    heading: 'Connectors',
    items: [
      { id: 'connectors', label: 'Connectors', icon: <Plug />, hasSubmenu: true },
      { id: 'databases', label: 'Databases', icon: <Database />, hasSubmenu: true },
    ],
  },
  {
    heading: 'Build with',
    items: [
      { id: 'skills', label: 'Skills', icon: <SparkIcon />, hint: '/', keywords: ['command'] },
      { id: 'agents', label: 'Agents', icon: <Bot />, hint: '@', keywords: ['people', 'mention'] },
      {
        id: 'knowledge',
        label: 'Knowledge',
        icon: <BookOpen />,
        trailing: (
          <Badge variant="muted" size="sm">
            12
          </Badge>
        ),
      },
      { id: 'soon', label: 'Workflows (soon)', icon: <Sparkles />, disabled: true },
    ],
  },
];

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--background-overlay)] shadow-[var(--shadow-lg)]">
      {children}
    </div>
  );
}

export const Default: Story = {
  render: () => (
    <Frame>
      <CommandMenu items={groups} onSelect={(item) => console.log('select', item.id)} />
    </Frame>
  ),
};

export const WithIconsAndChevrons: Story = {
  render: () => (
    <Frame>
      <CommandMenu
        items={groups}
        searchable={false}
        onSelect={(item) => console.log('select', item.id)}
        onSubmenu={(item) => console.log('submenu', item.id)}
        footer={
          <button className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-[length:var(--text-sm)] text-[var(--foreground-light)] hover:bg-[var(--background-overlay-hover)]">
            <Plug className="size-4" />
            Connect more
          </button>
        }
      />
    </Frame>
  ),
};

export const EmptyState: Story = {
  render: () => (
    <Frame>
      <CommandMenu
        items={groups}
        value="zzz-nothing-here"
        onValueChange={() => {}}
        onSelect={() => {}}
      />
    </Frame>
  ),
};

export const AnchoredPopover: Story = {
  render: () => (
    <CommandMenuPopover
      items={groups}
      placeholder="Add to task…"
      trigger={
        <Button variant="ghost" size="icon-sm" aria-label="Add">
          <Paperclip className="size-4" />
        </Button>
      }
      onSelect={(item) => console.log('select', item.id)}
      onSubmenu={(item) => console.log('submenu', item.id)}
    />
  ),
};

const manyFiles: CommandMenuGroup[] = [
  {
    heading: 'Files',
    items: Array.from({ length: 8 }, (_, i) => ({
      id: `file-${i}`,
      label: `report-q${i + 1}.md`,
      icon: <FileText />,
    })),
  },
];

export const Truncated: Story = {
  render: () => (
    <Frame>
      <CommandMenu
        items={manyFiles}
        maxItemsPerGroup={5}
        onSelect={(item) => console.log('select', item.id)}
      />
    </Frame>
  ),
};
