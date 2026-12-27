import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { FilterSelect } from './filter-select';

const meta = {
  title: 'UI/FilterSelect',
  component: FilterSelect,
  parameters: {
    docs: {
      description: {
        component:
          'A multi-select filter: a trigger naming the dimension, a popover of checkboxes, and an Apply that commits them together. With nothing applied the trigger is just the label and a chevron; once applied it reads "Label: " followed by a badge per value.',
      },
    },
  },
} satisfies Meta<typeof FilterSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

type Kind = 'routine' | 'skill' | 'knowledge_base' | 'task' | 'undecided';

const OPTIONS = [
  { value: 'routine' as const, label: 'Routine', count: 4 },
  { value: 'skill' as const, label: 'Skill', count: 2 },
  { value: 'knowledge_base' as const, label: 'Knowledge base', count: 1 },
  { value: 'task' as const, label: 'Task', count: 1 },
  { value: 'undecided' as const, label: 'Undecided', count: 2 },
];

function Demo({ initial }: { initial: Kind[] }) {
  const [value, setValue] = React.useState<Kind[]>(initial);
  return (
    <div className="flex flex-col gap-3">
      <FilterSelect label="Type" options={OPTIONS} value={value} onChange={setValue} />
      <p className="text-foreground-lighter text-xs">
        applied: {value.length ? value.join(', ') : '(none — every type passes)'}
      </p>
    </div>
  );
}

/** Nothing applied: the trigger is the dimension's name and a chevron. */
export const Empty: Story = {
  render: () => <Demo initial={[]} />,
};

/** One value applied. */
export const OneApplied: Story = {
  render: () => <Demo initial={['routine']} />,
};

/** Several applied — the trigger carries a badge each, in the options' order. */
export const SeveralApplied: Story = {
  render: () => <Demo initial={['routine', 'knowledge_base', 'undecided']} />,
};
