import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { MessageSquare, Pencil } from 'lucide-react';

import { SelectionAction, SelectionActions } from './selection-actions';

const meta = {
  title: 'Comments/SelectionActions',
  component: SelectionActions,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SelectionActions>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The pill is viewport-fixed, so stories place it over a passage with the
 * phrase it would have been called from marked as selected.
 */
function Passage({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ padding: 64, fontSize: 14, lineHeight: '24px', maxWidth: 420 }}>
      <p style={{ margin: 0 }}>
        The <span className="bg-brand/30">acceptance rate metric</span> shows how often a team keeps
        what the agent produced.
      </p>
      {children}
    </div>
  );
}

export const CommentAndEdit: Story = {
  render: () => (
    <Passage>
      <SelectionActions position={{ x: 244, y: 86 }}>
        <SelectionAction label="Comment">
          <MessageSquare className="size-3.5" />
        </SelectionAction>
        <SelectionAction label="Edit source">
          <Pencil className="size-3.5" />
        </SelectionAction>
      </SelectionActions>
    </Passage>
  ),
};

/** One action widens to the 44px touch target. */
export const SingleAction: Story = {
  render: () => (
    <Passage>
      <SelectionActions position={{ x: 244, y: 86 }}>
        <SelectionAction label="Comment">
          <MessageSquare className="size-3.5" />
        </SelectionAction>
      </SelectionActions>
    </Passage>
  ),
};
