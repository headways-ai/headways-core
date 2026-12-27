import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { ActionBar } from './action-bar';

const meta: Meta<typeof ActionBar> = {
  title: 'Layout/ActionBar',
  component: ActionBar,
};

export default meta;
type Story = StoryObj<typeof ActionBar>;

const PanelToggleIcon = () => (
  <svg
    width={18}
    height={18}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.75}
  >
    <rect x="3" y="4" width="18" height="16" rx="2" strokeLinejoin="round" />
    <line x1="9" y1="4" x2="9" y2="20" />
  </svg>
);

export const Default: Story = {
  render: () => (
    <ActionBar>
      <h1 className="flex items-baseline gap-2 text-base font-semibold">
        <span className="text-foreground truncate">Workspace</span>
        <span className="text-foreground-lighter truncate text-xs font-normal">
          12 active, 4 done
        </span>
      </h1>
    </ActionBar>
  ),
};

export const WithLeadingAndActions: Story = {
  render: () => (
    <ActionBar
      leading={
        <button
          type="button"
          className="text-foreground-light hover:bg-overlay-hover hover:text-foreground rounded-md p-1.5 transition-colors"
          aria-label="Collapse sidebar"
        >
          <PanelToggleIcon />
        </button>
      }
      actions={
        <>
          <button
            type="button"
            className="border-default bg-surface-100 text-foreground hover:bg-surface-200 rounded-md border px-4 py-1.5 text-[13px] transition-all"
          >
            Secondary
          </button>
          <button
            type="button"
            className="bg-brand text-brand-200 rounded-md px-4 py-1.5 text-[13px] font-semibold"
          >
            Primary
          </button>
        </>
      }
    >
      <h1 className="text-base font-semibold">Page title</h1>
    </ActionBar>
  ),
};

// Docs-shell shape: section tabs in the main zone, auth action on the right.
export const SectionTabs: Story = {
  render: () => (
    <ActionBar
      leading={
        <button
          type="button"
          className="text-foreground-light hover:bg-overlay-hover hover:text-foreground rounded-md p-1.5 transition-colors"
          aria-label="Collapse sidebar"
        >
          <PanelToggleIcon />
        </button>
      }
      actions={
        <a
          href="/login"
          className="border-default bg-surface-100 text-foreground hover:bg-surface-200 rounded-md border px-4 py-1.5 text-[13px] no-underline transition-all"
        >
          Log in
        </a>
      }
    >
      <nav className="flex items-center gap-1">
        {['Platform', 'Design System', 'Wiki'].map((label, i) => (
          <a
            key={label}
            href="#"
            className={`rounded-md px-3 py-1.5 text-sm font-semibold no-underline transition-colors ${
              i === 0 ? 'text-foreground' : 'text-foreground-lighter hover:text-foreground'
            }`}
          >
            {label}
          </a>
        ))}
      </nav>
    </ActionBar>
  ),
};
