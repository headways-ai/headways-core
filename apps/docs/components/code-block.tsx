'use client';

import { useState } from 'react';

/**
 * Standalone code block with a copy button. Used for import statements and
 * code samples that have no live preview attached (preview + code pairs use
 * ComponentPreview instead).
 */
export function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  function copyCode() {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      data-slot="code-block"
      className="not-prose border-border bg-surface-75 group my-4 flex items-center justify-between gap-3 rounded-lg border py-2 pr-2 pl-4"
    >
      <pre className="overflow-x-auto text-[13px] leading-relaxed">
        <code>{code}</code>
      </pre>
      <button
        type="button"
        onClick={copyCode}
        className="text-foreground-muted hover:bg-surface-200 hover:text-foreground shrink-0 cursor-pointer rounded-md p-1.5 opacity-0 transition-[opacity,color,background-color] group-hover:opacity-100 focus-visible:opacity-100"
        aria-label="Copy code"
      >
        {copied ? (
          <svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
          >
            <rect x={9} y={9} width={13} height={13} rx={2} ry={2} />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
        )}
      </button>
    </div>
  );
}
