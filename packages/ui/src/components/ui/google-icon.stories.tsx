import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { GoogleIcon } from './google-icon';
import { Button } from './button';

const meta: Meta<typeof GoogleIcon> = {
  title: 'UI/GoogleIcon',
  component: GoogleIcon,
};

export default meta;
type Story = StoryObj<typeof GoogleIcon>;

export const Default: Story = {};

export const InButton: Story = {
  render: () => (
    <Button variant="outline" size="xl">
      <GoogleIcon />
      Continue with Google
    </Button>
  ),
};
