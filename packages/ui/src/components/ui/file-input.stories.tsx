import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { FileInput } from './file-input';

const meta: Meta<typeof FileInput> = {
  title: 'Form/FileInput',
  component: FileInput,
};

export default meta;
type Story = StoryObj<typeof FileInput>;

export const Default: Story = {
  render: () => (
    <div style={{ width: 320 }}>
      <FileInput />
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <div style={{ width: 320 }}>
      <FileInput disabled />
    </div>
  ),
};

export const Accept: Story = {
  render: () => (
    <div style={{ width: 320 }}>
      <FileInput accept="image/*" />
    </div>
  ),
};
