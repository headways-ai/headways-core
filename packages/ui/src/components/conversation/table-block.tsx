import * as React from 'react';
import type { ExtraProps } from 'react-markdown';

// The hover "Copy" action yields TSV so the table pastes straight into
// Sheets/Excel.
export function MarkdownTable({ children }: React.ComponentProps<'table'> & ExtraProps) {
  const ref = React.useRef<HTMLTableElement>(null);
  const [copied, setCopied] = React.useState(false);

  const copyTsv = () => {
    const table = ref.current;
    if (!table) return;
    const tsv = Array.from(table.querySelectorAll('tr'))
      .map((row) =>
        Array.from(row.querySelectorAll('th,td'))
          .map((cell) => cell.textContent?.trim() ?? '')
          .join('\t'),
      )
      .join('\n');
    void navigator.clipboard?.writeText(tsv).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  return (
    <div className="not-prose group relative my-3">
      <button
        type="button"
        onClick={copyTsv}
        className="border-default bg-surface-100 text-foreground-lighter hover:text-foreground-default text-2xs absolute top-1.5 right-1.5 z-10 rounded border px-1.5 py-0.5 font-medium tracking-wide uppercase opacity-0 transition-opacity group-hover:opacity-100"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      <div className="border-default overflow-x-auto rounded-(--radius-md) border">
        <table
          ref={ref}
          className="w-full border-collapse text-left text-sm [&_tbody_tr]:border-t [&_tbody_tr]:border-(--border-muted) [&_tbody_tr:nth-child(even)]:bg-(--background-surface-200) [&_td]:px-3 [&_td]:py-1.5 [&_th]:sticky [&_th]:top-0 [&_th]:bg-(--background-surface-300) [&_th]:px-3 [&_th]:py-2 [&_th]:font-semibold [&_th]:text-(--foreground-default)"
        >
          {children}
        </table>
      </div>
    </div>
  );
}
