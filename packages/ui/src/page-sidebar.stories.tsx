import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { PageSidebar, PageSidebarCollapsedHint } from './page-sidebar';

const meta: Meta<typeof PageSidebar> = {
  title: 'Layout/PageSidebar',
  component: PageSidebar,
};

export default meta;
type Story = StoryObj<typeof PageSidebar>;

const sections = [
  {
    title: 'Workspace',
    items: [
      { label: 'Overview', href: '/overview' },
      { label: 'Projects', href: '/projects', badge: 'NEW', badgeVariant: 'new' as const },
      { label: 'Members', href: '/members', count: 0 },
    ],
  },
  {
    title: 'Build',
    items: [
      { label: 'Tasks', href: '/tasks', count: 4 },
      { label: 'Agents', href: '/agents', badge: 'BETA', badgeVariant: 'beta' as const },
      { label: 'API Reference', href: 'https://example.com', external: true },
    ],
  },
];

export const Default: Story = {
  render: () => (
    <div style={{ height: 480 }}>
      <PageSidebar title="Northstar Design" sections={sections} currentPath="/overview" />
    </div>
  ),
};

export const Collapsible: Story = {
  render: () => (
    <div style={{ height: 480 }}>
      <PageSidebar title="Collapsible" sections={sections} collapsible currentPath="/overview" />
    </div>
  ),
};

export const Collapsed: Story = {
  render: () => (
    <div style={{ height: 480, display: 'flex' }}>
      <PageSidebarCollapsedHint onExpand={() => {}} />
    </div>
  ),
};

// Extended-port shape: per-item icons + footerSlot + dividerBefore. The
// Headways app shell uses this — the icon set + footer ride on slots that
// the reference port lacks.
const HomeIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} {...p}>
    <path d="M3 11l9-8 9 8v9a2 2 0 01-2 2h-3v-7H8v7H5a2 2 0 01-2-2v-9z" />
  </svg>
);
const InboxIcon = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} {...p}>
    <path d="M3 13l3-9h12l3 9M3 13v6a2 2 0 002 2h14a2 2 0 002-2v-6M3 13h6a3 3 0 006 0h6" />
  </svg>
);

const extendedSections = [
  { items: [{ label: 'Home', href: '/home', icon: HomeIcon, end: true }] },
  {
    title: 'Workspace',
    items: [
      { label: 'Tasks', href: '/tasks', icon: HomeIcon },
      { label: 'Inbox', href: '/inbox', icon: InboxIcon },
    ],
  },
  {
    title: 'Account',
    dividerBefore: true,
    items: [{ label: 'Profile', href: '/me', icon: HomeIcon }],
  },
];

export const WithIconsAndFooter: Story = {
  render: () => (
    <div style={{ height: 480, display: 'flex' }}>
      <PageSidebar
        sections={extendedSections}
        currentPath="/tasks"
        surfaceClassName="bg-surface-100"
        footerSlot={
          <div className="flex items-center gap-2 px-2 py-1 text-sm">
            <div className="bg-brand text-brand-200 text-2xs flex h-7 w-7 items-center justify-center rounded-full font-semibold">
              ES
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">Eric</div>
              <div className="text-foreground-muted truncate text-xs">eric@example.com</div>
            </div>
          </div>
        }
      />
    </div>
  ),
};

// Section title row with a right-aligned action (ml-auto), plus an empty
// section: no items renders the title row alone, with no stray list gap.
export const WithTitleAction: Story = {
  render: () => (
    <div style={{ height: 480, display: 'flex' }}>
      <PageSidebar
        currentPath="/tasks"
        surfaceClassName="bg-surface-100"
        sections={[
          ...extendedSections,
          {
            title: 'Recents',
            items: [],
            titleAction: (
              <button
                type="button"
                aria-label="New recent"
                className="text-foreground-lighter hover:bg-overlay-hover hover:text-foreground flex h-5 w-5 items-center justify-center rounded"
              >
                <svg
                  viewBox="0 0 16 16"
                  width={14}
                  height={14}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                  strokeLinecap="round"
                >
                  <path d="M8 3v10M3 8h10" />
                </svg>
              </button>
            ),
          },
        ]}
      />
    </div>
  ),
};

// Secondary-panel mode: a sub-area nav (e.g. super admin) slides in over
// the main nav while header/status/footer slots stay put. Both states are
// snapshotted; the slide itself animates on the `active` change.
const panelSections = [
  { items: [{ label: 'Back', href: '/home' }] },
  {
    title: 'Super admin',
    items: [
      { label: 'Organizations', href: '/super' },
      { label: 'New organization', href: '/super/orgs/new' },
    ],
  },
];

export const SecondaryPanel: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 16, height: 480 }}>
      <PageSidebar
        sections={sections}
        currentPath="/overview"
        secondaryPanel={{ active: false, sections: panelSections }}
      />
      <PageSidebar
        sections={sections}
        currentPath="/super"
        secondaryPanel={{ active: true, sections: panelSections }}
      />
    </div>
  ),
};

// Custom-content mode: the host supplies `children` for the scroll area
// (e.g. the docs site's recursive page tree) while the structural shell
// (surface, borders, h-topbar header cell) stays shared.
export const CustomContent: Story = {
  render: () => (
    <div style={{ height: 480, display: 'flex' }}>
      <PageSidebar
        contentClassName="px-4"
        headerSlot={<span className="text-foreground ml-2 text-sm font-semibold">Logo cell</span>}
      >
        <p className="text-foreground px-2 pt-2 pb-3 text-xs font-semibold tracking-[0.08em] uppercase">
          Wiki
        </p>
        <a
          href="#"
          className="bg-surface-200 text-foreground block truncate rounded-md px-2 py-1.5 text-sm no-underline"
        >
          Getting started
        </a>
        <a
          href="#"
          className="text-foreground-light hover:bg-surface-100 hover:text-foreground block truncate rounded-md px-2 py-1.5 text-sm no-underline"
        >
          Components
        </a>
      </PageSidebar>
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 16, height: 480 }}>
      <PageSidebar title="Default" sections={sections} currentPath="/overview" />
      <PageSidebar title="Collapsible" sections={sections} collapsible currentPath="/overview" />
      <PageSidebarCollapsedHint onExpand={() => {}} />
    </div>
  ),
};
