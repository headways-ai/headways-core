import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@repo/ui/table';
import { Badge } from '@repo/ui/badge';
import type { ComponentDoc } from '../types';
import { TableClickableDemo } from './table-clickable-demo';

const rows = [
  { name: 'Onboarding flow', owner: 'ES', status: 'Active' },
  { name: 'Billing migration', owner: 'KH', status: 'In review' },
  { name: 'Docs restyle', owner: 'MK', status: 'Active' },
];

const mutedRows = [
  { name: 'Onboarding flow', status: 'Active' },
  { name: 'Billing migration', status: 'Completed' },
  { name: 'Legacy importer', status: 'Archived' },
];

export const doc: ComponentDoc = {
  slug: 'table',
  name: 'Table',
  lead: 'Styled semantic table for dense tabular data. Composes native table elements with consistent borders and padding. Defaults to a contained variant (bordered, 8px radius); use variant="flush" for an edge-aligned table with no container. Rows highlight on hover only when they are clickable.',
  importStatement: `import {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
} from '@repo/ui/table';`,
  examples: [
    {
      id: 'default',
      title: 'Default',
      code: `<Table>
  <TableCaption>Active projects this quarter.</TableCaption>
  <TableHeader>
    <TableRow>
      <TableHead>Project</TableHead>
      <TableHead>Owner</TableHead>
      <TableHead className="text-right">Status</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>
    <TableRow>
      <TableCell>Onboarding flow</TableCell>
      <TableCell>ES</TableCell>
      <TableCell className="text-right">
        <Badge variant="success">Active</Badge>
      </TableCell>
    </TableRow>
    {/* ...more rows */}
  </TableBody>
</Table>`,
      previewClassName: 'block',
      render: (
        <Table>
          <TableCaption>Active projects this quarter.</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead>Owner</TableHead>
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.name}>
                <TableCell>{row.name}</TableCell>
                <TableCell>{row.owner}</TableCell>
                <TableCell className="text-right">
                  <Badge variant={row.status === 'Active' ? 'success' : 'muted'}>
                    {row.status}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ),
    },
    {
      id: 'flush',
      title: 'Flush',
      whenToUse:
        'Set variant="flush" to drop the container border and align the first and last cells flush to the row edges (0 outer padding). Use it when the table already sits inside a bordered surface such as a Card.',
      code: `<Table variant="flush">
  <TableHeader>
    <TableRow>
      <TableHead>Project</TableHead>
      <TableHead>Owner</TableHead>
      <TableHead className="text-right">Status</TableHead>
    </TableRow>
  </TableHeader>
  <TableBody>{/* rows */}</TableBody>
</Table>`,
      previewClassName: 'block',
      render: (
        <Table variant="flush">
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead>Owner</TableHead>
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.name}>
                <TableCell>{row.name}</TableCell>
                <TableCell>{row.owner}</TableCell>
                <TableCell className="text-right">
                  <Badge variant={row.status === 'Active' ? 'success' : 'muted'}>
                    {row.status}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ),
    },
    {
      id: 'clickable-rows',
      title: 'Clickable rows',
      whenToUse:
        'Pass onClick to a TableRow and it automatically gets cursor: pointer alongside the row hover; no extra classes needed. Try clicking a row below.',
      code: `<TableBody>
  {rows.map((row) => (
    <TableRow
      key={row.name}
      data-state={selected === row.name ? 'selected' : undefined}
      onClick={() => setSelected(row.name)}
    >
      <TableCell>{row.name}</TableCell>
      <TableCell>{row.owner}</TableCell>
      <TableCell className="text-right">
        <Badge variant={row.status === 'Active' ? 'success' : 'muted'}>{row.status}</Badge>
      </TableCell>
    </TableRow>
  ))}
</TableBody>`,
      previewClassName: 'block',
      render: <TableClickableDemo />,
    },
    {
      id: 'muted-rows',
      title: 'Completed / muted rows',
      whenToUse:
        'Pass muted to a TableRow to dim its content to 50% for entities in a terminal status (Completed, Archived, Expired, …) so active rows read first. Tie it to your status field.',
      code: `<TableBody>
  {rows.map((row) => (
    <TableRow key={row.name} muted={row.status !== 'Active'}>
      <TableCell>{row.name}</TableCell>
      <TableCell>
        <Badge variant={row.status === 'Active' ? 'success' : 'muted'}>{row.status}</Badge>
      </TableCell>
    </TableRow>
  ))}
</TableBody>`,
      previewClassName: 'block',
      render: (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {mutedRows.map((row) => (
              <TableRow key={row.name} muted={row.status !== 'Active'}>
                <TableCell>{row.name}</TableCell>
                <TableCell className="text-right">
                  <Badge variant={row.status === 'Active' ? 'success' : 'muted'}>
                    {row.status}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ),
    },
  ],
  sizes: {
    columns: ['Spec', 'Value'],
    rows: [
      ['Cell padding', '8px (p-2)'],
      ['Header height', '40px (h-10)'],
      ['Header font', '14px (text-sm)'],
      ['Row font', '14px (text-sm)'],
    ],
  },
  props: [
    {
      component: 'Table',
      props: [
        {
          prop: 'variant',
          type: "'contained' | 'flush'",
          default: "'contained'",
          description:
            'contained (default) wraps the table in a border with an 8px radius matching the divider color. flush removes that border and zeroes the outer cell padding so the first and last columns align to the row edges.',
        },
        {
          prop: '...props',
          type: 'native table element props',
          description:
            'Each export wraps its semantic element (table, thead, tbody, tfoot, th, tr, td, caption) and passes every native prop through.',
        },
      ],
    },
    {
      component: 'TableRow',
      props: [
        {
          prop: 'muted',
          type: 'boolean',
          default: 'false',
          description:
            'Dims the row content to 50% opacity for entities in a terminal status (completed, archived, expired). Sets data-muted for styling/testing hooks. Clickable and hover behavior is preserved.',
        },
      ],
    },
  ],
  accessibility: [
    'Semantic table markup gives screen readers row and column context for free.',
    'Use TableCaption to describe what the table contains.',
    'Keep TableHead cells for the header row; they render th elements.',
    'A TableRow with an onClick automatically gets cursor: pointer; for keyboard users also add role="button" and tabIndex={0}.',
  ],
};
