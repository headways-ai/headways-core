import { describe, expect, it, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from './tooltip';
import { TruncatedText } from './truncated-text';

// jsdom has no ResizeObserver; Radix's popper uses it to size the tooltip.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

// The provider is normally hoisted by the consumer (e.g. KbNavTree); the tests
// render TruncatedText standalone, so wrap each case in one.
function renderWithProvider(ui: React.ReactElement) {
  return render(<TooltipProvider delayDuration={0}>{ui}</TooltipProvider>);
}

describe('TruncatedText', () => {
  it('renders the full text in the DOM even when visually clipped', () => {
    renderWithProvider(<TruncatedText text="a-very-long-knowledge-base-page-name.md" />);
    expect(screen.getByText('a-very-long-knowledge-base-page-name.md')).toBeInTheDocument();
  });

  it('shows a tooltip on hover', async () => {
    const user = userEvent.setup();
    renderWithProvider(<TruncatedText text="incident-response-escalation-matrix.md" />);

    await user.hover(screen.getByText('incident-response-escalation-matrix.md'));
    const tooltip = await screen.findByRole('tooltip', {}, { timeout: 3000 });
    expect(tooltip).toHaveTextContent('incident-response-escalation-matrix.md');
  });

  it('shows the full path in the tooltip when tooltip is provided', async () => {
    const user = userEvent.setup();
    renderWithProvider(<TruncatedText text="deploy.md" tooltip="Engineering/Deploy/deploy.md" />);

    await user.hover(screen.getByText('deploy.md'));
    const tooltip = await screen.findByRole('tooltip', {}, { timeout: 3000 });
    expect(tooltip).toHaveTextContent('Engineering/Deploy/deploy.md');
  });

  it('drops the native title so the OS tooltip never doubles the styled one', () => {
    renderWithProvider(<TruncatedText text="charter.md" />);
    expect(screen.getByText('charter.md')).not.toHaveAttribute('title');
  });
});
