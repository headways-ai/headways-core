import { Alert, AlertDescription, AlertTitle } from '@repo/ui/alert';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'alert',
  name: 'Alert',
  lead: 'Inline callout for contextual status messages. Variants map to semantic intent; use Toast for transient feedback.',
  importStatement: "import { Alert, AlertTitle, AlertDescription } from '@repo/ui/alert';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Alert>
  <AlertTitle>Heads up</AlertTitle>
  <AlertDescription>
    You can change your workspace URL in settings.
  </AlertDescription>
</Alert>`,
      previewClassName: 'block',
      render: (
        <Alert className="mx-auto max-w-md">
          <AlertTitle>Heads up</AlertTitle>
          <AlertDescription>You can change your workspace URL in settings.</AlertDescription>
        </Alert>
      ),
    },
    {
      id: 'variants',
      title: 'Semantic variants',
      whenToUse:
        'success confirms a completed action, warning flags risk, destructive reports failure, info highlights neutral guidance.',
      code: `<Alert variant="info">...</Alert>
<Alert variant="success">...</Alert>
<Alert variant="warning">...</Alert>
<Alert variant="destructive">...</Alert>`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto flex max-w-md flex-col gap-3">
          <Alert variant="info">
            <AlertTitle>Info</AlertTitle>
            <AlertDescription>A new version of the desktop app is available.</AlertDescription>
          </Alert>
          <Alert variant="success">
            <AlertTitle>Success</AlertTitle>
            <AlertDescription>Workspace created. Invite your team next.</AlertDescription>
          </Alert>
          <Alert variant="warning">
            <AlertTitle>Warning</AlertTitle>
            <AlertDescription>Your trial ends in 3 days.</AlertDescription>
          </Alert>
          <Alert variant="destructive">
            <AlertTitle>Something went wrong</AlertTitle>
            <AlertDescription>The export failed. Try again in a few minutes.</AlertDescription>
          </Alert>
        </div>
      ),
    },
    {
      id: 'sizes',
      title: 'Sizes',
      whenToUse: 'Default for page-level callouts; sm for compact inline form messages.',
      code: `<Alert size="sm" variant="success">...</Alert>`,
      previewClassName: 'block',
      render: (
        <div className="mx-auto flex max-w-md flex-col gap-3">
          <Alert>
            <AlertTitle>Default</AlertTitle>
            <AlertDescription>Standard padding for page-level callouts.</AlertDescription>
          </Alert>
          <Alert size="sm">
            <AlertTitle>Small</AlertTitle>
            <AlertDescription>Compact padding for inline form messages.</AlertDescription>
          </Alert>
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'Alert',
      props: [
        {
          prop: 'variant',
          type: "'default' | 'info' | 'success' | 'warning' | 'destructive'",
          default: "'default'",
          description: 'Semantic color treatment for surface, text and icon.',
        },
        {
          prop: 'size',
          type: "'default' | 'sm'",
          default: "'default'",
          description: 'Padding and radius scale; sm is the compact inline-form size.',
        },
      ],
    },
    {
      component: 'AlertTitle / AlertDescription',
      props: [
        {
          prop: '...props',
          type: "React.ComponentProps<'div'>",
          description: 'Styled slots; place an optional leading icon as a direct Alert child.',
        },
      ],
    },
  ],
  accessibility: [
    'Renders role="alert" so screen readers announce it when it appears.',
    'Do not rely on color alone; the title should state the severity.',
  ],
};
