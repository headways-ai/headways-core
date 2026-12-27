import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Button } from './button';
import { CONTROL_SIZES } from './control-size';
import { Input } from './input';
import { Label } from './label';
import { NativeSelect } from './native-select';

const meta = {
  title: 'Form/NativeSelect',
  component: NativeSelect,
  argTypes: {
    size: { control: 'select', options: CONTROL_SIZES },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof NativeSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

const roles = (
  <>
    <option value="admin">Admin</option>
    <option value="member">Member</option>
    <option value="viewer">Viewer</option>
  </>
);

export const Default: Story = {
  args: { defaultValue: 'member', children: roles },
};

export const WithLabel: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 220 }}>
      <Label htmlFor="role">Role</Label>
      <NativeSelect id="role" className="w-full" defaultValue="member">
        {roles}
      </NativeSelect>
    </div>
  ),
};

export const Disabled: Story = {
  args: { defaultValue: 'viewer', disabled: true, children: roles },
};

/** Long labels prove the chevron keeps its reserved space instead of overlapping. */
export const LongLabel: Story = {
  render: () => (
    <NativeSelect className="w-[220px]" defaultValue="long">
      <option value="long">A very long option label that fills the control</option>
      <option value="short">Short</option>
    </NativeSelect>
  ),
};

/** Stays full-width in a column-flex label instead of collapsing to its content. */
export const StretchesInAColumnLabel: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 12, width: 420 }}>
      <label className="flex min-w-36 flex-1 flex-col gap-1.5 text-xs font-semibold">
        <span>Range</span>
        <NativeSelect name="range" defaultValue="30">
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </NativeSelect>
      </label>
      <label className="flex min-w-36 flex-1 flex-col gap-1.5 text-xs font-semibold">
        <span>Role</span>
        <NativeSelect name="role" defaultValue="member">
          {roles}
        </NativeSelect>
      </label>
    </div>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {CONTROL_SIZES.map((size) => (
        <div key={size} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="text-muted-foreground w-10 text-xs">{size}</span>
          <NativeSelect size={size} defaultValue="member">
            {roles}
          </NativeSelect>
        </div>
      ))}
    </div>
  ),
};

/** A row of controls at the same `size` lines up without anyone writing a height. */
export const MatchesOtherControls: Story = {
  render: () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {CONTROL_SIZES.map((size) => (
        <div key={size} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="text-muted-foreground w-10 text-xs">{size}</span>
          <Input size={size} placeholder="teammate@company.com" className="w-[220px]" />
          <NativeSelect size={size} defaultValue="member">
            {roles}
          </NativeSelect>
          <Button size={size}>Invite</Button>
        </div>
      ))}
    </div>
  ),
};
