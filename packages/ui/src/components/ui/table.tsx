import * as React from 'react';

import { cn } from '../../utils';

// `flush`'s edge-padding selector beats any px-*/pl-* on a cell — only use inside CardContent; see DESIGN.md § Tables.
function Table({
  className,
  variant = 'contained',
  grid = false,
  children,
  ...props
}: React.ComponentProps<'table'> & {
  variant?: 'contained' | 'flush';
  /**
   * Data-grid mode: what a table needs before a column can be pinned. Sticky
   * cells want `border-collapse: separate` (collapsed borders scroll away from
   * the cell they belong to), which stops a `tr` border painting at all, so the
   * row rule moves onto the cells. Rows also become opaque at every state: a
   * pinned cell takes the row's background with `bg-inherit`, and over a
   * transparent row that resolves to nothing and the body scrolls through it.
   * Opt in per table — a layout or summary table needs none of this.
   */
  grid?: boolean;
}) {
  const flush = variant === 'flush';
  // The caption renders below the bordered container, not inside it. A native
  // <caption> must live inside <table>, so TableCaption is a div we pull out here.
  const items = React.Children.toArray(children);
  const caption = items.find((child) => React.isValidElement(child) && child.type === TableCaption);
  const tableChildren = caption ? items.filter((child) => child !== caption) : items;
  return (
    <div data-slot="table-root" className="w-full">
      <div
        data-slot="table-container"
        data-variant={variant}
        className={cn(
          'relative w-full overflow-auto',
          !flush && 'border-border bg-surface-75 dark:bg-background rounded-lg border',
        )}
      >
        <table
          data-slot="table"
          className={cn(
            'w-full text-sm',
            !flush && '[&_thead]:bg-surface-75 dark:[&_thead]:bg-surface-100',
            flush && '[&_tr>*:first-child]:pl-0 [&_tr>*:last-child]:pr-0',
            grid && [
              'border-separate border-spacing-0',
              // The rule the `tr` border can no longer draw.
              '[&_thead_th]:border-border [&_thead_th]:border-b',
              '[&_tbody_td]:border-border [&_tbody_td]:border-b [&_tbody_tr:last-child_td]:border-b-0',
              // Opaque at rest and on hover, so `bg-inherit` has a real colour
              // to take. The hover tint is solid rather than the usual 50%:
              // inheriting a translucent row colour would paint it twice on a
              // pinned cell and leave a darker seam down the pinned edge.
              flush
                ? '[&_thead_tr]:bg-card [&_tbody_tr]:bg-card'
                : '[&_thead_tr]:bg-surface-75 dark:[&_thead_tr]:bg-surface-100 [&_tbody_tr]:bg-surface-75 dark:[&_tbody_tr]:bg-background',
              '[&_tbody_tr[data-clickable]:hover]:bg-surface-200',
            ],
            className,
          )}
          {...props}
        >
          {tableChildren}
        </table>
      </div>
      {caption}
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return <thead data-slot="table-header" className={cn('[&_tr]:border-b', className)} {...props} />;
}

function TableBody({ className, ...props }: React.ComponentProps<'tbody'>) {
  return (
    <tbody
      data-slot="table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<'tfoot'>) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        'bg-surface-100/50 border-border border-t font-semibold [&>tr]:last:border-b-0',
        className,
      )}
      {...props}
    />
  );
}

// `muted` dims a row's content to 50% for entities in a terminal status
// (completed, archived, expired, …) so active rows read first. Clickable +
// hover behavior is preserved; opacity is intentionally not lifted on hover so
// the resting state stays legible-but-secondary.
function TableRow({
  className,
  muted,
  ...props
}: React.ComponentProps<'tr'> & { muted?: boolean }) {
  return (
    <tr
      data-slot="table-row"
      data-muted={muted || undefined}
      // Named so a grid table can give only the clickable rows an opaque hover
      // without reaching for the cursor class as a proxy.
      data-clickable={props.onClick ? '' : undefined}
      className={cn(
        'data-[state=selected]:bg-surface-200 border-border border-b transition-colors',
        props.onClick && 'hover:bg-surface-200/50 cursor-pointer',
        muted && 'opacity-50',
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'text-foreground-lighter h-10 px-4 text-left align-middle text-sm font-semibold [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]',
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        'p-4 align-middle [&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]',
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="table-caption"
      className={cn('text-muted-foreground mt-3 text-center text-sm', className)}
      {...props}
    />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
