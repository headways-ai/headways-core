import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Info as InfoIcon, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { Alert, AlertTitle, AlertDescription } from './alert';

const meta: Meta<typeof Alert> = {
  title: 'UI/Alert',
  component: Alert,
  argTypes: {
    variant: {
      control: 'select',
      options: ['default', 'info', 'success', 'warning', 'destructive'],
    },
    size: {
      control: 'select',
      options: ['default', 'sm'],
    },
  },
};

export default meta;
type Story = StoryObj<typeof Alert>;

export const Default: Story = {
  args: { variant: 'default' },
  render: (args) => (
    <Alert {...args}>
      <AlertTitle>Heads up!</AlertTitle>
      <AlertDescription>This is a default alert message.</AlertDescription>
    </Alert>
  ),
};

export const InfoVariant: Story = {
  render: () => (
    <Alert variant="info">
      <InfoIcon />
      <AlertTitle>Information</AlertTitle>
      <AlertDescription>Your changes have been saved automatically.</AlertDescription>
    </Alert>
  ),
};

export const Success: Story = {
  render: () => (
    <Alert variant="success">
      <CheckCircle2 />
      <AlertTitle>Success</AlertTitle>
      <AlertDescription>Your project has been published.</AlertDescription>
    </Alert>
  ),
};

export const Warning: Story = {
  render: () => (
    <Alert variant="warning">
      <AlertTriangle />
      <AlertTitle>Warning</AlertTitle>
      <AlertDescription>You're approaching your usage limit.</AlertDescription>
    </Alert>
  ),
};

export const Destructive: Story = {
  render: () => (
    <Alert variant="destructive">
      <XCircle />
      <AlertTitle>Error</AlertTitle>
      <AlertDescription>Failed to save changes. Please retry.</AlertDescription>
    </Alert>
  ),
};

export const SmSize: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: 480 }}>
      <Alert size="sm" variant="info">
        <InfoIcon />
        <AlertTitle>Compact info</AlertTitle>
        <AlertDescription>The sm size for inline form messages.</AlertDescription>
      </Alert>
      <Alert size="sm" variant="success">
        <CheckCircle2 />
        <AlertTitle>Saved</AlertTitle>
        <AlertDescription>Your changes were saved.</AlertDescription>
      </Alert>
      <Alert size="sm" variant="warning">
        <AlertTriangle />
        <AlertTitle>Compact warning</AlertTitle>
        <AlertDescription>You're approaching your usage limit.</AlertDescription>
      </Alert>
      <Alert size="sm" variant="destructive">
        <XCircle />
        <AlertTitle>Compact error</AlertTitle>
        <AlertDescription>Failed to save changes.</AlertDescription>
      </Alert>
    </div>
  ),
};

export const AllVariants: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: 480 }}>
      <Alert variant="default">
        <InfoIcon />
        <AlertTitle>Default</AlertTitle>
        <AlertDescription>Default alert with neutral tones.</AlertDescription>
      </Alert>
      <Alert variant="info">
        <InfoIcon />
        <AlertTitle>Info</AlertTitle>
        <AlertDescription>Information alert.</AlertDescription>
      </Alert>
      <Alert variant="success">
        <CheckCircle2 />
        <AlertTitle>Success</AlertTitle>
        <AlertDescription>Operation succeeded.</AlertDescription>
      </Alert>
      <Alert variant="warning">
        <AlertTriangle />
        <AlertTitle>Warning</AlertTitle>
        <AlertDescription>Something needs attention.</AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <XCircle />
        <AlertTitle>Destructive</AlertTitle>
        <AlertDescription>An error occurred.</AlertDescription>
      </Alert>
    </div>
  ),
};

export const InlineText: Story = {
  render: () => (
    <div style={{ maxWidth: 480 }}>
      <Alert variant="destructive" size="sm">
        Too many sign-in attempts. Please wait a minute and try again.
      </Alert>
    </div>
  ),
};
