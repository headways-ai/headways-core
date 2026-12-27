import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
} from './table';
import { Badge } from './badge';

const meta = {
  title: 'UI/Table',
  component: Table,
} satisfies Meta<typeof Table>;

export default meta;
type Story = StoryObj<typeof meta>;

const rows = [
  { id: 'INV001', status: 'Paid', method: 'Credit Card', amount: '$250.00' },
  { id: 'INV002', status: 'Pending', method: 'PayPal', amount: '$150.00' },
  { id: 'INV003', status: 'Unpaid', method: 'Bank Transfer', amount: '$350.00' },
  { id: 'INV004', status: 'Paid', method: 'Credit Card', amount: '$450.00' },
  { id: 'INV005', status: 'Paid', method: 'PayPal', amount: '$550.00' },
];

export const Default: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 640 }}>
      <Table>
        <TableCaption>A list of recent invoices.</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Method</TableHead>
            <TableHead style={{ textAlign: 'right' }}>Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell style={{ fontWeight: 'var(--font-weight-semibold)' }}>{r.id}</TableCell>
              <TableCell>
                <Badge
                  variant={
                    r.status === 'Paid'
                      ? 'success'
                      : r.status === 'Pending'
                        ? 'warning'
                        : 'destructive'
                  }
                >
                  {r.status}
                </Badge>
              </TableCell>
              <TableCell>{r.method}</TableCell>
              <TableCell style={{ textAlign: 'right' }}>{r.amount}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={3}>Total</TableCell>
            <TableCell style={{ textAlign: 'right' }}>$1,750.00</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  ),
};

const tasks = [
  { id: 'T1', task: 'Review skill: incident-response v0.6.0', status: 'Active' },
  { id: 'T2', task: 'Review skill: pr-summarizer v1.3.0', status: 'Completed' },
  { id: 'T3', task: 'Approve connector: slack', status: 'Archived' },
];

// `muted` dims rows whose entity is in a terminal status so active work reads
// first. Tie it to your status field (Completed, Archived, Expired, …).
export const MutedRows: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 640 }}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Task</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasks.map((t) => (
            <TableRow key={t.id} muted={t.status !== 'Active'}>
              <TableCell>{t.task}</TableCell>
              <TableCell>
                <Badge variant={t.status === 'Active' ? 'success' : 'muted'}>{t.status}</Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  ),
};

export const Empty: Story = {
  render: () => (
    <div style={{ width: '100%', maxWidth: 480 }}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell
              colSpan={2}
              style={{ textAlign: 'center', color: 'var(--foreground-muted)' }}
            >
              No results.
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  ),
};

export const VariantsGrid: Story = {
  render: () => (
    <div
      style={{ display: 'flex', flexDirection: 'column', gap: 24, width: '100%', maxWidth: 640 }}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Col 1</TableHead>
            <TableHead>Col 2</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>A</TableCell>
            <TableCell>B</TableCell>
          </TableRow>
          <TableRow>
            <TableCell>C</TableCell>
            <TableCell>D</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  ),
};
