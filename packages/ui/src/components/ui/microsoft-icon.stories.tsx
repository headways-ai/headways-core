import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { MicrosoftIcon } from './microsoft-icon';
import { Button } from './button';

const meta: Meta<typeof MicrosoftIcon> = {
  title: 'UI/MicrosoftIcon',
  component: MicrosoftIcon,
};

export default meta;
type Story = StoryObj<typeof MicrosoftIcon>;

export const Default: Story = {};

export const InButton: Story = {
  render: () => (
    <Button variant="outline" size="xl">
      <MicrosoftIcon />
      Sign in with Microsoft
    </Button>
  ),
};
