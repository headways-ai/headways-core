import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { AppLayout, AppSidebar, AppTopBar, AppMain, NavItem, NavGroup } from './app-shell';

const meta: Meta<typeof AppLayout> = {
  title: 'Layout/AppShell',
  component: AppLayout,
};

export default meta;
type Story = StoryObj<typeof AppLayout>;

function SampleSidebar() {
  return (
    <AppSidebar
      header={<div style={{ fontWeight: 'var(--font-weight-semibold)' }}>Northstar</div>}
      footer={<div style={{ fontSize: 12 }}>alex@example.test</div>}
      bottom={
        <NavGroup>
          <NavItem href="#">Settings</NavItem>
        </NavGroup>
      }
    >
      <NavGroup label="Workspace">
        <NavItem href="#" active>
          Overview
        </NavItem>
        <NavItem href="#">Projects</NavItem>
        <NavItem href="#">Tasks</NavItem>
      </NavGroup>
      <NavGroup label="Build">
        <NavItem href="#">Agents</NavItem>
        <NavItem href="#">Docs</NavItem>
      </NavGroup>
    </AppSidebar>
  );
}

export const Default: Story = {
  render: () => (
    <AppLayout>
      <SampleSidebar />
      <AppMain>
        <AppTopBar>
          <div style={{ fontWeight: 'var(--font-weight-semibold)' }}>Overview</div>
          <div style={{ fontSize: 12 }}>main · clean</div>
        </AppTopBar>
        <div style={{ padding: 24 }}>
          <p>Main content area.</p>
        </div>
      </AppMain>
    </AppLayout>
  ),
};

export const SidebarOnly: Story = {
  render: () => (
    <div style={{ display: 'flex', height: 520 }}>
      <SampleSidebar />
    </div>
  ),
};

export const TopBarOnly: Story = {
  render: () => (
    <AppTopBar>
      <div style={{ fontWeight: 'var(--font-weight-semibold)' }}>Title</div>
      <div style={{ fontSize: 12 }}>actions</div>
    </AppTopBar>
  ),
};

export const NavItems: Story = {
  render: () => (
    <div style={{ width: 240, padding: 12, border: '1px solid var(--border)', borderRadius: 8 }}>
      <NavGroup label="Workspace">
        <NavItem href="#" active>
          Active item
        </NavItem>
        <NavItem href="#">Default item</NavItem>
        <NavItem href="#">Another item</NavItem>
      </NavGroup>
      <NavGroup label="Build">
        <NavItem href="#">Tasks</NavItem>
      </NavGroup>
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div style={{ display: 'grid', gap: 16, width: '100%', maxWidth: 800 }}>
      <AppTopBar>
        <span>TopBar (default)</span>
        <span style={{ fontSize: 12 }}>right</span>
      </AppTopBar>
      <div style={{ display: 'flex', height: 360 }}>
        <SampleSidebar />
        <AppMain>
          <div style={{ padding: 24 }}>Main content</div>
        </AppMain>
      </div>
    </div>
  ),
};
