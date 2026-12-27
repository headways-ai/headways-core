import type { Meta, StoryObj } from '@storybook/react';
import { TruncatedText } from './truncated-text';

const meta = {
  title: 'Overlay/TruncatedText',
  component: TruncatedText,
} satisfies Meta<typeof TruncatedText>;

export default meta;
type Story = StoryObj<typeof meta>;

const Row = ({ children }: { children: React.ReactNode }) => (
  <div className="border-default bg-surface-100 flex w-56 items-center rounded-md border px-2 py-1 text-sm">
    {children}
  </div>
);

export const Clipped: Story = {
  render: () => (
    <Row>
      <TruncatedText text="adr-14-spicedb-caveats-and-role-cascade.md" className="flex-1" />
    </Row>
  ),
};

export const WithFullPath: Story = {
  render: () => (
    <Row>
      <TruncatedText
        text="adr-14-spicedb-caveats-and-role-cascade.md"
        tooltip="Engineering/Architecture/adr-14-spicedb-caveats-and-role-cascade.md"
        className="flex-1"
      />
    </Row>
  ),
};

export const InANarrowColumn: Story = {
  render: () => (
    <div className="flex w-56 flex-col gap-1">
      {[
        'incident-response-escalation-matrix.md',
        'deploy.md',
        'on-call-handoff-checklist-2026.md',
      ].map((name) => (
        <Row key={name}>
          <TruncatedText text={name} className="flex-1" />
        </Row>
      ))}
    </div>
  ),
};
