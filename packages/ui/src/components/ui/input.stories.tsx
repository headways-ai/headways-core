import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Input } from './input';
import { Label } from './label';

const meta = {
  title: 'Form/Input',
  component: Input,
  argTypes: {
    type: {
      control: 'select',
      options: ['text', 'email', 'password', 'number', 'search', 'tel', 'url', 'file'],
    },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { placeholder: 'Enter text...' } };

export const WithLabel: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 300 }}>
      <Label htmlFor="email">Email</Label>
      <Input id="email" type="email" placeholder="jane@company.com" />
    </div>
  ),
};

export const States: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12, width: 320 }}>
      <Input placeholder="Default" />
      <Input placeholder="With value" defaultValue="Hello world" />
      <Input placeholder="Focus me (Tab)" autoFocus />
      <Input placeholder="Disabled" disabled />
      <Input placeholder="aria-invalid" aria-invalid />
    </div>
  ),
};

export const Types: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12, width: 320 }}>
      <Input type="text" placeholder="text" />
      <Input type="email" placeholder="email" />
      <Input type="password" placeholder="password" />
      <Input type="number" placeholder="number" />
      <Input type="search" placeholder="search" />
      <Input type="file" />
    </div>
  ),
};

export const Grid: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 320px)', gap: 16 }}>
      {[
        { label: 'default', props: {} as React.ComponentProps<typeof Input> },
        { label: 'value', props: { defaultValue: 'Eric' } },
        { label: 'disabled', props: { disabled: true, placeholder: 'disabled' } },
        { label: 'invalid', props: { 'aria-invalid': true, defaultValue: 'oops' } },
      ].map((cell) => (
        <div key={cell.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Label>{cell.label}</Label>
          <Input placeholder={cell.label} {...cell.props} />
        </div>
      ))}
    </div>
  ),
};
