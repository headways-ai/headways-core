import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Button } from './button';
import { CONTROL_HEIGHT_PX, CONTROL_SIZES, controlHeight } from './control-size';
import { Input } from './input';
import { NativeSelect } from './native-select';
import { Select, SelectTrigger, SelectValue } from './select';

describe('control size ladder', () => {
  it('maps each rung to the documented pixel height', () => {
    const tailwindPx: Record<string, number> = {
      'h-6': 24,
      'h-7': 28,
      'h-8': 32,
      'h-9': 36,
      'h-10': 40,
      'h-12': 48,
    };
    for (const size of CONTROL_SIZES) {
      expect(tailwindPx[controlHeight[size]]).toBe(CONTROL_HEIGHT_PX[size]);
    }
  });

  it.each(CONTROL_SIZES)(
    'renders Button, Input and NativeSelect at the same height (%s)',
    (size) => {
      const height = controlHeight[size];
      render(
        <>
          <Button size={size}>Go</Button>
          <Input size={size} aria-label="field" />
          <NativeSelect size={size} aria-label="picker">
            <option value="a">a</option>
          </NativeSelect>
        </>,
      );
      const matcher = new RegExp(`(^| )${height}( |$)`);
      expect(screen.getByRole('button', { name: 'Go' }).className).toMatch(matcher);
      expect(screen.getByLabelText('field').className).toMatch(matcher);
      expect(screen.getByLabelText('picker').className).toMatch(matcher);
    },
  );

  it('puts the Radix SelectTrigger on the same ladder', () => {
    render(
      <Select>
        <SelectTrigger size="md" aria-label="radix">
          <SelectValue placeholder="pick" />
        </SelectTrigger>
      </Select>,
    );
    expect(screen.getByLabelText('radix').className).toMatch(/(^| )h-8( |$)/);
  });

  it('keeps bare controls on the lg rung, so existing pages are unchanged', () => {
    render(
      <>
        <Button>Go</Button>
        <Input aria-label="field" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Go' }).className).toMatch(/(^| )h-9( |$)/);
    expect(screen.getByLabelText('field').className).toMatch(/(^| )h-9( |$)/);
  });
});
