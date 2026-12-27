import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
  NavDrawer,
} from './drawer';
import { Button } from './button';

const meta = {
  title: 'Overlay/Drawer',
  component: Drawer,
} satisfies Meta<typeof Drawer>;

export default meta;
type Story = StoryObj<typeof meta>;

function DrawerExample({ side }: { side: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button variant="outline">Open {side}</Button>
      </DrawerTrigger>
      <DrawerContent side={side}>
        <DrawerHeader>
          <DrawerTitle>{side} drawer</DrawerTitle>
          <DrawerDescription>This drawer enters from the {side}.</DrawerDescription>
        </DrawerHeader>
        <div style={{ padding: 16 }}>Drawer content goes here.</div>
        <DrawerFooter>
          <DrawerClose asChild>
            <Button>Close</Button>
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

export const Default: Story = { render: () => <DrawerExample side="right" /> };

export const AllSides: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ display: 'flex', gap: 12 }}>
      <DrawerExample side="left" />
      <DrawerExample side="right" />
      <DrawerExample side="top" />
      <DrawerExample side="bottom" />
    </div>
  ),
};

export const Open: Story = {
  // DrawerContent portals to document.body and Radix marks #storybook-root
  // aria-hidden; the visual-regression suite uses this tag to screenshot
  // the full body instead of the (now empty) root.
  tags: ['portal'],
  render: () => (
    <Drawer defaultOpen>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Open by default</DrawerTitle>
          <DrawerDescription>Visible at load.</DrawerDescription>
        </DrawerHeader>
      </DrawerContent>
    </Drawer>
  ),
};

function NavDrawerExample() {
  const [open, setOpen] = React.useState(true);
  return (
    <div style={{ minHeight: 480 }}>
      {/* Faux pinned sidebar (z-30): the nav-aware drawer docks beside it and
          tucks one layer below, sliding out from behind the nav. */}
      <div className="bg-dash-sidebar fixed inset-y-0 left-0 z-30 w-64 border-r p-4 text-sm font-semibold">
        Sidebar
      </div>
      <NavDrawer open={open} onOpenChange={setOpen} className="w-full p-0 sm:max-w-[296px]">
        <DrawerHeader className="border-b px-4">
          <DrawerTitle className="text-base font-semibold">Notifications</DrawerTitle>
          <DrawerDescription>Docks beside the nav, non-modal.</DrawerDescription>
        </DrawerHeader>
        <div className="p-4 text-sm">The panel slides out from behind the sidebar.</div>
      </NavDrawer>
    </div>
  );
}

// Nav-aware preset: offset by the sidebar width, non-modal, with its own scrim.
export const NavAware: Story = {
  tags: ['portal'],
  parameters: { layout: 'fullscreen' },
  render: () => <NavDrawerExample />,
};
