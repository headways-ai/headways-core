import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { SidebarShell, SidebarShellToggle } from './sidebar-shell';
import { PageSidebar } from './page-sidebar';

const meta: Meta<typeof SidebarShell> = {
  title: 'Layout/SidebarShell',
  component: SidebarShell,
};

export default meta;
type Story = StoryObj<typeof SidebarShell>;

const sections = [
  {
    title: 'Workspace',
    items: [
      { label: 'Overview', href: '/overview' },
      { label: 'Projects', href: '/projects' },
      { label: 'Members', href: '/members' },
    ],
  },
  {
    title: 'Build',
    items: [
      { label: 'Tasks', href: '/tasks' },
      { label: 'Agents', href: '/agents' },
    ],
  },
];

function DemoSidebar() {
  return (
    <PageSidebar
      className="w-full"
      sections={sections}
      currentPath="/overview"
      surfaceClassName="bg-surface-100"
      headerSlot={<span className="text-foreground ml-2 text-sm font-semibold">Logo cell</span>}
      collapseToggle={<SidebarShellToggle />}
    />
  );
}

function DemoContent() {
  return (
    <div className="border-default bg-surface-100 h-topbar flex shrink-0 items-center border-b px-6">
      <span className="text-foreground text-base font-semibold">Page title</span>
    </div>
  );
}

// Pinned open: sidebar in flow, toggle right-aligned in the header cell.
export const PinnedOpen: Story = {
  render: () => (
    <div style={{ height: 480 }}>
      <SidebarShell
        cookieName="sb-shell-story"
        initialCollapsed={false}
        sidebar={<DemoSidebar />}
        className="h-full"
      >
        <DemoContent />
      </SidebarShell>
    </div>
  ),
};

// Collapsed: zero-width sidebar, content takes the full row. The hover
// strip and off-screen overlay are present but invisible by design, so
// the snapshot is deterministic.
export const Collapsed: Story = {
  render: () => (
    <div style={{ height: 480 }}>
      <SidebarShell
        cookieName="sb-shell-story"
        initialCollapsed
        sidebar={<DemoSidebar />}
        className="h-full"
      >
        <DemoContent />
      </SidebarShell>
    </div>
  ),
};

// Hover-peek walkthrough: depends on pointer hover over the viewport's left
// edge, so it is excluded from visual snapshots.
export const CollapsedPeekHint: Story = {
  tags: ['no-snapshot'],
  render: () => (
    <div style={{ height: 480 }}>
      <SidebarShell
        cookieName="sb-shell-story"
        initialCollapsed
        sidebar={<DemoSidebar />}
        className="h-full"
      >
        <DemoContent />
        <p className="text-foreground-lighter p-6 text-sm">
          Hover the far-left edge of the viewport (or Tab to the hidden edge control) to peek the
          sidebar as an overlay. Click the toggle in its header cell to pin it open. Escape closes
          the peek.
        </p>
      </SidebarShell>
    </div>
  ),
};
