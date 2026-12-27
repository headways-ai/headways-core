import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AppLayout, AppSidebar, AppTopBar, AppMain, NavItem, NavGroup } from './app-shell';

describe('AppShell', () => {
  it('AppLayout renders children with the layout data-slot', () => {
    const { container } = render(
      <AppLayout>
        <div>child</div>
      </AppLayout>,
    );
    expect(container.querySelector('[data-slot="app-layout"]')).toBeInTheDocument();
    expect(screen.getByText('child')).toBeInTheDocument();
  });

  it('AppSidebar renders nav children with the aria label', () => {
    render(
      <AppSidebar>
        <NavItem href="#">Item</NavItem>
      </AppSidebar>,
    );
    expect(screen.getByRole('complementary', { name: 'Main navigation' })).toBeInTheDocument();
  });

  it('AppSidebar renders header and footer when provided', () => {
    render(
      <AppSidebar header={<div>header-slot</div>} footer={<div>footer-slot</div>}>
        <NavItem href="#">Item</NavItem>
      </AppSidebar>,
    );
    expect(screen.getByText('header-slot')).toBeInTheDocument();
    expect(screen.getByText('footer-slot')).toBeInTheDocument();
  });

  it('AppSidebar omits header/footer regions when not provided', () => {
    render(
      <AppSidebar>
        <NavItem href="#">Item</NavItem>
      </AppSidebar>,
    );
    expect(screen.queryByText(/header-slot|footer-slot/)).not.toBeInTheDocument();
  });

  it('AppTopBar renders with the topbar data-slot and a banner role', () => {
    render(<AppTopBar>top</AppTopBar>);
    const banner = screen.getByRole('banner');
    expect(banner).toHaveAttribute('data-slot', 'app-topbar');
    expect(banner).toHaveTextContent('top');
  });

  it('AppMain renders as a <main> element', () => {
    render(<AppMain>body</AppMain>);
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('data-slot', 'app-main');
    expect(main).toHaveTextContent('body');
  });

  it('NavItem applies the active data attribute and classes', () => {
    render(
      <NavItem href="#" active>
        Active
      </NavItem>,
    );
    const link = screen.getByRole('link', { name: 'Active' });
    expect(link).toHaveAttribute('data-active', 'true');
    expect(link.className).toMatch(/bg-accent/);
  });

  it('NavItem omits data-active when inactive', () => {
    render(<NavItem href="#">Inactive</NavItem>);
    const link = screen.getByRole('link', { name: 'Inactive' });
    expect(link).not.toHaveAttribute('data-active');
  });

  it('NavGroup renders an uppercase label when provided', () => {
    render(
      <NavGroup label="Workspace">
        <NavItem href="#">Item</NavItem>
      </NavGroup>,
    );
    expect(screen.getByText('Workspace')).toBeInTheDocument();
  });

  it('AppShell composes into a coherent layout', () => {
    render(
      <AppLayout>
        <AppSidebar>
          <NavGroup label="Group">
            <NavItem href="#" active>
              Active
            </NavItem>
            <NavItem href="#">Other</NavItem>
          </NavGroup>
        </AppSidebar>
        <AppMain>
          <AppTopBar>Top</AppTopBar>
          <div>Body</div>
        </AppMain>
      </AppLayout>,
    );
    expect(screen.getByRole('complementary')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent('Top');
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Active' })).toHaveAttribute('data-active', 'true');
  });
});
