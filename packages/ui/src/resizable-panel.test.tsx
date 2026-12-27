import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PanelResizeHandle, useResizablePanel, type PanelSide } from './resizable-panel';

function Panel({ side, inset }: { side: PanelSide; inset?: 'straddle' | 'inside' }) {
  const { containerRef, width, dragging, handleProps } = useResizablePanel<HTMLDivElement>({
    storageKey: 'test:panel',
    min: 200,
    max: 400,
    defaultWidth: 300,
    side,
  });
  return (
    <div ref={containerRef} style={{ width }} data-testid="panel">
      <PanelResizeHandle
        handleProps={handleProps}
        side={side}
        label="Resize panel"
        dragging={dragging}
        inset={inset}
      />
    </div>
  );
}

beforeEach(() => localStorage.clear());

describe('PanelResizeHandle', () => {
  it('is a focusable vertical separator carrying the current width', () => {
    render(<Panel side="right" />);
    const handle = screen.getByRole('separator', { name: 'Resize panel' });
    expect(handle.getAttribute('aria-orientation')).toBe('vertical');
    expect(handle.getAttribute('aria-valuenow')).toBe('300');
    expect(handle.tabIndex).toBe(0);
  });

  it('rests invisible and lights the border line on hover, focus and drag', () => {
    render(<Panel side="right" />);
    const line = screen.getByRole('separator').firstElementChild as HTMLElement;
    expect(line.className).toContain('bg-transparent');
    expect(line.className).toContain('w-px');
    expect(line.className).toContain('black_10%,black_90%');
    for (const state of ['group-hover:', 'group-focus-visible:', 'group-data-[dragging]:']) {
      expect(line.className).toContain(`${state}bg-foreground-lighter`);
    }
  });

  it('straddles the edge by default and sits inside a clipping card on request', () => {
    const { unmount } = render(<Panel side="right" />);
    expect(screen.getByRole('separator').className).toContain('-right-1.5');
    unmount();
    render(<Panel side="left" inset="inside" />);
    const handle = screen.getByRole('separator');
    expect(handle.className).toContain('left-0');
    // Clear of the card's rounded corners.
    const line = handle.firstElementChild as HTMLElement;
    expect(line.className).toContain('inset-y-2');
    // Over the inner card's border, flush to the container edge.
    expect(line.className).toContain('left-0');
  });

  it('steps the width with the arrow keys, inverted for a left edge, and persists it', () => {
    render(<Panel side="left" />);
    const handle = screen.getByRole('separator');
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(handle.getAttribute('aria-valuenow')).toBe('316');
    expect(localStorage.getItem('test:panel')).toBe('316');
  });

  it('clamps to the bounds', () => {
    render(<Panel side="right" />);
    const handle = screen.getByRole('separator');
    for (let i = 0; i < 20; i++) fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle.getAttribute('aria-valuenow')).toBe('400');
  });
});
