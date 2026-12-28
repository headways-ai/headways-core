import { ToastDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'toast',
  name: 'Toast',
  lead: 'Transient toast notifications. Mount one Toaster at the app root, then call toast() from anywhere. Theme-aware out of the box.',
  importStatement: "import { Toaster, toast } from '@repo/ui/toast';",
  examples: [
    {
      id: 'default',
      title: 'Toast types',
      whenToUse:
        'Use toasts for transient confirmations and failures that need no further action; use Alert for persistent inline status.',
      code: `// Once, at the app root:
<Toaster />

// Anywhere in the app:
toast('Draft saved');
toast.success('Workspace created');
toast.error('Upload failed');
toast('Member invited', {
  description: 'They will get an email with a join link.',
  action: { label: 'Undo', onClick: () => undo() },
});`,
      render: <ToastDemo />,
    },
  ],
  props: [
    {
      component: 'Toaster',
      props: [
        {
          prop: 'position',
          type: "'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'",
          default: "'bottom-right'",
        },
        {
          prop: '...props',
          type: 'ToasterProps',
          description:
            'All underlying Toaster options pass through. Theme follows the app theme automatically.',
        },
      ],
    },
    {
      component: 'toast()',
      props: [
        { prop: 'message', type: 'string | ReactNode', description: 'Toast body. Required.' },
        {
          prop: 'options.description',
          type: 'string | ReactNode',
          description: 'Secondary line under the message.',
        },
        {
          prop: 'options.action',
          type: '{ label: string; onClick: () => void }',
          description: 'Single action button.',
        },
        {
          prop: 'variants',
          type: 'toast.success | toast.error | toast.warning | toast.info | toast.loading',
          description: 'Semantic helpers with matching icons.',
        },
      ],
    },
  ],
  accessibility: [
    'Toasts are announced via a live region; keep messages short.',
    'Never put the only path to an action in a toast; it disappears.',
  ],
};
