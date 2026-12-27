import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './accordion';

const meta: Meta<typeof Accordion> = {
  title: 'Overlay/Accordion',
  component: Accordion,
};

export default meta;
type Story = StoryObj<typeof Accordion>;

const items = [
  {
    id: 'item-1',
    title: 'Is it accessible?',
    body: 'Yes. It adheres to the WAI-ARIA design pattern.',
  },
  { id: 'item-2', title: 'Is it styled?', body: 'Yes. It uses the Headways design tokens.' },
  { id: 'item-3', title: 'Is it animated?', body: 'Yes. It animates open and close transitions.' },
];

export const Single: Story = {
  render: () => (
    <Accordion type="single" collapsible defaultValue="item-1" style={{ width: 360 }}>
      {items.map((it) => (
        <AccordionItem key={it.id} value={it.id}>
          <AccordionTrigger>{it.title}</AccordionTrigger>
          <AccordionContent>{it.body}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  ),
};

export const Multiple: Story = {
  render: () => (
    <Accordion type="multiple" defaultValue={['item-1', 'item-2']} style={{ width: 360 }}>
      {items.map((it) => (
        <AccordionItem key={it.id} value={it.id}>
          <AccordionTrigger>{it.title}</AccordionTrigger>
          <AccordionContent>{it.body}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  ),
};

export const Disabled: Story = {
  render: () => (
    <Accordion type="single" collapsible style={{ width: 360 }}>
      <AccordionItem value="d1" disabled>
        <AccordionTrigger>Disabled item</AccordionTrigger>
        <AccordionContent>Cannot open.</AccordionContent>
      </AccordionItem>
      <AccordionItem value="d2">
        <AccordionTrigger>Enabled item</AccordionTrigger>
        <AccordionContent>Click me.</AccordionContent>
      </AccordionItem>
    </Accordion>
  ),
};
