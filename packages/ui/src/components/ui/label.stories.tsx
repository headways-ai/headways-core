import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Label } from './label';
import { Input } from './input';
import { Checkbox } from './checkbox';

const meta = {
  title: 'Form/Label',
  component: Label,
} satisfies Meta<typeof Label>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { children: 'Email' } };

export const WithInput: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 280 }}>
      <Label htmlFor="email">Email</Label>
      <Input id="email" type="email" placeholder="jane@company.com" />
    </div>
  ),
};

export const WithCheckbox: Story = {
  render: () => (
    <Label>
      <Checkbox /> Subscribe to updates
    </Label>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Label className="group" data-disabled="true">
      <Checkbox disabled /> Disabled control (label dims via peer/group selectors)
    </Label>
  ),
};
