import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Checkbox } from './checkbox';
import { Label } from './label';

const meta = {
  title: 'Form/Checkbox',
  component: Checkbox,
  argTypes: {
    disabled: { control: 'boolean' },
    checked: { control: 'boolean' },
  },
} satisfies Meta<typeof Checkbox>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: {} };

export const Checked: Story = { args: { defaultChecked: true } };

export const WithLabel: Story = {
  render: () => (
    <Label>
      <Checkbox id="terms" /> Accept terms and conditions
    </Label>
  ),
};

export const Indeterminate: Story = {
  args: { checked: 'indeterminate' as any },
};

export const States: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12 }}>
      <Label>
        <Checkbox /> Unchecked
      </Label>
      <Label>
        <Checkbox defaultChecked /> Checked
      </Label>
      <Label>
        <Checkbox checked="indeterminate" /> Indeterminate
      </Label>
      <Label>
        <Checkbox disabled /> Disabled
      </Label>
      <Label>
        <Checkbox disabled defaultChecked /> Disabled + checked
      </Label>
      <Label>
        <Checkbox aria-invalid /> Invalid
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
          <th style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>unchecked</th>
          <th style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>checked</th>
          <th style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>indeterminate</th>
        </tr>
      </thead>
      <tbody>
        {(['enabled', 'disabled'] as const).map((row) => (
          <tr key={row}>
            <td style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>{row}</td>
            <td style={{ padding: 8 }}>
              <Checkbox disabled={row === 'disabled'} />
            </td>
            <td style={{ padding: 8 }}>
              <Checkbox disabled={row === 'disabled'} defaultChecked />
            </td>
            <td style={{ padding: 8 }}>
              <Checkbox disabled={row === 'disabled'} checked="indeterminate" />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ),
};
