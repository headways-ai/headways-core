import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { AIShimmerButton } from '../ui/ai-shimmer-button';

/* ────────────────────────────────────────────────────────────────────────────
 * Visual-only story for the SelectionPopover affordance.
 *
 * The real component (apps/web/app/components/skills/SelectionPopover.tsx)
 * listens to `document.getSelection()` and portals an AIShimmerButton next to
 * the live selection rect. That behavior is not exercised here; this story
 * renders a fake selected phrase with a hand-positioned button alongside it,
 * purely for design QA of the visual relationship between the selection
 * tint and the shimmer affordance.
 * ────────────────────────────────────────────────────────────────────────── */

const SparkGlyph = (p: React.SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" {...p}>
    <path d="M8 1l1.6 4.4L14 7l-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.6L8 1z" />
  </svg>
);

function SelectionPopoverDemo() {
  return (
    <div
      className="bg-card border-default text-foreground rounded-md border p-4 leading-relaxed"
      style={{ width: 540, fontSize: 14 }}
    >
      <p>
        Lorem ipsum dolor sit amet, consectetur adipiscing elit. Praesent{' '}
        <span
          className="relative inline-block"
          style={{
            backgroundColor: 'var(--brand-200)',
            borderRadius: 2,
            padding: '0 2px',
          }}
        >
          accumsan iaculis erat
          {/* AIShimmerButton hangs to the right edge of the "selected" phrase,
              matching the live component's `rect.right + 8` placement. */}
          <span
            style={{
              position: 'absolute',
              top: -6,
              left: 'calc(100% + 8px)',
              zIndex: 1,
            }}
          >
            <AIShimmerButton aria-label="Open AI menu for selection">
              <SparkGlyph />
            </AIShimmerButton>
          </span>
        </span>{' '}
        in eros eleifend, eu sodales nibh vehicula. Suspendisse potenti.
      </p>
    </div>
  );
}

const meta = {
  title: 'Skills/SelectionPopover',
  component: SelectionPopoverDemo,
  parameters: { layout: 'centered' },
} satisfies Meta<typeof SelectionPopoverDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = {
  render: () => (
    <div className="dark bg-background p-8">
      <SelectionPopoverDemo />
    </div>
  ),
};
