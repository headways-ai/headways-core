'use client';

import { useState, type ReactNode } from 'react';

export function ComponentPreview({
  children,
  code,
  className,
}: {
  children: ReactNode;
  code?: string;
  className?: string;
}) {
  const [view, setView] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);

  function copyCode() {
    if (!code) return;
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="not-prose border-border my-6 overflow-hidden rounded-lg border">
      {/* Tab bar */}
      <div className="border-border bg-surface-75 flex items-center justify-between border-b px-4">
        <div className="flex">
          <button
            type="button"
            onClick={() => setView('preview')}
            className={`cursor-pointer border-b-2 px-3 py-2.5 text-[13px] font-semibold transition-colors ${
              view === 'preview'
                ? 'border-foreground text-foreground'
                : 'text-foreground-muted hover:text-foreground-light border-transparent'
            }`}
          >
            Preview
          </button>
          {code && (
            <button
              type="button"
              onClick={() => setView('code')}
              className={`cursor-pointer border-b-2 px-3 py-2.5 text-[13px] font-semibold transition-colors ${
                view === 'code'
                  ? 'border-foreground text-foreground'
                  : 'text-foreground-muted hover:text-foreground-light border-transparent'
              }`}
            >
              Code
            </button>
          )}
        </div>
        {code && (
          <button
            type="button"
            onClick={copyCode}
            className="text-foreground-muted hover:bg-surface-200 hover:text-foreground cursor-pointer rounded-md p-1.5 transition-colors"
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
        )}
      </div>

      {/* Content */}
      {view === 'preview' ? (
        <div
          className={`bg-surface-75 min-h-[140px] gap-4 p-8 ${className ?? 'flex items-center justify-center'}`}
        >
          {children}
        </div>
      ) : (
        <div className="bg-surface-75 overflow-x-auto p-4">
          <pre className="text-[13px] leading-relaxed">
            <code>{code}</code>
          </pre>
        </div>
      )}
    </div>
  );
}
