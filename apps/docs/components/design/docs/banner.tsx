import { Banner } from '@repo/ui/banner';
import { BannerDismissDemo } from '../demos';
import type { ComponentDoc } from '../types';

export const doc: ComponentDoc = {
  slug: 'banner',
  name: 'Banner',
  lead: 'Full-width status strip for app- or page-level notices — downtime, degraded connectors, urgent alerts. Use Alert for in-page callouts and Toast for transient feedback.',
  importStatement: "import { Banner } from '@repo/ui/banner';",
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Banner>Scheduled maintenance tonight from 11pm–12am PT.</Banner>`,
      previewClassName: 'block',
      render: <Banner>Scheduled maintenance tonight from 11pm–12am PT.</Banner>,
    },
    {
      id: 'variants',
      title: 'Semantic variants',
      whenToUse:
        'info for neutral notices, success for completed operations, warning for degraded states needing attention, destructive for outages. Destructive banners announce assertively to screen readers.',
      code: `<Banner variant="info">...</Banner>
<Banner variant="success">...</Banner>
<Banner variant="warning">...</Banner>
<Banner variant="destructive">...</Banner>`,
      previewClassName: 'block',
      render: (
        <div className="flex flex-col">
          <Banner variant="info">Scheduled maintenance tonight from 11pm–12am PT.</Banner>
          <Banner variant="success">Your changes have been applied.</Banner>
          <Banner variant="warning">A connector needs to be reconnected.</Banner>
          <Banner variant="destructive">We&apos;re experiencing a partial outage.</Banner>
        </div>
      ),
    },
    {
      id: 'action-dismiss',
      title: 'Action and dismiss',
      whenToUse:
        'Give persistent notices a next step via the action slot. Add onDismiss only for notices the user can safely ignore; keep outage banners undismissable.',
      code: `<Banner variant="warning" action={<a href="/connectors">Reconnect</a>} onDismiss={dismiss}>
  A connector needs to be reconnected before this routine can run.
</Banner>`,
      previewClassName: 'block',
      render: <BannerDismissDemo />,
    },
    {
      id: 'icon',
      title: 'Icon overrides',
      whenToUse:
        'Each variant ships a default leading icon. Pass a node to replace it, or null to drop it.',
      code: `<Banner icon={<span aria-hidden>🛠️</span>}>Custom icon.</Banner>
<Banner icon={null}>No icon.</Banner>`,
      previewClassName: 'block',
      render: (
        <div className="flex flex-col">
          <Banner icon={<span aria-hidden>🛠️</span>}>Custom leading icon via the icon slot.</Banner>
          <Banner icon={null}>A plain banner with no leading icon.</Banner>
        </div>
      ),
    },
  ],
  props: [
    {
      component: 'Banner',
      props: [
        {
          prop: 'variant',
          type: "'info' | 'success' | 'warning' | 'destructive'",
          default: "'info'",
          description: 'Semantic color treatment; reuses the alert token scales.',
        },
        {
          prop: 'icon',
          type: 'React.ReactNode',
          description:
            'Leading icon override. undefined uses the variant icon; null/false render none.',
        },
        {
          prop: 'action',
          type: 'React.ReactNode',
          description: 'Right-aligned action slot (link or button).',
        },
        {
          prop: 'onDismiss',
          type: '() => void',
          description: 'When provided, renders a trailing dismiss (×) control.',
        },
      ],
    },
  ],
  accessibility: [
    'Destructive banners render role="alert" (assertive); other variants render role="status" (polite).',
    'Mount banners inside a persistent live region so polite variants are announced; a status element inserted with its content already present is skipped by most screen readers.',
    'The dismiss control is a real button labeled "Dismiss"; the × glyph is aria-hidden.',
  ],
};
