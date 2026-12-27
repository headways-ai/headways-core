import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Button } from './button';

/**
 * Variant + size surface mirrors button.tsx CVA. This story file doubles as
 * the visual-parity checklist against the design spec — every variant and every size must
 * render here.
 */
const VARIANTS = [
  'default',
  'primary',
  'secondary',
  'outline',
  'ghost',
  'destructive',
  'warning',
  'link',
] as const;

const SIZES = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;
const ICON_SIZES = ['icon-xs', 'icon-sm', 'icon', 'icon-md', 'icon-lg'] as const;

const meta = {
  title: 'Form/Button',
  component: Button,
  argTypes: {
    variant: { control: 'select', options: VARIANTS },
    size: { control: 'select', options: [...SIZES, ...ICON_SIZES] },
    disabled: { control: 'boolean' },
    asChild: { control: 'boolean' },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { children: 'Button' } };

export const AllVariants: Story = {
  render: () => (
    <div
      style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 12, alignItems: 'center' }}
    >
      {VARIANTS.map((variant) => (
        <React.Fragment key={variant}>
          <span style={{ fontSize: 12, opacity: 0.6 }}>{variant}</span>
          <div>
            <Button variant={variant}>{variant}</Button>
          </div>
        </React.Fragment>
      ))}
    </div>
  ),
};

export const AllSizes: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      {SIZES.map((size) => (
        <Button key={size} size={size}>
          {size}
        </Button>
      ))}
    </div>
  ),
};

export const IconSizes: Story = {
  render: () => (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      {ICON_SIZES.map((size) => (
        <Button key={size} size={size} aria-label={size}>
          {size.replace('icon', '').replace('-', '') || '·'}
        </Button>
      ))}
    </div>
  ),
};

export const Grid: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <table style={{ borderCollapse: 'collapse' }}>
      <thead>
        <tr>
          <th />
          {SIZES.map((s) => (
            <th key={s} style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>
              {s}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {VARIANTS.map((v) => (
          <tr key={v}>
            <td style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>{v}</td>
            {SIZES.map((s) => (
              <td key={s} style={{ padding: 8 }}>
                <Button variant={v} size={s}>
                  {v}
                </Button>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
};

export const Disabled: Story = { args: { children: 'Disabled', disabled: true } };
export const Focus: Story = {
  args: { children: 'Focus (Tab to me)', autoFocus: true },
};
