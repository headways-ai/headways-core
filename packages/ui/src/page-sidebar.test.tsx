import { beforeAll, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PageSidebar, RailTooltip, type PageSidebarSection } from './page-sidebar';

// jsdom has no ResizeObserver (Radix popper) or matchMedia (reduced-motion hook).
beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const Icon = (props: React.SVGProps<SVGSVGElement>) => <svg {...props} />;
const sections: PageSidebarSection[] = [
  {
    items: [
      { label: 'Workstreams', href: '/workstreams', icon: Icon },
      { label: 'Sign out', href: '#', icon: Icon, onSelect: () => {} },
    ],
  },
];

describe('PageSidebar section headings', () => {
  it('renders an optional icon next to a section title', () => {
    const SectionIcon = (_props: React.SVGProps<SVGSVGElement>) => (
      <svg data-testid="section-icon" />
    );
    render(
      <PageSidebar
        sections={[
          {
            title: 'Organization',
            titleIcon: SectionIcon,
            items: [{ label: 'General', href: '/general', icon: Icon }],
          },
        ]}
      />,
    );
    expect(screen.getByText('Organization')).toBeInTheDocument();
    expect(screen.getByTestId('section-icon')).toBeInTheDocument();
  });
});

describe('PageSidebar rail', () => {
  it('names rail links without a native title', () => {
    render(<PageSidebar sections={sections} rail />);
    const link = screen.getByRole('link', { name: 'Workstreams' });
    expect(link).not.toHaveAttribute('title');
    expect(screen.getByRole('button', { name: 'Sign out' })).not.toHaveAttribute('title');
  });

  it('shows the label in a tooltip on hover', async () => {
    const user = userEvent.setup();
    render(<PageSidebar sections={sections} rail />);
    await user.hover(screen.getByRole('link', { name: 'Workstreams' }));
    const tooltip = await screen.findByRole('tooltip', {}, { timeout: 3000 });
    expect(tooltip).toHaveTextContent('Workstreams');
  });

  it('shows the label in a tooltip on keyboard focus', async () => {
    const user = userEvent.setup();
    render(<PageSidebar sections={sections} rail />);
    await user.tab();
    expect(screen.getByRole('link', { name: 'Workstreams' })).toHaveFocus();
    const tooltip = await screen.findByRole('tooltip', {}, { timeout: 3000 });
    expect(tooltip).toHaveTextContent('Workstreams');
  });

  it('renders no tooltip wrapper when expanded', async () => {
    const user = userEvent.setup();
    render(<PageSidebar sections={sections} />);
    await user.hover(screen.getByRole('link', { name: 'Workstreams' }));
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('works outside PageSidebar without a tooltip provider', async () => {
    const user = userEvent.setup();
    render(
      <RailTooltip label="Pin sidebar open" rail>
        <button type="button" aria-label="Pin sidebar open" />
      </RailTooltip>,
    );
    await user.hover(screen.getByRole('button', { name: 'Pin sidebar open' }));
    const tooltip = await screen.findByRole('tooltip', {}, { timeout: 3000 });
    expect(tooltip).toHaveTextContent('Pin sidebar open');
  });
});
