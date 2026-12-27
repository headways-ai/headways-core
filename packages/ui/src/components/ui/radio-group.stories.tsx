import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { RadioGroup, RadioGroupItem } from './radio-group';
import { Label } from './label';

const meta = {
  title: 'Form/RadioGroup',
  component: RadioGroup,
} satisfies Meta<typeof RadioGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <RadioGroup defaultValue="comfortable">
      <Label>
        <RadioGroupItem value="default" id="r1" /> Default
      </Label>
      <Label>
        <RadioGroupItem value="comfortable" id="r2" /> Comfortable
      </Label>
      <Label>
        <RadioGroupItem value="compact" id="r3" /> Compact
      </Label>
    </RadioGroup>
  ),
};

export const Disabled: Story = {
  render: () => (
    <RadioGroup defaultValue="b" disabled>
      <Label>
        <RadioGroupItem value="a" id="da" /> Option A
      </Label>
      <Label>
        <RadioGroupItem value="b" id="db" /> Option B (selected)
      </Label>
      <Label>
        <RadioGroupItem value="c" id="dc" /> Option C
      </Label>
    </RadioGroup>
  ),
};

export const Grid: Story = {
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, auto)', gap: 24 }}>
      <div>
        <Label>unchecked</Label>
        <RadioGroup>
          <RadioGroupItem value="x" />
        </RadioGroup>
      </div>
      <div>
        <Label>checked</Label>
        <RadioGroup defaultValue="x">
          <RadioGroupItem value="x" />
        </RadioGroup>
      </div>
      <div>
        <Label>disabled checked</Label>
        <RadioGroup defaultValue="x" disabled>
          <RadioGroupItem value="x" />
        </RadioGroup>
      </div>
    </div>
  ),
};
