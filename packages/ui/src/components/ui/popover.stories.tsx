import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Button } from './button';
import { Input } from './input';
import { Label } from './label';

const meta = {
  title: 'Overlay/Popover',
  component: Popover,
} satisfies Meta<typeof Popover>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline">Open popover</Button>
      </PopoverTrigger>
      <PopoverContent>
        <div style={{ display: 'grid', gap: 8 }}>
          <Label htmlFor="width">Width</Label>
          <Input id="width" defaultValue="100%" />
        </div>
      </PopoverContent>
    </Popover>
  ),
};

export const Open: Story = {
  render: () => (
    <Popover defaultOpen>
      <PopoverTrigger asChild>
        <Button variant="outline">Already open</Button>
      </PopoverTrigger>
      <PopoverContent>Open by default for visual review.</PopoverContent>
    </Popover>
  ),
};

export const Alignments: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ display: 'flex', gap: 24 }}>
      {(['start', 'center', 'end'] as const).map((align) => (
        <Popover key={align} defaultOpen>
          <PopoverTrigger asChild>
            <Button variant="outline">align={align}</Button>
          </PopoverTrigger>
          <PopoverContent align={align}>Content aligned {align}.</PopoverContent>
        </Popover>
      ))}
    </div>
  ),
};
