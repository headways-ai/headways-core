import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';

const meta = {
  title: 'Overlay/Tabs',
  component: Tabs,
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

function Demo({ variant = 'default' }: { variant?: 'default' | 'line' }) {
  return (
    <Tabs defaultValue="account" style={{ width: 360 }}>
      <TabsList variant={variant}>
        <TabsTrigger value="account">Account</TabsTrigger>
        <TabsTrigger value="password">Password</TabsTrigger>
        <TabsTrigger value="team" disabled>
          Team
        </TabsTrigger>
      </TabsList>
      <TabsContent value="account">Account settings panel.</TabsContent>
      <TabsContent value="password">Password panel.</TabsContent>
      <TabsContent value="team">Team panel.</TabsContent>
    </Tabs>
  );
}

export const Default: Story = { render: () => <Demo /> };
export const Line: Story = { render: () => <Demo variant="line" /> };

export const Vertical: Story = {
  render: () => (
    <Tabs defaultValue="account" orientation="vertical" style={{ width: 480 }}>
      <TabsList>
        <TabsTrigger value="account">Account</TabsTrigger>
        <TabsTrigger value="password">Password</TabsTrigger>
        <TabsTrigger value="billing">Billing</TabsTrigger>
      </TabsList>
      <TabsContent value="account">Account settings panel.</TabsContent>
      <TabsContent value="password">Password panel.</TabsContent>
      <TabsContent value="billing">Billing panel.</TabsContent>
    </Tabs>
  ),
};

export const Grid: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ display: 'grid', gap: 24 }}>
      <div>
        <h4 style={{ fontSize: 12, opacity: 0.6, marginBottom: 8 }}>default</h4>
        <Demo variant="default" />
      </div>
      <div>
        <h4 style={{ fontSize: 12, opacity: 0.6, marginBottom: 8 }}>line</h4>
        <Demo variant="line" />
      </div>
    </div>
  ),
};
