import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from './button';

describe('Button', () => {
  it('opts into the mobile touch target without pinning desktop height', () => {
    render(<Button touchTarget>Tap</Button>);
    const cls = screen.getByRole('button').className;
    expect(cls).toMatch(/min-h-11/);
    expect(cls).toMatch(/sm:min-h-0/);
    expect(cls).toMatch(/h-9/);
  });

  it('renders children', () => {
    render(<Button>Click me</Button>);
    expect(screen.getByRole('button', { name: 'Click me' })).toBeInTheDocument();
  });

  it('applies the default variant data attribute', () => {
    render(<Button>Default</Button>);
    expect(screen.getByRole('button')).toHaveAttribute('data-variant', 'default');
  });

  it('applies variant classes per the variant prop', () => {
    render(<Button variant="destructive">Delete</Button>);
    const btn = screen.getByRole('button');
    expect(btn).toHaveAttribute('data-variant', 'destructive');
    expect(btn.className).toMatch(/bg-destructive/);
  });

  it('applies the overlay-hover fill to ghost buttons', () => {
    render(<Button variant="ghost">Expand</Button>);
    const cls = screen.getByRole('button').className;
    expect(cls).toMatch(/hover:bg-\[var\(--background-overlay-hover\)\]/);
    expect(cls).not.toMatch(/hover:bg-accent/);
  });

  it('lets a call site replace the ghost hover fill', () => {
    render(
      <Button variant="ghost" className="hover:bg-transparent">
        Expand
      </Button>,
    );
    const cls = screen.getByRole('button').className;
    expect(cls).toMatch(/hover:bg-transparent/);
    expect(cls).not.toMatch(/hover:bg-\[var\(--background-overlay-hover\)\]/);
  });

  it('applies size classes per the size prop', () => {
    render(<Button size="sm">Small</Button>);
    const btn = screen.getByRole('button');
    expect(btn).toHaveAttribute('data-size', 'sm');
    expect(btn.className).toMatch(/h-7/);
  });

  it('forwards disabled to the underlying element', () => {
    render(<Button disabled>Disabled</Button>);
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('respects aria-label for accessibility', () => {
    render(<Button aria-label="close dialog">X</Button>);
    expect(screen.getByRole('button', { name: 'close dialog' })).toBeInTheDocument();
  });

  it('fires onClick when activated', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not fire onClick when disabled', async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Go
      </Button>,
    );
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders as a custom element when asChild is true', () => {
    render(
      <Button asChild>
        <a href="/x">Link</a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Link' });
    expect(link).toHaveAttribute('data-slot', 'button');
  });

  describe('back-compat legacy sizes', () => {
    /* Pin the padding and the `default` alias that bare call sites still rely on. */
    it('renders the `xs` legacy size with expected sizing classes', () => {
      render(<Button size="xs">XS</Button>);
      const btn = screen.getByRole('button');
      expect(btn).toHaveAttribute('data-size', 'xs');
      expect(btn.className).toMatch(/h-6/);
      expect(btn.className).toMatch(/px-2/);
    });

    it('renders the `2xl` size with expected sizing classes', () => {
      render(<Button size="2xl">2XL</Button>);
      const btn = screen.getByRole('button');
      expect(btn).toHaveAttribute('data-size', '2xl');
      expect(btn.className).toMatch(/h-12/);
      expect(btn.className).toMatch(/px-8/);
    });

    it('renders the `xl` size on the 40px rung', () => {
      render(<Button size="xl">XL</Button>);
      expect(screen.getByRole('button').className).toMatch(/h-10/);
    });

    it('renders the deprecated `default` alias on the `lg` rung', () => {
      render(<Button size="default">Default</Button>);
      const btn = screen.getByRole('button');
      expect(btn).toHaveAttribute('data-size', 'default');
      expect(btn.className).toMatch(/h-9/);
    });

    it('renders the `icon-xs` legacy size with expected sizing classes', () => {
      render(
        <Button size="icon-xs" aria-label="x">
          x
        </Button>,
      );
      const btn = screen.getByRole('button');
      expect(btn).toHaveAttribute('data-size', 'icon-xs');
      expect(btn.className).toMatch(/size-6/);
    });
  });
});
