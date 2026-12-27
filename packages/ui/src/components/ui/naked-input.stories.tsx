import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { NakedInput } from './naked-input';

const meta: Meta<typeof NakedInput> = {
  title: 'Form/NakedInput',
  component: NakedInput,
};

export default meta;
type Story = StoryObj<typeof NakedInput>;

function Harness({
  initial = 'Click to edit',
  className,
  size,
}: {
  initial?: string;
  className?: string;
  size?: 'default' | 'lg';
}) {
  const [value, setValue] = React.useState(initial);
  const [editing, setEditing] = React.useState(true);

  if (!editing) {
    return (
      <span
        onClick={() => setEditing(true)}
        style={{ cursor: 'text', padding: '2px 4px', borderRadius: 4 }}
      >
        {value}
      </span>
    );
  }

  return (
    <NakedInput
      value={value}
      size={size}
      onChange={setValue}
      onSave={(next) => {
        setValue(next);
        setEditing(false);
      }}
      onCancel={() => setEditing(false)}
      inputClassName={className}
    />
  );
}

export const Default: Story = {
  render: () => <Harness />,
};

export const InlineHeading: Story = {
  render: () => (
    <h2 style={{ fontSize: 24, fontWeight: 'var(--font-weight-semibold)' }}>
      <Harness initial="Editable heading" />
    </h2>
  ),
};

export const SmallText: Story = {
  render: () => (
    <p style={{ fontSize: 12 }}>
      <Harness initial="small text" />
    </p>
  ),
};

export const LargeTitle: Story = {
  render: () => <Harness initial="Quarterly report" size="lg" />,
};
