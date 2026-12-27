import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Toggle } from './toggle';

const VARIANTS = ['default', 'outline'] as const;
const SIZES = ['sm', 'default', 'lg'] as const;

const meta = {
  title: 'Form/Toggle',
  component: Toggle,
  argTypes: {
    variant: { control: 'select', options: VARIANTS },
    size: { control: 'select', options: SIZES },
    pressed: { control: 'boolean' },
    disabled: { control: 'boolean' },
  },
} satisfies Meta<typeof Toggle>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { children: 'Bold' } };
export const Pressed: Story = { args: { children: 'Pressed', defaultPressed: true } };
export const Outline: Story = { args: { children: 'Outline', variant: 'outline' } };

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
        {VARIANTS.map((v) =>
          (['off', 'on', 'disabled'] as const).map((row) => (
            <tr key={`${v}-${row}`}>
              <td style={{ padding: 8, fontSize: 11, opacity: 0.6 }}>
                {v} / {row}
              </td>
              {SIZES.map((s) => (
                <td key={s} style={{ padding: 8 }}>
                  <Toggle
                    variant={v}
                    size={s}
                    defaultPressed={row === 'on'}
                    disabled={row === 'disabled'}
                  >
                    B
                  </Toggle>
                </td>
              ))}
            </tr>
          )),
        )}
      </tbody>
    </table>
  ),
};
