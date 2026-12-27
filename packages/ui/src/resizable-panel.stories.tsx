import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { PanelResizeHandle, useResizablePanel } from './resizable-panel';

const meta: Meta<typeof PanelResizeHandle> = {
  title: 'Layout/PanelResizeHandle',
  component: PanelResizeHandle,
};

export default meta;
type Story = StoryObj<typeof PanelResizeHandle>;

function SidebarDemo() {
  const { containerRef, width, dragging, handleProps } = useResizablePanel({
    storageKey: 'storybook:resize-sidebar',
    min: 180,
    max: 420,
    defaultWidth: 240,
    side: 'right',
  });
  return (
    <div className="bg-background flex h-80 w-[640px] border">
      <aside ref={containerRef} className="relative shrink-0" style={{ width }}>
        <div className="border-default h-full border-r p-4 text-sm">
          Left column. Hover or focus its right border, then drag or use the arrow keys.
        </div>
        <PanelResizeHandle
          handleProps={handleProps}
          side="right"
          label="Resize sidebar"
          dragging={dragging}
        />
      </aside>
      <main className="flex-1 p-4 text-sm">Content</main>
    </div>
  );
}

function CardPanelDemo() {
  const { containerRef, width, dragging, handleProps } = useResizablePanel<HTMLDivElement>({
    storageKey: 'storybook:resize-card',
    min: 280,
    max: 560,
    defaultWidth: 360,
    side: 'left',
  });
  return (
    <div className="bg-background flex h-80 w-[800px] gap-6 p-4">
      <main className="flex-1 text-sm">Content</main>
      <div ref={containerRef} className="relative shrink-0 overflow-hidden" style={{ width }}>
        <PanelResizeHandle
          handleProps={handleProps}
          side="left"
          label="Resize panel"
          dragging={dragging}
          inset="inside"
        />
        <div className="border-default bg-surface-100 h-full rounded-lg border p-4 text-sm">
          Right card panel. The handle sits inside the clipped container, on the card&apos;s left
          border.
        </div>
      </div>
    </div>
  );
}

/** A column whose border is shared with the page, such as the knowledge base tree. */
export const Sidebar: Story = { render: () => <SidebarDemo /> };

/** A rounded, clipped card panel, such as the workstream workspace and file preview. */
export const CardPanel: Story = { render: () => <CardPanelDemo /> };
