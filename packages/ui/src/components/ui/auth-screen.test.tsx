import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthScreen } from './auth-screen';

// The ASCII wave backdrop measures itself, reads prefers-reduced-motion, and
// animates on a frame loop; jsdom has none of those APIs.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.requestAnimationFrame ??= ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0) as unknown as number) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame ??= ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
});

/** The light-theme image hides under `.dark`; the dark one shows only there. */
function logoFor(theme: 'light' | 'dark') {
  const img = screen
    .getAllByAltText('Headways')
    .find((el) => el.className.includes(theme === 'light' ? 'dark:hidden' : 'dark:block'));
  return img?.getAttribute('src');
}

describe('AuthScreen', () => {
  it('renders the title as the heading, with the description below it', () => {
    render(
      <AuthScreen title="Sign in with email" description="We send a one-time link to your inbox.">
        <button type="button">Continue</button>
      </AuthScreen>,
    );
    expect(screen.getByRole('heading', { name: 'Sign in with email' })).toBeInTheDocument();
    expect(screen.getByText('We send a one-time link to your inbox.')).toBeInTheDocument();
  });

  it('omits the back control on a first step', () => {
    render(
      <AuthScreen title="Currently invite-only">
        <button type="button">Continue</button>
      </AuthScreen>,
    );
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('puts the back control directly above the heading and calls onBack', async () => {
    const onBack = vi.fn();
    render(
      <AuthScreen title="Sign in with account" onBack={onBack}>
        <button type="button">Sign in</button>
      </AuthScreen>,
    );
    const back = screen.getByRole('button', { name: 'Back' });
    const heading = screen.getByRole('heading', { name: 'Sign in with account' });
    expect(back.nextElementSibling).toBe(heading);
    // 44px touch target on phones.
    expect(back.className).toContain('size-11');

    await userEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('takes a custom accessible name for the back control', () => {
    render(
      <AuthScreen title="Check your email" onBack={() => {}} backLabel="Use another method">
        <p>Sent.</p>
      </AuthScreen>,
    );
    expect(screen.getByRole('button', { name: 'Use another method' })).toBeInTheDocument();
  });

  it('renders a logomark per theme so the dark surface gets its own artwork', () => {
    render(
      <AuthScreen
        title="Currently invite-only"
        logoSrcOnLight="/logomark__dark.svg"
        logoSrcOnDark="/logomark__light.svg"
      >
        <button type="button">Continue</button>
      </AuthScreen>,
    );
    expect(logoFor('light')).toBe('/logomark__dark.svg');
    expect(logoFor('dark')).toBe('/logomark__light.svg');
  });

  it('reuses logoSrcOnLight for the dark surface when no dark artwork is given', () => {
    render(
      <AuthScreen title="Currently invite-only" logoSrcOnLight="/logomark__dark.svg">
        <button type="button">Continue</button>
      </AuthScreen>,
    );
    expect(logoFor('light')).toBe('/logomark__dark.svg');
    expect(logoFor('dark')).toBe('/logomark__dark.svg');
  });

  it('left-aligns the card contents', () => {
    render(
      <AuthScreen title="Currently invite-only">
        <button type="button">Continue</button>
      </AuthScreen>,
    );
    const heading = screen.getByRole('heading', { name: 'Currently invite-only' });
    const content = heading.closest('[data-slot="card-content"]');
    expect(content?.className).toContain('text-left');
  });
});
