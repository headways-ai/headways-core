import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@repo/ui/accordion';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'accordion',
  name: 'Accordion',
  lead: 'Vertically stacked disclosure sections, built on the Radix Accordion primitive. Good for FAQs and progressive detail.',
  importStatement: `import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@repo/ui/accordion';`,
  examples: [
    {
      id: 'single',
      title: 'Single open',
      whenToUse:
        'type="single" with collapsible keeps at most one section open; the common default.',
      code: `<Accordion type="single" collapsible className="w-full max-w-md">
  <AccordionItem value="what">
    <AccordionTrigger>What counts as a seat?</AccordionTrigger>
    <AccordionContent>
      Any member who signed in during the billing period.
    </AccordionContent>
  </AccordionItem>
  <AccordionItem value="cancel">
    <AccordionTrigger>Can I cancel anytime?</AccordionTrigger>
    <AccordionContent>
      Yes. Your plan stays active until the period ends.
    </AccordionContent>
  </AccordionItem>
</Accordion>`,
      previewClassName: 'block',
      render: (
        <Accordion type="single" collapsible className="mx-auto w-full max-w-md">
          <AccordionItem value="what">
            <AccordionTrigger>What counts as a seat?</AccordionTrigger>
            <AccordionContent>Any member who signed in during the billing period.</AccordionContent>
          </AccordionItem>
          <AccordionItem value="cancel">
            <AccordionTrigger>Can I cancel anytime?</AccordionTrigger>
            <AccordionContent>Yes. Your plan stays active until the period ends.</AccordionContent>
          </AccordionItem>
        </Accordion>
      ),
    },
    {
      id: 'multiple',
      title: 'Multiple open',
      code: `<Accordion type="multiple" className="w-full max-w-md">
  <AccordionItem value="a">...</AccordionItem>
  <AccordionItem value="b">...</AccordionItem>
</Accordion>`,
      previewClassName: 'block',
      render: (
        <Accordion type="multiple" className="mx-auto w-full max-w-md">
          <AccordionItem value="a">
            <AccordionTrigger>Members</AccordionTrigger>
            <AccordionContent>Invite and manage workspace members.</AccordionContent>
          </AccordionItem>
          <AccordionItem value="b">
            <AccordionTrigger>Billing</AccordionTrigger>
            <AccordionContent>Plans, invoices and payment methods.</AccordionContent>
          </AccordionItem>
        </Accordion>
      ),
    },
  ],
  props: [
    {
      component: 'Accordion',
      props: [
        {
          prop: 'type',
          type: "'single' | 'multiple'",
          description: 'Whether one or many items can be open. Required.',
        },
        {
          prop: 'collapsible',
          type: 'boolean',
          default: 'false',
          description: 'With type="single", allows closing the open item.',
        },
        { prop: 'value / defaultValue', type: 'string | string[]' },
        { prop: 'onValueChange', type: '(value: string | string[]) => void' },
      ],
    },
    {
      component: 'AccordionItem',
      props: [{ prop: 'value', type: 'string', description: 'Unique id for the item. Required.' }],
    },
  ],
  accessibility: [
    'Triggers are buttons wired with aria-expanded and aria-controls.',
    'Arrow keys move between triggers; Enter and Space toggle.',
  ],
};
