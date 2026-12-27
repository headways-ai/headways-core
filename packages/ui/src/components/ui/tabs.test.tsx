import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './tabs';

function Harness({ orientation = 'horizontal' as 'horizontal' | 'vertical' }) {
  return (
    <Tabs defaultValue="a" orientation={orientation}>
      <TabsList>
        <TabsTrigger value="a">Tab A</TabsTrigger>
        <TabsTrigger value="b">Tab B</TabsTrigger>
        <TabsTrigger value="c">Tab C</TabsTrigger>
      </TabsList>
      <TabsContent value="a">Panel A</TabsContent>
      <TabsContent value="b">Panel B</TabsContent>
      <TabsContent value="c">Panel C</TabsContent>
    </Tabs>
  );
}

describe('Tabs', () => {
  it('renders the default selected tab content', () => {
    render(<Harness />);
    expect(screen.getByText('Panel A')).toBeInTheDocument();
  });

  it('marks active tab with data-state=active', () => {
    render(<Harness />);
    expect(screen.getByRole('tab', { name: 'Tab A' })).toHaveAttribute('data-state', 'active');
    expect(screen.getByRole('tab', { name: 'Tab B' })).toHaveAttribute('data-state', 'inactive');
  });

  it('switches tabs on click', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('tab', { name: 'Tab B' }));
    expect(screen.getByRole('tab', { name: 'Tab B' })).toHaveAttribute('data-state', 'active');
    expect(screen.getByText('Panel B')).toBeInTheDocument();
  });

  it('supports arrow key navigation (horizontal)', async () => {
    render(<Harness />);
    const tabA = screen.getByRole('tab', { name: 'Tab A' });
    tabA.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Tab B' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Tab C' })).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Tab B' })).toHaveFocus();
  });

  it('supports arrow key navigation (vertical)', async () => {
    render(<Harness orientation="vertical" />);
    const tabA = screen.getByRole('tab', { name: 'Tab A' });
    tabA.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('tab', { name: 'Tab B' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('tab', { name: 'Tab A' })).toHaveFocus();
  });

  it('reflects orientation on the root', () => {
    const { container } = render(<Harness orientation="vertical" />);
    const root = container.querySelector('[data-slot="tabs"]');
    expect(root).toHaveAttribute('data-orientation', 'vertical');
  });

  it('applies line variant via TabsList', () => {
    render(
      <Tabs defaultValue="a">
        <TabsList variant="line">
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
        <TabsContent value="a">A</TabsContent>
      </Tabs>,
    );
    const list = screen.getByRole('tablist');
    expect(list).toHaveAttribute('data-variant', 'line');
  });
});
