import { NakedInputDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'naked-input',
  name: 'Naked Input',
  lead: 'Borderless inline-edit field for renaming things in place (titles, labels). Saves on Enter or blur, cancels on Escape.',
  importStatement: "import { NakedInput } from '@repo/ui/naked-input';",
  examples: [
    {
      id: 'default',
      title: 'Inline rename',
      whenToUse:
        'Use where the value reads as content until clicked, like document titles. For standard forms use Input.',
      code: `const [value, setValue] = useState('Quarterly report');

<NakedInput
  value={value}
  onChange={setValue}
  onSave={(v) => rename(v)}
  onCancel={() => setValue(saved)}
/>`,
      render: <NakedInputDemo />,
    },
    {
      id: 'large',
      title: 'Large (page title)',
      whenToUse:
        'Use size="lg" for editable page titles. It matches the page action-bar title: text-base, semibold.',
      code: `<NakedInput
  size="lg"
  value={value}
  onChange={setValue}
  onSave={(v) => rename(v)}
  onCancel={() => setValue(saved)}
/>`,
      render: <NakedInputDemo size="lg" />,
    },
  ],
  props: [
    {
      component: 'NakedInput',
      props: [
        { prop: 'value', type: 'string', description: 'Controlled value. Required.' },
        { prop: 'onChange', type: '(value: string) => void', description: 'Required.' },
        {
          prop: 'size',
          type: "'default' | 'lg'",
          default: "'default'",
          description: "'lg' matches the page action-bar title (text-base, semibold).",
        },
        {
          prop: 'onSave',
          type: '(value: string) => void',
          description: 'Called on Enter or blur. Required.',
        },
        {
          prop: 'onCancel',
          type: '() => void',
          description: 'Called on Escape. Required.',
        },
        { prop: 'className', type: 'string' },
        { prop: 'inputClassName', type: 'string' },
        { prop: 'ariaLabel', type: 'string', description: 'Accessible name for the input.' },
      ],
    },
  ],
  accessibility: [
    'Enter commits, Escape cancels; both keep focus behavior predictable.',
    'Provide an aria-label since the field has no visible label.',
  ],
};
