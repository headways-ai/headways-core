import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

/* ────────────────────────────────────────────────────────────────────────────
 * Local re-implementation of the apps/web HangingTag for Storybook.
 *
 * apps/web is a React Router app without its own Storybook setup, and
 * importing across the app boundary into a @repo/ui story breaks the
 * monorepo's package isolation. The actual component lives at
 * apps/web/app/components/skills/HangingTag.tsx and shares this exact visual
 * recipe. Changes here must mirror that file.
 *
 * Differences vs. the real component (intentional for visual QA):
 * - Menu renders inline (no portal) so layout/centered keeps it in frame.
 * - `forceMenuOpen` prop replaces document-bound click handlers.
 * ────────────────────────────────────────────────────────────────────────── */

import { useState } from 'react';

type HangingTagAction = 'show-diff' | 'revert';

type HangingTagProps = {
  forceMenuOpen?: boolean;
  hovered?: boolean;
  onAction?: (action: HangingTagAction) => void;
};

function HangingTag({ forceMenuOpen = false, hovered = false, onAction }: HangingTagProps) {
  const [menuOpen, setMenuOpen] = useState(forceMenuOpen);
  const isOpen = forceMenuOpen || menuOpen;

  return (
    <div className="relative inline-block" style={{ pointerEvents: 'auto' }}>
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label="Accepted change actions"
        data-hovered={hovered ? 'true' : undefined}
        className={
          'border-default bg-card text-foreground text-2xs flex h-5 items-center gap-1 rounded-sm border px-1.5 font-semibold shadow-sm ' +
          (hovered ? 'bg-overlay-hover' : 'hover:bg-overlay-hover')
        }
      >
        <span
          aria-hidden="true"
          className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--brand-default)]"
        />
        AI
      </button>
      {isOpen ? (
        <div
          role="menu"
          style={{ position: 'absolute', top: 24, left: 0, zIndex: 60 }}
          className="border-default bg-overlay text-foreground min-w-[140px] rounded-md border py-1 shadow-md"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => onAction?.('show-diff')}
            className="hover:bg-overlay-hover block w-full px-3 py-1.5 text-left text-xs"
          >
            Show diff
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => onAction?.('revert')}
            className="hover:bg-overlay-hover text-destructive-default block w-full px-3 py-1.5 text-left text-xs"
          >
            Revert
          </button>
        </div>
      ) : null}
    </div>
  );
}

const meta = {
  title: 'Skills/HangingTag',
  component: HangingTag,
  parameters: { layout: 'centered' },
  decorators: [
    (Story) => (
      <div style={{ padding: 48, minWidth: 240, minHeight: 120 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof HangingTag>;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

export const Default: Story = {
  args: { onAction: noop },
};

export const Hover: Story = {
  args: { hovered: true, onAction: noop },
};

export const WithMenuOpen: Story = {
  args: { forceMenuOpen: true, onAction: noop },
};
