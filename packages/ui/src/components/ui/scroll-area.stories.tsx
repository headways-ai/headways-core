import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { ScrollArea } from './scroll-area';

const meta = {
  title: 'UI/ScrollArea',
  component: ScrollArea,
} satisfies Meta<typeof ScrollArea>;

export default meta;
type Story = StoryObj<typeof meta>;

const items = Array.from({ length: 50 }).map((_, i) => `Item ${i + 1}`);

export const Default: Story = {
  render: () => (
    <ScrollArea style={{ height: 200, width: 240 }} className="rounded-md border p-3">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {items.map((it) => (
          <div key={it} style={{ fontSize: 13 }}>
            {it}
          </div>
        ))}
      </div>
    </ScrollArea>
  ),
};

export const Horizontal: Story = {
  render: () => (
    <ScrollArea
      orientation="horizontal"
      style={{ width: 320, height: 80 }}
      className="rounded-md border p-3"
    >
      <div style={{ display: 'flex', gap: 8, whiteSpace: 'nowrap' }}>
        {items.slice(0, 20).map((it) => (
          <div
            key={it}
            style={{ padding: '8px 12px', background: 'var(--muted)', borderRadius: 6 }}
          >
            {it}
          </div>
        ))}
      </div>
    </ScrollArea>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 16 }}>
      <ScrollArea style={{ height: 160, width: 200 }} className="rounded-md border p-3">
        <div>
          {items.map((it) => (
            <p key={it} style={{ fontSize: 12 }}>
              {it}
            </p>
          ))}
        </div>
      </ScrollArea>
      <ScrollArea style={{ height: 160, width: 200 }} className="rounded-md border p-3">
        <div>
          {items.slice(0, 5).map((it) => (
            <p key={it} style={{ fontSize: 12 }}>
              {it}
            </p>
          ))}
        </div>
      </ScrollArea>
    </div>
  ),
};
