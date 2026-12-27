import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './dialog';

function Harness({ defaultOpen = false }: { defaultOpen?: boolean }) {
  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger>Open</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Test Title</DialogTitle>
          <DialogDescription>Test description</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}

describe('Dialog', () => {
  it('does not render content when closed', () => {
    render(<Harness />);
    expect(screen.queryByText('Test Title')).not.toBeInTheDocument();
  });

  it('opens when trigger is clicked', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByText('Test Title')).toBeInTheDocument();
  });

  it('renders the title with accessible role and description as a11y description', async () => {
    render(<Harness defaultOpen />);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('Test Title')).toBeInTheDocument();
    expect(screen.getByText('Test description')).toBeInTheDocument();
  });

  it('closes on Escape', async () => {
    render(<Harness defaultOpen />);
    expect(await screen.findByText('Test Title')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText('Test Title')).not.toBeInTheDocument();
  });

  it('closes on Close button click', async () => {
    render(<Harness defaultOpen />);
    expect(await screen.findByText('Test Title')).toBeInTheDocument();
    // The default close button has sr-only text "Close"
    const closeButton = screen.getByRole('button', { name: 'Close' });
    await userEvent.click(closeButton);
    expect(screen.queryByText('Test Title')).not.toBeInTheDocument();
  });

  it('hides the default close button when showCloseButton is false', async () => {
    render(
      <Dialog defaultOpen>
        <DialogContent showCloseButton={false}>
          <DialogTitle>NoClose</DialogTitle>
          <DialogDescription>desc</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    expect(await screen.findByText('NoClose')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });
});
