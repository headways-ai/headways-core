import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NativeSelect } from './native-select';

const options = (
  <>
    <option value="admin">Admin</option>
    <option value="member">Member</option>
  </>
);

describe('NativeSelect', () => {
  it('renders a real select so uncontrolled forms can read it', () => {
    render(
      <form data-testid="form">
        <NativeSelect name="role" defaultValue="member" aria-label="Role">
          {options}
        </NativeSelect>
      </form>,
    );
    const select = screen.getByLabelText('Role');
    expect(select.tagName).toBe('SELECT');
    expect(new FormData(screen.getByTestId('form') as HTMLFormElement).get('role')).toBe('member');
  });

  it('reserves room for the chevron instead of letting it sit on the text', () => {
    render(
      <NativeSelect aria-label="Role" defaultValue="admin">
        {options}
      </NativeSelect>,
    );
    const select = screen.getByLabelText('Role');
    expect(select.className).toMatch(/appearance-none/);
    expect(select.className).toMatch(/pr-8/);
    expect(select.className).toMatch(/pl-3/);
  });

  it('takes its height from the shared control ladder', () => {
    render(
      <NativeSelect aria-label="Role" size="md">
        {options}
      </NativeSelect>,
    );
    const select = screen.getByLabelText('Role');
    expect(select).toHaveAttribute('data-size', 'md');
    expect(select.className).toMatch(/\bh-8\b/);
  });

  it('puts className on the wrapper so width classes work', () => {
    const { container } = render(
      <NativeSelect aria-label="Role" className="w-[140px]">
        {options}
      </NativeSelect>,
    );
    expect(container.firstElementChild?.className).toMatch(/w-\[140px\]/);
  });

  it('releases the mobile touch target at the sm breakpoint', () => {
    render(
      <NativeSelect aria-label="Role" touchTarget>
        {options}
      </NativeSelect>,
    );
    const cls = screen.getByLabelText('Role').className;
    expect(cls).toMatch(/min-h-11/);
    expect(cls).toMatch(/sm:min-h-0/);
  });

  it('fires onChange with the picked value', async () => {
    const onChange = vi.fn();
    render(
      <NativeSelect aria-label="Role" defaultValue="member" onChange={onChange}>
        {options}
      </NativeSelect>,
    );
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'admin');
    expect(onChange).toHaveBeenCalled();
    expect((screen.getByLabelText('Role') as HTMLSelectElement).value).toBe('admin');
  });

  it('forwards required and id, and a label resolves across the wrapper', () => {
    render(
      <>
        <label htmlFor="role-field">Role</label>
        <NativeSelect id="role-field" name="role" required>
          {options}
        </NativeSelect>
      </>,
    );
    const select = screen.getByLabelText('Role');
    expect(select).toBeRequired();
    expect(select).toHaveAttribute('id', 'role-field');
  });

  it('keeps the chevron out of the accessible name', () => {
    render(
      <NativeSelect aria-label="Role" defaultValue="admin">
        {options}
      </NativeSelect>,
    );
    expect(screen.getByLabelText('Role').tagName).toBe('SELECT');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('drives a controlled value through onChange', async () => {
    function Controlled() {
      const [value, setValue] = React.useState('member');
      return (
        <NativeSelect aria-label="Role" value={value} onChange={(e) => setValue(e.target.value)}>
          {options}
        </NativeSelect>
      );
    }
    render(<Controlled />);
    const select = screen.getByLabelText('Role') as HTMLSelectElement;
    expect(select.value).toBe('member');
    await userEvent.selectOptions(select, 'admin');
    expect(select.value).toBe('admin');
  });

  it('lets a wrapper width class beat the base layout classes', () => {
    const { container } = render(
      <NativeSelect aria-label="Role" className="w-full">
        {options}
      </NativeSelect>,
    );
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toMatch(/w-full/);
    expect(wrapper.className).not.toMatch(/w-fit/);
  });

  it('releases the mobile touch target at md when asked', () => {
    render(
      <NativeSelect aria-label="Role" touchTarget="md">
        {options}
      </NativeSelect>,
    );
    const cls = screen.getByLabelText('Role').className;
    expect(cls).toMatch(/min-h-11/);
    expect(cls).toMatch(/md:min-h-0/);
    expect(cls).not.toMatch(/sm:min-h-0/);
  });

  it('forwards disabled', () => {
    render(
      <NativeSelect aria-label="Role" disabled>
        {options}
      </NativeSelect>,
    );
    expect(screen.getByLabelText('Role')).toBeDisabled();
  });
});
