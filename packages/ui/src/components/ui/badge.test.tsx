import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { Badge } from './badge';

describe('Badge', () => {
  it('renders children', () => {
    render(<Badge>Active</Badge>);
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('applies the default variant data attribute', () => {
    render(<Badge>Default</Badge>);
    expect(screen.getByText('Default')).toHaveAttribute('data-variant', 'default');
  });

  describe('subtle variant', () => {
    it('auto-renders a tone-colored status dot and tinted pill', () => {
      const { container } = render(
        <Badge variant="subtle" tone="destructive">
          Failed
        </Badge>,
      );
      const badge = container.querySelector('[data-slot="badge"]')!;
      expect(badge).toHaveAttribute('data-variant', 'subtle');
      expect(badge).toHaveTextContent('Failed');
      const dot = badge.querySelector('[data-slot="status-dot"]');
      expect(dot).toBeTruthy();
      expect(dot!.className).toMatch(/bg-destructive/);
      expect(badge.className).toMatch(/bg-destructive\/10/);
    });

    it('honors the size axis — the pill scales, no rectangular px-1/text-sm leaks in', () => {
      const { container, rerender } = render(
        <Badge variant="subtle" tone="success">
          Working
        </Badge>,
      );
      const cls = () => container.querySelector('[data-slot="badge"]')!.className;
      // default size: the compound recipe (px-2.5 / text-2xs) wins the base
      // size classes (px-1 / text-sm) via tailwind-merge.
      expect(cls()).toMatch(/text-2xs/);
      expect(cls()).toMatch(/px-2\.5/);
      expect(cls()).not.toMatch(/text-sm/);
      expect(cls()).not.toMatch(/(^|\s)px-1(\s|$)/);
      // sm + lg actually change the rendered size now.
      rerender(
        <Badge variant="subtle" size="sm" tone="success">
          Working
        </Badge>,
      );
      expect(cls()).toMatch(/text-3xs/);
      expect(cls()).toMatch(/(^|\s)px-2(\s|$)/);
      rerender(
        <Badge variant="subtle" size="lg" tone="success">
          Working
        </Badge>,
      );
      expect(cls()).toMatch(/(^|\s)text-xs(\s|$)/);
      expect(cls()).toMatch(/px-3/);
    });

    it('pulses the dot only when `pulse` is set', () => {
      const { container, rerender } = render(
        <Badge variant="subtle" tone="success">
          Done
        </Badge>,
      );
      expect(container.querySelector('[data-slot="status-dot"]')!.className).not.toMatch(
        /animate-pulse/,
      );
      rerender(
        <Badge variant="subtle" tone="success" pulse>
          Working
        </Badge>,
      );
      const dot = container.querySelector('[data-slot="status-dot"]')!;
      expect(dot.className).toMatch(/animate-pulse/);
      expect(dot.className).toMatch(/bg-primary/);
    });

    it('renders no status dot for non-subtle variants', () => {
      const { container } = render(<Badge variant="destructive">Failed</Badge>);
      expect(container.querySelector('[data-slot="status-dot"]')).toBeNull();
    });
  });

  describe('asChild', () => {
    it('slots badge props onto a single element child', () => {
      render(
        <Badge asChild variant="outline">
          <a href="/tags/design">design</a>
        </Badge>,
      );
      const link = screen.getByRole('link', { name: 'design' });
      expect(link).toHaveAttribute('data-slot', 'badge');
      expect(link.className).toMatch(/inline-flex/);
    });

    it('renders on the server without throwing', () => {
      /* Regression: a null sibling next to {children} made Slot count two
         child slots and throw "Slot failed to slot onto its children" during
         SSR, which 500ed every page rendering an asChild Badge. */
      expect(() =>
        renderToString(
          <Badge asChild variant="outline">
            <a href="/tags/design">design</a>
          </Badge>,
        ),
      ).not.toThrow();
    });

    it('skips the subtle status dot when slotting', () => {
      const { container } = render(
        <Badge asChild variant="subtle" tone="warning">
          <a href="/status">In progress</a>
        </Badge>,
      );
      expect(container.querySelector('[data-slot="status-dot"]')).toBeNull();
    });
  });

  describe('back-compat aliases', () => {
    /* The `link` variant is documented in badge.tsx as a legacy Headways alias
       preserved for back-compat so existing call sites still type-check. It
       must still render and apply a non-empty class list matching its recipe
       in the cva config. */
    it('renders the `link` legacy alias with link recipe classes', () => {
      render(<Badge variant="link">Link</Badge>);
      const el = screen.getByText('Link');
      expect(el).toHaveAttribute('data-variant', 'link');
      expect(el.className.trim().length).toBeGreaterThan(0);
      expect(el.className).toMatch(/text-primary/);
      expect(el.className).toMatch(/underline-offset-4/);
    });
  });
});
