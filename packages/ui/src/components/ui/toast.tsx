'use client';

import * as React from 'react';
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useTheme } from '../theme-provider';
import { Toaster as Sonner, type ToasterProps } from 'sonner';

const Toaster = ({ ...props }: ToasterProps) => {
  // resolvedTheme is always 'light' | 'dark'; sonner accepts both.
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme;

  return (
    <Sonner
      theme={theme as ToasterProps['theme']}
      className="toaster group"
      richColors
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': 'var(--radius-md)',
          // Stateful colors mirror the Alert palette: success/info → brand,
          // warning → warning scale, error → destructive scale.
          '--success-bg': 'var(--brand-200)',
          '--success-text': 'var(--brand-700)',
          '--success-border': 'var(--brand-300)',
          '--info-bg': 'var(--brand-200)',
          '--info-text': 'var(--brand-700)',
          '--info-border': 'var(--brand-300)',
          '--warning-bg': 'var(--warning-200)',
          '--warning-text': 'var(--warning-700)',
          '--warning-border': 'var(--warning-300)',
          '--error-bg': 'var(--destructive-200)',
          '--error-text': 'var(--destructive-700)',
          '--error-border': 'var(--destructive-300)',
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
// Re-export the imperative toast API so consuming apps (which do not depend
// on the sonner package directly) can trigger toasts through @repo/ui.
export { toast } from 'sonner';
