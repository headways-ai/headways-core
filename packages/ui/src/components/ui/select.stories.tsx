import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import type { ControlSize } from './control-size';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './select';
import { Label } from './label';

const meta = {
  title: 'Form/Select',
  component: Select,
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

function Basic({ size = 'lg', disabled }: { size?: ControlSize; disabled?: boolean }) {
  return (
    <Select disabled={disabled}>
      <SelectTrigger size={size} className="w-[220px]">
        <SelectValue placeholder="Pick a fruit" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="apple">Apple</SelectItem>
        <SelectItem value="banana">Banana</SelectItem>
        <SelectItem value="cherry">Cherry</SelectItem>
      </SelectContent>
    </Select>
  );
}

export const Default: Story = { render: () => <Basic /> };

export const Sizes: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      <Basic size="sm" />
      <Basic size="lg" />
    </div>
  ),
};

export const Grouped: Story = {
  render: () => (
    <Select>
      <SelectTrigger className="w-[240px]">
        <SelectValue placeholder="Pick a timezone" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>North America</SelectLabel>
          <SelectItem value="pt">Pacific</SelectItem>
          <SelectItem value="mt">Mountain</SelectItem>
          <SelectItem value="ct">Central</SelectItem>
          <SelectItem value="et">Eastern</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Europe</SelectLabel>
          <SelectItem value="gmt">GMT</SelectItem>
          <SelectItem value="cet">CET</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
};

export const States: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12, width: 240 }}>
      <div>
        <Label>Default</Label>
        <Basic />
      </div>
      <div>
        <Label>Disabled</Label>
        <Basic disabled />
      </div>
    </div>
  ),
};

export const Grid: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <table style={{ borderCollapse: 'collapse' }}>
      <thead>
        <tr>
          <th />
          <th style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>sm</th>
          <th style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>lg</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>enabled</td>
          <td style={{ padding: 8 }}>
            <Basic size="sm" />
          </td>
          <td style={{ padding: 8 }}>
            <Basic size="lg" />
          </td>
        </tr>
        <tr>
          <td style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>disabled</td>
          <td style={{ padding: 8 }}>
            <Basic size="sm" disabled />
          </td>
          <td style={{ padding: 8 }}>
            <Basic size="lg" disabled />
          </td>
        </tr>
      </tbody>
    </table>
  ),
};
