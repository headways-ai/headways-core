import * as React from 'react';
import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Table, TableBody, TableCell, TableHeader, TableRow } from './table';
import {
  ColumnSettings,
  DataTableCell,
  SortableHead,
  sortRowsBy,
  stickyOffsets,
  useColumnLayout,
  MIN_COLUMN_WIDTH,
  type PinSide,
} from './data-table';

const KEYS = ['name', 'outcome'] as const;
type Key = (typeof KEYS)[number];

const STORAGE = 'test.table';

const LABELS: Record<Key, string> = { name: 'Name', outcome: 'Outcome' };

function Harness({
  columns = KEYS,
  defaultPins,
}: {
  columns?: readonly Key[];
  defaultPins?: Partial<Record<Key, PinSide>>;
}) {
  const layout = useColumnLayout<Key>(STORAGE, { columns, defaultPins });
  return (
    <>
      <output data-testid="sort">
        {layout.sort ? `${layout.sort.key}:${layout.sort.direction}` : 'none'}
      </output>
      <ColumnSettings layout={layout} labels={LABELS} />
      <Table grid>
        <TableHeader>
          <TableRow>
            {columns.map((k) => (
              <SortableHead key={k} columnKey={k} layout={layout} width={120}>
                {LABELS[k]}
              </SortableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            {columns.map((k) => (
              <DataTableCell key={k} columnKey={k} layout={layout} data-testid={`cell-${k}`}>
                v
              </DataTableCell>
            ))}
          </TableRow>
        </TableBody>
      </Table>
    </>
  );
}

const sortText = () => screen.getByTestId('sort').textContent;

beforeEach(() => {
  window.localStorage.clear();
});

describe('useColumnLayout sorting', () => {
  it('cycles a column descending, then ascending, then off', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(sortText()).toBe('none');
    await user.click(screen.getByTestId('sort-name'));
    expect(sortText()).toBe('name:desc');
    await user.click(screen.getByTestId('sort-name'));
    expect(sortText()).toBe('name:asc');
    // The third click clears it, so the caller's own ordering stays reachable.
    await user.click(screen.getByTestId('sort-name'));
    expect(sortText()).toBe('none');
  });

  it('starts a different column fresh at descending', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('sort-name'));
    await user.click(screen.getByTestId('sort-name'));
    expect(sortText()).toBe('name:asc');
    await user.click(screen.getByTestId('sort-outcome'));
    expect(sortText()).toBe('outcome:desc');
  });

  it('marks the sorted column with aria-sort and leaves the others unset', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('sort-name'));
    const heads = screen.getAllByRole('columnheader');
    expect(heads[0]).toHaveAttribute('aria-sort', 'descending');
    expect(heads[1]).not.toHaveAttribute('aria-sort');
  });
});

describe('useColumnLayout persistence', () => {
  it('restores a stored sort', () => {
    window.localStorage.setItem(
      STORAGE,
      JSON.stringify({ sort: { key: 'outcome', direction: 'asc' }, widths: {} }),
    );
    render(<Harness />);
    expect(sortText()).toBe('outcome:asc');
  });

  it('writes the viewer choice back', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('sort-outcome'));
    const stored = JSON.parse(window.localStorage.getItem(STORAGE) ?? '{}');
    expect(stored.sort).toEqual({ key: 'outcome', direction: 'desc' });
  });

  it('does not erase stored state on first paint', () => {
    // The read and write effects share a flush, so an unguarded write would
    // persist the defaults before the restored state had re-rendered.
    window.localStorage.setItem(
      STORAGE,
      JSON.stringify({ sort: { key: 'outcome', direction: 'asc' }, widths: { name: 300 } }),
    );
    render(<Harness />);
    const stored = JSON.parse(window.localStorage.getItem(STORAGE) ?? '{}');
    expect(stored.sort).toEqual({ key: 'outcome', direction: 'asc' });
    expect(stored.widths).toEqual({ name: 300 });
  });

  it('drops a stored sort key the table no longer has', () => {
    // A renamed or removed column otherwise leaves a sort nothing answers to:
    // no glyph, no ordering, and indistinguishable from an unsorted table.
    window.localStorage.setItem(
      STORAGE,
      JSON.stringify({ sort: { key: 'type', direction: 'desc' }, widths: {} }),
    );
    render(<Harness />);
    expect(sortText()).toBe('none');
  });

  it('keeps a stored key that is still a column', () => {
    window.localStorage.setItem(
      STORAGE,
      JSON.stringify({ sort: { key: 'name', direction: 'desc' }, widths: {} }),
    );
    render(<Harness />);
    expect(sortText()).toBe('name:desc');
  });

  it('restores stored pins and visibility', () => {
    window.localStorage.setItem(
      STORAGE,
      JSON.stringify({ sort: null, widths: {}, pins: { name: 'left' }, hidden: { outcome: true } }),
    );
    render(<Harness />);
    expect(screen.getByTestId('cell-name')).toHaveAttribute('data-pinned', 'left');
    expect(screen.queryByTestId('cell-outcome')).toBeNull();
  });

  it('drops a stored pin for a column the table no longer has', () => {
    // A pin held for a missing column would reserve an offset against nothing
    // and push every column pinned after it sideways.
    window.localStorage.setItem(
      STORAGE,
      JSON.stringify({ sort: null, widths: {}, pins: { type: 'left' } }),
    );
    render(<Harness />);
    expect(screen.getByTestId('cell-name')).not.toHaveAttribute('data-pinned');
  });

  it('survives unreadable stored state', () => {
    window.localStorage.setItem(STORAGE, 'not json');
    render(<Harness />);
    expect(sortText()).toBe('none');
  });
});

describe('SortableHead resize handle', () => {
  it('names the column it resizes', () => {
    render(<Harness />);
    expect(screen.getByTestId('resize-name')).toHaveAttribute('aria-label', 'Resize Name column');
  });

  it('is reachable and reports its bounds', () => {
    render(<Harness />);
    const handle = screen.getByTestId('resize-outcome');
    expect(handle).toHaveAttribute('tabindex', '0');
    expect(handle).toHaveAttribute('aria-valuemin', String(MIN_COLUMN_WIDTH));
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
  });

  it('resizes from the keyboard, accumulating repeats', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const handle = screen.getByTestId('resize-outcome');
    handle.focus();
    const widthNow = () =>
      JSON.parse(window.localStorage.getItem(STORAGE) ?? '{}').widths?.outcome as number;

    await user.keyboard('{ArrowRight}');
    const afterOne = widthNow();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    const afterThree = widthNow();

    // Each press must move the column again. A stale closure would recompute
    // the same value every time, so three presses would land where one did.
    // Asserted relatively because jsdom reports every rendered width as 0.
    expect(afterThree).toBe(afterOne + 16);
  });

  it('steps further with Shift held', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const handle = screen.getByTestId('resize-outcome');
    handle.focus();
    const widthNow = () =>
      JSON.parse(window.localStorage.getItem(STORAGE) ?? '{}').widths?.outcome as number;
    await user.keyboard('{ArrowRight}');
    const plain = widthNow();
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(widthNow()).toBe(plain + 32);
  });

  it('never goes below the floor', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const handle = screen.getByTestId('resize-name');
    handle.focus();
    await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}');
    const stored = JSON.parse(window.localStorage.getItem(STORAGE) ?? '{}');
    expect(stored.widths.name).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH);
  });

  it('does not sort when the handle is clicked', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('resize-name'));
    expect(sortText()).toBe('none');
  });
});

describe('stickyOffsets', () => {
  const COLS = ['a', 'b', 'c', 'd'] as const;
  type C = (typeof COLS)[number];
  const measured: Partial<Record<C, number>> = { a: 100, b: 50, c: 70, d: 90 };

  it('leaves a loose column with no offset', () => {
    const out = stickyOffsets<C>(COLS, { a: 'left' }, {}, measured, {});
    expect(out.b).toBeUndefined();
  });

  it('accumulates left pins along the column order', () => {
    const out = stickyOffsets<C>(COLS, { a: 'left', b: 'left' }, {}, measured, {});
    expect(out.a).toBe(0);
    expect(out.b).toBe(100);
  });

  it('accumulates right pins against the column order', () => {
    const out = stickyOffsets<C>(COLS, { c: 'right', d: 'right' }, {}, measured, {});
    // The last column sits flush right; the one before it clears that width.
    expect(out.d).toBe(0);
    expect(out.c).toBe(90);
  });

  it('gives a hidden pinned column no offset and no width', () => {
    // Otherwise a hidden column reserves space and every pin after it is off
    // by its width.
    const out = stickyOffsets<C>(COLS, { a: 'left', b: 'left' }, { a: true }, measured, {});
    expect(out.a).toBeUndefined();
    expect(out.b).toBe(0);
  });

  it('falls back to the declared width before the column is measured', () => {
    const out = stickyOffsets<C>(COLS, { a: 'left', b: 'left' }, {}, {}, { a: 140 });
    expect(out.b).toBe(140);
  });

  it('treats an unmeasured, undeclared column as zero rather than NaN', () => {
    const out = stickyOffsets<C>(COLS, { a: 'left', b: 'left' }, {}, {}, {});
    expect(out.b).toBe(0);
  });
});

describe('column pinning', () => {
  it('starts from the table default and marks header and cell alike', () => {
    render(<Harness defaultPins={{ name: 'left' }} />);
    expect(screen.getAllByRole('columnheader')[0]).toHaveAttribute('data-pinned', 'left');
    expect(screen.getByTestId('cell-name')).toHaveAttribute('data-pinned', 'left');
  });

  it('pins from the header control and remembers the choice', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('pin-outcome'));
    await user.click(screen.getByRole('button', { name: 'Pin right' }));
    expect(screen.getByTestId('cell-outcome')).toHaveAttribute('data-pinned', 'right');
    const stored = JSON.parse(window.localStorage.getItem(STORAGE) ?? '{}');
    expect(stored.pins).toEqual({ outcome: 'right' });
  });

  it('unpins when the same side is chosen again', async () => {
    const user = userEvent.setup();
    render(<Harness defaultPins={{ name: 'left' }} />);
    await user.click(screen.getByTestId('pin-name'));
    await user.click(screen.getByRole('button', { name: 'Pin left' }));
    expect(screen.getByTestId('cell-name')).not.toHaveAttribute('data-pinned');
  });
});

describe('column visibility', () => {
  it('hides a column from the header and every row at once', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('column-settings'));
    await user.click(screen.getByTestId('column-toggle-outcome'));
    expect(screen.queryByTestId('cell-outcome')).toBeNull();
    expect(screen.queryByTestId('sort-outcome')).toBeNull();
  });

  it('remembers what the viewer turned off', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('column-settings'));
    await user.click(screen.getByTestId('column-toggle-outcome'));
    const stored = JSON.parse(window.localStorage.getItem(STORAGE) ?? '{}');
    expect(stored.hidden).toEqual({ outcome: true });
  });

  it('refuses to turn the last column off', async () => {
    // A table of nothing gives the viewer no way to reason back out of it.
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByTestId('column-settings'));
    await user.click(screen.getByTestId('column-toggle-outcome'));
    await user.click(screen.getByTestId('column-toggle-name'));
    expect(screen.getByTestId('cell-name')).toBeInTheDocument();
  });
});

describe('sortRowsBy', () => {
  type Row = { name: string; size: number | null; on: boolean };
  const rows: Row[] = [
    { name: 'beta', size: 2, on: true },
    { name: 'Alpha', size: 10, on: false },
    { name: 'gamma', size: null, on: true },
  ];
  const accessors = {
    name: (r: Row) => r.name,
    size: (r: Row) => r.size,
    on: (r: Row) => r.on,
  };

  it('keeps the caller ordering when nothing is sorted', () => {
    expect(sortRowsBy(rows, null, accessors).map((r) => r.name)).toEqual([
      'beta',
      'Alpha',
      'gamma',
    ]);
  });

  it('keeps the caller ordering for a column with no accessor', () => {
    const out = sortRowsBy(rows, { key: 'missing', direction: 'asc' }, accessors as never);
    expect(out.map((r) => r.name)).toEqual(['beta', 'Alpha', 'gamma']);
  });

  it('compares text case-insensitively', () => {
    const out = sortRowsBy(rows, { key: 'name', direction: 'asc' }, accessors);
    expect(out.map((r) => r.name)).toEqual(['Alpha', 'beta', 'gamma']);
  });

  it('compares numbers by value, not as text', () => {
    // '10' sorts before '2' as a string; the column means the number.
    const out = sortRowsBy(rows, { key: 'size', direction: 'asc' }, accessors);
    expect(out.map((r) => r.size)).toEqual([2, 10, null]);
  });

  it('keeps empty values last in both directions', () => {
    const asc = sortRowsBy(rows, { key: 'size', direction: 'asc' }, accessors);
    const desc = sortRowsBy(rows, { key: 'size', direction: 'desc' }, accessors);
    expect(asc[asc.length - 1]!.size).toBeNull();
    expect(desc[desc.length - 1]!.size).toBeNull();
  });

  it('is stable for equal values', () => {
    const out = sortRowsBy(rows, { key: 'on', direction: 'desc' }, accessors);
    expect(out.filter((r) => r.on).map((r) => r.name)).toEqual(['beta', 'gamma']);
  });

  it('does not mutate the input', () => {
    const copy = [...rows];
    sortRowsBy(rows, { key: 'name', direction: 'asc' }, accessors);
    expect(rows).toEqual(copy);
  });
});

describe('sortRowsBy with dates', () => {
  type Ev = { at: Date };
  const rows: Ev[] = [
    { at: new Date('2026-03-01') },
    { at: new Date('2026-01-02') },
    { at: new Date('2026-02-10') },
  ];

  it('orders by the instant, not the locale string', () => {
    // As text, "2026-01-02" vs "2026-03-01" happens to sort right; a formatted
    // date would not, so the comparison has to be on the Date itself.
    const out = sortRowsBy(rows, { key: 'at', direction: 'asc' }, { at: (r: Ev) => r.at });
    expect(out.map((r) => r.at.getUTCMonth())).toEqual([0, 1, 2]);
  });

  it('reverses on desc', () => {
    const out = sortRowsBy(rows, { key: 'at', direction: 'desc' }, { at: (r: Ev) => r.at });
    expect(out.map((r) => r.at.getUTCMonth())).toEqual([2, 1, 0]);
  });
});
