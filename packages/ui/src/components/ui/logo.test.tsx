import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Logo, darkLogoSrc, hasLogo, logoName, logoSrc } from './logo';

describe('logo resolvers', () => {
  it('resolves a known brand through the manifest', () => {
    expect(logoSrc('arcjet')).toBe('/connector-logos/arcjet.png');
    expect(hasLogo('arcjet')).toBe(true);
    expect(logoName('arcjet')).toBe('Arcjet');
  });

  it('resolves provider variant aliases to the base brand file', () => {
    expect(logoSrc('com-zomato-mcp')).toBe(logoSrc('zomato'));
  });

  it('falls back to the <brand>.svg convention for unknown brands', () => {
    expect(hasLogo('not-a-brand')).toBe(false);
    expect(logoSrc('not-a-brand')).toBe('/connector-logos/not-a-brand.svg');
    expect(logoSrc('weird brand?')).toBe('/connector-logos/weird%20brand%3F.svg');
  });

  it('exposes dark variants only for brands that ship one', () => {
    expect(darkLogoSrc('enigma')).toBe('/connector-logos/enigma.dark.svg');
    expect(darkLogoSrc('arcjet')).toBeNull();
  });

  it('treats Object.prototype member names as unknown brands', () => {
    expect(hasLogo('constructor')).toBe(false);
    expect(hasLogo('toString')).toBe(false);
    expect(logoName('constructor')).toBe('constructor');
    expect(logoSrc('constructor')).toBe('/connector-logos/constructor.svg');
    expect(darkLogoSrc('valueOf')).toBeNull();
  });
});

describe('Logo', () => {
  it('names the mark on the span so the name survives theme swap and fallback', () => {
    const { container } = render(<Logo brand="arcjet" />);
    expect(screen.getByRole('img', { name: 'Arcjet' })).toHaveAttribute('data-slot', 'logo');
    const img = container.querySelector('img');
    expect(img).toHaveAttribute('src', '/connector-logos/arcjet.png');
    expect(img).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps the accessible name on the initial badge when src is null', () => {
    render(<Logo brand="some-remote-mcp" name="Some Remote" src={null} />);
    expect(screen.getByRole('img', { name: 'Some Remote' })).toHaveTextContent('S');
  });

  it('lets callers mark a row logo decorative via aria-hidden', () => {
    render(<Logo brand="arcjet" aria-hidden />);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('stays unnamed in full layout where the adjacent label names it', () => {
    render(<Logo brand="some-remote-mcp" name="Some Remote" src={null} layout="full" />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('Some Remote')).toBeInTheDocument();
  });

  it('recovers from a failed load when the brand changes', () => {
    const { container, rerender } = render(<Logo brand="arcjet" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    rerender(<Logo brand="android" />);
    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      '/connector-logos/android.png',
    );
  });
});
