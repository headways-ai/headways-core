import './global.css';
import { Providers } from '@/components/providers';
import type { ReactNode } from 'react';

export const metadata = {
  title: {
    default: 'Headways Docs',
    template: '%s | Headways Docs',
  },
  description: 'Documentation for the Headways AI fluency platform and design system.',
};

// Synchronous boot script that runs in <head> before any CSS paints. Reads
// the stored theme preference and sets data-theme + .dark on <html>; default
// is LIGHT when nothing is stored. Mirrors getThemeBootScript() from
// @repo/ui/theme-provider (storage key 'headways-theme'). Inlined as a
// literal because importing that module from a Server Component would
// evaluate React.createContext on the server.
const THEME_BOOT_SCRIPT = `(function(){try{var k="headways-theme";var d="light";var s=null;try{s=localStorage.getItem(k);}catch(e){}var t=(s==='light'||s==='dark'||s==='system')?s:d;var r=t;if(t==='system'){r=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}var h=document.documentElement;h.setAttribute('data-theme',r);if(r==='dark'){h.classList.add('dark');}else{h.classList.remove('dark');}h.style.colorScheme=r;}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // suppressHydrationWarning: the boot script mutates <html> before React
    // hydrates, so the data-theme/class attributes legitimately differ from
    // the SSR output. React 19 limits the warning suppression to this element.
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body className="bg-background text-foreground antialiased">
        {/* Plain inline script (not next/script): it must execute synchronously
            before the body paints to prevent a theme flash; beforeInteractive
            defers inline scripts through the framework bootstrap. First child
            of <body> rather than <head> so React 19 dev doesn't re-render it
            client-side when the boot script has already flipped <html> to dark. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
