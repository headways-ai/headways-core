import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Table, TableBody, TableHeader, TableRow } from './table';
import { ColumnSettings, DataTableCell, SortableHead, useColumnLayout } from './data-table';
import { Badge } from './badge';

const meta = {
  title: 'UI/DataTable',
  component: SortableHead,
  parameters: {
    docs: {
      description: {
        component:
          'Sorting, resizing, pinning and column visibility over the plain table primitives. The sort and pin affordances appear on hover and stay once used; each header carries a drag handle on its trailing edge. A pinned column holds its edge while the rest of the table scrolls under it. Sort, widths, pins and hidden columns persist per viewer in localStorage.',
      },
    },
  },
} satisfies Meta<typeof SortableHead>;

export default meta;
type Story = StoryObj<typeof meta>;

const KEYS = ['name', 'type', 'version', 'status'] as const;
type Key = (typeof KEYS)[number];
const LABELS: Record<Key, string> = {
  name: 'Name',
  type: 'Type',
  version: 'Version',
  status: 'Status',
};

const rows = [
  {
    id: '1',
    name: 'Sync shared meeting notes to KB',
    type: 'Routine',
    version: '3',
    status: 'Active',
  },
  { id: '2', name: 'Seed deck to KB sync', type: 'Routine', version: '1', status: 'Active' },
  {
    id: '3',
    name: 'summarize our slack today',
    type: 'Task',
    version: null,
    status: 'Needs Action',
  },
  { id: '4', name: 'Headways Wiki', type: 'Knowledge base', version: null, status: 'Active' },
  { id: '5', name: 'Build agent that tells any', type: 'Skill', version: '10', status: 'Active' },
];

function Demo({ storageKey }: { storageKey: string }) {
  const layout = useColumnLayout<Key>(storageKey, {
    columns: KEYS,
    defaultPins: { name: 'left' },
  });
  const sorted = React.useMemo(() => {
    if (!layout.sort) return rows;
    const dir = layout.sort.direction === 'asc' ? 1 : -1;
    const key = layout.sort.key;
    return [...rows].sort((a, b) => {
      if (key === 'version') {
        return (Number(a.version ?? 0) - Number(b.version ?? 0)) * dir;
      }
      return String(a[key]).localeCompare(String(b[key])) * dir;
    });
  }, [layout.sort]);

  return (
    <>
      <div className="mb-2 flex justify-end">
        <ColumnSettings layout={layout} labels={LABELS} />
      </div>
      <Table grid className="table-fixed">
        <TableHeader>
          <TableRow>
            <SortableHead columnKey="name" layout={layout} width={280}>
              Name
            </SortableHead>
            <SortableHead columnKey="type" layout={layout} width={150}>
              Type
            </SortableHead>
            <SortableHead columnKey="version" layout={layout} width={90}>
              Version
            </SortableHead>
            <SortableHead columnKey="status" layout={layout} width={130} align="right">
              Status
            </SortableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((r) => (
            <TableRow key={r.id}>
              <DataTableCell columnKey="name" layout={layout} className="truncate font-semibold">
                {r.name}
              </DataTableCell>
              <DataTableCell
                columnKey="type"
                layout={layout}
                className="text-foreground-lighter truncate text-xs"
              >
                {r.type}
              </DataTableCell>
              <DataTableCell
                columnKey="version"
                layout={layout}
                className="text-foreground-lighter text-xs tabular-nums"
              >
                {r.version ? `v${r.version}` : ''}
              </DataTableCell>
              <DataTableCell columnKey="status" layout={layout} className="text-right">
                <Badge variant="subtle" tone={r.status === 'Needs Action' ? 'warning' : 'neutral'}>
                  {r.status}
                </Badge>
              </DataTableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

/** Hover a header for the sort glyph; drag a header's right edge to resize. */
export const Default: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 760 }}>
      <Demo storageKey="storybook.data-table.default" />
    </div>
  ),
};

/** Narrow enough that the columns have to give, which is what resizing is for. */
export const Narrow: Story = {
  render: () => (
    <div style={{ width: 520 }}>
      <Demo storageKey="storybook.data-table.narrow" />
    </div>
  ),
};
