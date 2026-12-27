import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Switch } from './switch';
import { Label } from './label';

const meta = {
  title: 'Form/Switch',
  component: Switch,
  argTypes: {
    size: { control: 'select', options: ['sm', 'default', 'lg'] },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof Switch>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: {} };
export const Checked: Story = { args: { defaultChecked: true } };
export const Small: Story = { args: { size: 'sm' } };
export const Large: Story = { args: { size: 'lg' } };

export const WithLabel: Story = {
  render: () => (
    <Label>
      <Switch id="notify" /> Email notifications
    </Label>
  ),
};

export const States: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12 }}>
      <Label>
        <Switch /> Off
      </Label>
      <Label>
        <Switch defaultChecked /> On
      </Label>
      <Label>
        <Switch disabled /> Disabled off
      </Label>
      <Label>
        <Switch disabled defaultChecked /> Disabled on
      </Label>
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
          <th style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>off</th>
          <th style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>on</th>
        </tr>
      </thead>
      <tbody>
        {(['sm', 'default', 'lg'] as const).map((size) =>
          (['enabled', 'disabled'] as const).map((row) => (
            <tr key={`${size}-${row}`}>
              <td style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>
                {size} / {row}
              </td>
              <td style={{ padding: 8 }}>
                <Switch size={size} disabled={row === 'disabled'} />
              </td>
              <td style={{ padding: 8 }}>
                <Switch size={size} disabled={row === 'disabled'} defaultChecked />
              </td>
            </tr>
          )),
        )}
      </tbody>
    </table>
  ),
};
