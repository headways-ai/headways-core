import * as React from 'react';
import { useShikiHighlighter, createJavaScriptRegexEngine, isInlineCode } from 'react-shiki/web';
import type { ExtraProps } from 'react-markdown';

// Highlighting is client-side: on the server (and first paint) the raw code
// renders unstyled, then upgrades on mount — no hydration mismatch, just a brief
// plain frame.

const SHIKI_THEME = { light: 'github-light', dark: 'github-dark' } as const;
// The default engine compiles Oniguruma from WASM, which production's CSP
// (`script-src 'self' 'nonce-…'`, no `wasm-unsafe-eval`) blocks — leaving the
// block body empty. The JS regex engine needs no WASM; `forgiving` skips
// grammars it can't compile instead of throwing.
const SHIKI_ENGINE = createJavaScriptRegexEngine({ forgiving: true });
const SHIKI_OPTIONS = { defaultColor: 'light-dark()' as const, engine: SHIKI_ENGINE };

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="text-foreground-lighter hover:text-foreground-default text-2xs rounded px-1.5 py-0.5 font-medium tracking-wide uppercase transition-colors"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export interface CodeBlockProps {
  code: string;
  language?: string;
}

export function CodeBlock({ code, language }: CodeBlockProps) {
  const lang = language || 'text';
  const highlighted = useShikiHighlighter(code, lang, SHIKI_THEME, SHIKI_OPTIONS);
  return (
    <div className="border-default bg-surface-100 not-prose my-3 overflow-hidden rounded-(--radius-md) border">
      <div className="border-muted bg-surface-200 text-foreground-lighter flex items-center justify-between border-b px-3 py-1.5">
        <span className="text-2xs font-mono tracking-wide lowercase">{lang}</span>
        <CopyButton value={code} />
      </div>
      <div className="overflow-x-auto [&_pre]:!m-0 [&_pre]:!bg-transparent [&_pre]:px-3 [&_pre]:py-2.5 [&_pre]:text-sm [&_pre]:leading-relaxed">
        {/* Shiki resolves async and can fail (CSP); paint source so the block is never blank. */}
        {highlighted ?? (
          <pre>
            <code>{code}</code>
          </pre>
        )}
      </div>
    </div>
  );
}

// Inline vs fenced detection follows react-markdown ≥9: the `inline` prop was
// removed, so use `isInlineCode`.
export function MarkdownCode({
  className,
  children,
  node,
  ...props
}: React.ComponentProps<'code'> & ExtraProps) {
  // react-markdown and react-shiki each pull their own hast `Element` type; they
  // are structurally identical, so narrow to isInlineCode's own parameter type.
  const inline = node ? isInlineCode(node as Parameters<typeof isInlineCode>[0]) : false;
  const match = /language-(\w+)/.exec(className || '');
  const code = String(children ?? '').replace(/\n$/, '');

  if (inline) {
    return (
      <code
        className="border-muted bg-surface-200 text-foreground-default rounded border px-1 py-0.5 font-mono text-[0.85em] before:content-none after:content-none"
        {...props}
      >
        {children}
      </code>
    );
  }

  return <CodeBlock code={code} language={match?.[1]} />;
}
