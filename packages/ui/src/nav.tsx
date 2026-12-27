'use client';

import * as React from 'react';

import { cn } from './utils';

type AnchorProps = React.AnchorHTMLAttributes<HTMLAnchorElement>;
export type LinkComponent = React.ComponentType<AnchorProps & { href: string }>;

const DefaultLink: LinkComponent = ({ href, children, ...rest }) => (
  <a href={href} {...rest}>
    {children}
  </a>
);

export interface NavLink {
  href: string;
  label: string;
}

interface NavProps {
  links: NavLink[];
  brand?: React.ReactNode;
  className?: string;
  /**
   * Optional anchor-compatible link component. Defaults to a plain <a>.
   * Pass a React Router `Link` or Next.js `Link` to integrate routing.
   */
  linkComponent?: LinkComponent;
  /**
   * Current URL path used to compute the active item. Pass `useLocation().pathname`
   * (React Router) or `usePathname()` (Next.js) at the call site.
   */
  currentPath?: string;
}

export function Nav({
  links,
  brand,
  className,
  linkComponent: LinkCmp = DefaultLink,
  currentPath = '',
}: NavProps) {
  const isActive = (href: string) =>
    href === '/' ? currentPath === '/' : currentPath.startsWith(href);

  return (
    <nav
      data-slot="nav"
      aria-label="Main navigation"
      className={cn(
        'border-border bg-dash-sidebar/80 fixed top-0 z-50 w-full border-b backdrop-blur-sm',
        className,
      )}
    >
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6">
        <LinkCmp href="/" className="text-foreground text-base font-semibold tracking-tight">
          {brand ?? 'Headways'}
        </LinkCmp>
        <div className="flex gap-6">
          {links.map((link) => {
            const active = isActive(link.href);
            return (
              <LinkCmp
                key={link.href}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'text-sm transition-colors',
                  active ? 'text-foreground' : 'text-foreground-lighter hover:text-foreground',
                )}
              >
                {link.label}
              </LinkCmp>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
