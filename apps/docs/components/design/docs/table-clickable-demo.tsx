'use client';

import { useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@repo/ui/table';
import { Badge } from '@repo/ui/badge';

const rows = [
  { name: 'Onboarding flow', owner: 'ES', status: 'Active' },
  { name: 'Billing migration', owner: 'KH', status: 'In review' },
  { name: 'Docs restyle', owner: 'MK', status: 'Active' },
];

/**
 * Client demo: a TableRow with an onClick auto-gets cursor: pointer. The handler
 * lives here (not in the server-rendered doc registry) so no function crosses
 * the RSC boundary.
 */
export function TableClickableDemo() {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Project</TableHead>
          <TableHead>Owner</TableHead>
          <TableHead className="text-right">Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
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
      </TableBody>
    </Table>
  );
}
