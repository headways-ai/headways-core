import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Input } from './input';

describe('Input', () => {
  it('renders with data-slot attribute', () => {
    render(<Input placeholder="email" />);
    const input = screen.getByPlaceholderText('email');
    expect(input).toBeInTheDocument();
    expect(input).toHaveAttribute('data-slot', 'input');
  });

  it('applies type prop', () => {
    render(<Input type="email" placeholder="email" />);
    expect(screen.getByPlaceholderText('email')).toHaveAttribute('type', 'email');
  });

  it('passes through className', () => {
    render(<Input className="custom-cls" placeholder="x" />);
    expect(screen.getByPlaceholderText('x').className).toMatch(/custom-cls/);
  });

  it('accepts user typing', async () => {
    render(<Input placeholder="name" />);
    const input = screen.getByPlaceholderText<HTMLInputElement>('name');
    await userEvent.type(input, 'Eric');
    expect(input.value).toBe('Eric');
  });

  it('honors disabled', async () => {
    render(<Input placeholder="x" disabled />);
    const input = screen.getByPlaceholderText('x');
    expect(input).toBeDisabled();
  });

  it('reflects aria-invalid', () => {
    render(<Input placeholder="x" aria-invalid />);
    expect(screen.getByPlaceholderText('x')).toHaveAttribute('aria-invalid', 'true');
  });

  it('uses controlled value', () => {
    render(<Input value="hello" onChange={() => {}} placeholder="x" />);
    expect(screen.getByPlaceholderText<HTMLInputElement>('x').value).toBe('hello');
  });
});
