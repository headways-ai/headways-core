import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Textarea } from './textarea';
import { Label } from './label';

const meta = {
  title: 'Form/Textarea',
  component: Textarea,
  argTypes: { disabled: { control: 'boolean' } },
} satisfies Meta<typeof Textarea>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { placeholder: 'Tell me a story…' } };

export const WithLabel: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 360 }}>
      <Label htmlFor="bio">Bio</Label>
      <Textarea id="bio" placeholder="A few sentences about you" />
    </div>
  ),
};

export const States: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 12, width: 360 }}>
      <Textarea placeholder="Default" />
      <Textarea defaultValue="Some pre-filled content over multiple lines.\nLine two." />
      <Textarea placeholder="Focus me" autoFocus />
      <Textarea placeholder="Disabled" disabled />
      <Textarea placeholder="Invalid" aria-invalid defaultValue="oops" />
    </div>
  ),
};

export const Grid: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 360px)', gap: 16 }}>
      {[
        { label: 'default', props: {} as React.ComponentProps<typeof Textarea> },
        { label: 'filled', props: { defaultValue: 'Hello world' } },
        { label: 'disabled', props: { disabled: true, placeholder: 'disabled' } },
        { label: 'invalid', props: { 'aria-invalid': true, defaultValue: 'oops' } },
      ].map((cell) => (
        <div key={cell.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <Label>{cell.label}</Label>
          <Textarea placeholder={cell.label} {...cell.props} />
        </div>
      ))}
    </div>
  ),
};
