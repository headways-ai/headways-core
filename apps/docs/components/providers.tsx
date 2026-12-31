'use client';

import { ThemeProvider } from '@repo/ui/theme-provider';
import type { ReactNode } from 'react';

/**
 * Client boundary for the shared ThemeProvider (@repo/ui ships without
 * 'use client' directives because apps/web is a plain SPA). Drives runtime
 * theme updates, localStorage persistence, and cross-tab sync. First paint
 * is handled by the inline boot script in app/layout.tsx.
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider defaultTheme="light" attribute="data-theme">
      {children}
    </ThemeProvider>
  );
}
