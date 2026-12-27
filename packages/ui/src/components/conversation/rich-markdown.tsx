import * as React from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isInlineCode } from 'react-shiki/web';

import { cn } from '../../utils';
import { MarkdownCode } from './code-block';
import { MarkdownTable } from './table-block';
import { Callout } from './callout';
import { completeMarkdown } from './complete-markdown';
import { MentionPill } from './mention-pill';

/**
 * A file reference the host surface can open (in a preview pane, etc.).
 * Structural minimum so @repo/ui stays decoupled from FileResource/KB shapes;
 * the route supplies richer objects and casts at the boundary.
 */
export interface FileLinkTarget {
  id: string;
}

export interface FileLinkResolverProps {
  /** Resolve a workspace-relative path to an openable file; null = not one. */
  resolveFileTarget?: (path: string) => FileLinkTarget | null;
  /** Open a resolved file target (click handler). */
  onOpenFileTarget?: (target: FileLinkTarget) => void;
}

function safeUrlTransform(url: string): string {
  // Preserve `user:<id>` mention URLs so they reach the `a` component for
  // pill rendering (defaultUrlTransform strips non-http(s) schemes). `ws:`
  // gets the same treatment for workspace-file links — and `ws://` (websocket
  // URLs) passes through intact to the generic-anchor branch rather than being
  // sanitized to a dead `href=""`.
  if (url.startsWith('user:') || url.startsWith('ws:')) return url;
  const transformed = defaultUrlTransform(url);
  return /^https?:\/\//i.test(transformed) ? transformed : '';
}

/** `ws:<workspace-relative path>` — a `ws:` with no `//` (a websocket URL would carry one). */
export function isWsFileHref(href: string): boolean {
  return href.startsWith('ws:') && !href.startsWith('ws://');
}

// Path-shaped tokens for the bare-text scan, split on whitespace/URL
// punctuation so each validation is linearly bounded — the old single greedy
// regex backtracked exponentially on a long word run in an agent-echoed log.
const BARE_TOKEN_RE = /[\w@./-]{1,300}/g;
// Path tail shape `name.ext` behind optional `seg/` segments; anchored at the
// end so `a.b.c`, `v1.2.3`, and `3.30pm` don't read as paths. Deliberately
// loose — the resolver's existence check is the real false-positive gate.
const BARE_PATH_RE = /(?:[\w@.-]+\/)*[\w@-]+\.[a-z0-9]{1,5}$/;

/**
 * A candidate must start after start-of-text, whitespace, or an opening
 * bracket/quote — kills mid-URL matches like `example.com/a.md` (its
 * segments follow `/`, which is not an allowed prefix).
 */
const ALLOWED_BARE_PREFIX = /^$|[\s("'>]/;

interface BarePathCandidate {
  path: string;
  start: number;
  end: number;
}

export function barePathCandidates(text: string): BarePathCandidate[] {
  const out: BarePathCandidate[] = [];
  for (const m of text.matchAll(BARE_TOKEN_RE)) {
    const raw = m[0];
    const path = raw.replace(/^\/+/, '');
    if (!BARE_PATH_RE.test(path)) continue;
    const at = m.index ?? 0;
    const before = text.slice(0, at);
    if (!ALLOWED_BARE_PREFIX.test(before)) continue;
    if (before.trimEnd().endsWith('/')) continue;
    out.push({ path, start: at + (raw.length - path.length), end: at + raw.length });
  }
  return out;
}

/**
 * remark pass: split text nodes at resolved bare-path matches, minting
 * `link` nodes with a reserved `ws:` href so the shared `a` handler renders
 * them like any other file link. Runs on mdast, so code spans, code fences,
 * and link destinations (their own node types) are naturally excluded.
 */
function remarkFileLinks(fileLinks: FileLinkResolverProps) {
  const resolve = fileLinks.resolveFileTarget;
  return () => (tree: { children?: unknown[] } & Record<string, unknown>) => {
    if (!resolve) return;
    const walk = (node: { children?: unknown[] }) => {
      if (!node.children) return;
      node.children = node.children.flatMap((raw) => {
        const child = raw as {
          type?: string;
          value?: string;
          children?: unknown[];
        };
        if (child.type === 'text' && typeof child.value === 'string') {
          const parts: unknown[] = [];
          let cursor = 0;
          for (const { path, start, end } of barePathCandidates(child.value)) {
            if (!resolve(path)) continue;
            if (start > cursor)
              parts.push({ type: 'text', value: child.value.slice(cursor, start) });
            parts.push({
              type: 'link',
              url: `ws:${path}`,
              children: [{ type: 'text', value: child.value.slice(start, end) }],
            });
            cursor = end;
          }
          if (parts.length === 0) return [child];
          if (cursor < child.value.length) {
            parts.push({ type: 'text', value: child.value.slice(cursor) });
          }
          return parts;
        }
        // Link labels stay plain — a ws: link nested inside an existing anchor
        // renders <button> inside <a> and both handlers fire on one click.
        if (child.type !== 'link') walk(child as never);
        return [child];
      });
    };
    walk(tree);
  };
}

/** Link-styled in-page control (files are pane state, not routes — no href). */
function FileLinkSpan({
  children,
  onOpen,
  className,
}: {
  children: React.ReactNode;
  onOpen?: () => void;
  className?: string;
}) {
  if (!onOpen) {
    return (
      <span
        className={cn(
          'text-primary cursor-help underline decoration-dotted underline-offset-2',
          className,
        )}
        title="File not found"
      >
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'text-primary focus-visible:ring-ring cursor-pointer rounded-sm hover:underline focus-visible:ring-2 focus-visible:outline-none',
        className,
      )}
    >
      {children}
    </button>
  );
}

// Fold a standalone '@' (or text ending in '@') immediately preceding a
// `user:` link into the link itself, so the @ renders inside the pill instead
// of as a stray character before it. Runs on the mdast tree before react-markdown
// turns links into <a>.
function remarkFoldMentionAt() {
  return (tree: { children?: unknown[] } & Record<string, unknown>) => {
    const walk = (node: { children?: unknown[] } & Record<string, unknown>) => {
      if (!node.children) return;
      for (const child of node.children) walk(child as never);
      const cleaned: unknown[] = [];
      const kids = node.children as Array<{
        type: string;
        value?: string;
        url?: string;
        data?: Record<string, unknown>;
      }>;
      for (let i = 0; i < kids.length; i++) {
        const cur = kids[i]!;
        const next = kids[i + 1];
        if (
          cur.type === 'text' &&
          next?.type === 'link' &&
          typeof next.url === 'string' &&
          next.url.startsWith('user:') &&
          typeof cur.value === 'string' &&
          cur.value.endsWith('@')
        ) {
          if (cur.value.length > 1) cleaned.push({ type: 'text', value: cur.value.slice(0, -1) });
          cleaned.push(next);
          i++;
        } else {
          cleaned.push(cur);
        }
      }
      node.children = cleaned;
    };
    walk(tree);
  };
}

export interface RichMarkdownProps extends FileLinkResolverProps {
  /** While streaming, pass the cumulative text so far. */
  source: string;
  streaming?: boolean;
  className?: string;
  /** Per-element overrides, merged over the base block map. */
  components?: Components;
  /** Resolve a mentioned userId to { name, image } for the pill avatar. When
   *  omitted, the pill renders with the name from the markdown text only. */
  resolveMention?: (userId: string) => { name: string; image?: string | null } | null;
}

// `pre` is unwrapped (CodeBlock renders its own container) so fenced code isn't
// double-wrapped in a `<pre>`.
function buildBaseComponents(
  resolveMention?: RichMarkdownProps['resolveMention'],
  fileLinks?: FileLinkResolverProps,
): Components {
  return {
    code: MarkdownCode,
    pre: ({ children }) => <>{children}</>,
    table: MarkdownTable,
    // `ws:` passes urlTransform for file links, but there is no workspace-image
    // surface — render alt text rather than a broken <img src="ws:…">.
    img: ({ src, alt, ...props }) => {
      if (typeof src === 'string' && isWsFileHref(src)) {
        return alt ? <span>{alt}</span> : null;
      }
      return <img {...props} src={src} alt={alt} />;
    },
    blockquote: ({ children }) => <Callout>{children}</Callout>,
    a: ({ href, children, ...props }) => {
      if (href && href.startsWith('user:')) {
        const userId = href.slice('user:'.length);
        const text = extractText(children);
        const resolved = resolveMention?.(userId);
        const name = resolved?.name ?? text;
        return <MentionPill userId={userId} name={`@${name}`} image={resolved?.image ?? null} />;
      }
      if (href && isWsFileHref(href) && fileLinks?.resolveFileTarget) {
        // Markdown destinations percent-encode spaces/non-ASCII; decode, but a
        // stray '%' (e.g. `100%.md`) must fall back to the raw slice, not throw.
        const raw = href.slice('ws:'.length);
        let path = raw;
        try {
          path = decodeURIComponent(raw);
        } catch {
          path = raw;
        }
        const target = fileLinks.resolveFileTarget(path);
        const label = extractText(children) || path;
        if (target) {
          return (
            <FileLinkSpan onOpen={() => fileLinks.onOpenFileTarget?.(target)}>{label}</FileLinkSpan>
          );
        }
        // Explicitly linked but gone (deleted / never saved) — keep the visual
        // affordance so a stale reference is visible, not silently plain.
        return <FileLinkSpan>{label}</FileLinkSpan>;
      }
      return (
        <a {...props} href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    },
  };
}

function extractText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(extractText).join('');
  if (React.isValidElement(children))
    return extractText((children.props as { children?: React.ReactNode }).children);
  return '';
}

export function RichMarkdown({
  source,
  streaming,
  className,
  components,
  resolveMention,
  resolveFileTarget,
  onOpenFileTarget,
}: RichMarkdownProps) {
  const fileLinks = React.useMemo<FileLinkResolverProps>(
    () => ({ resolveFileTarget, onOpenFileTarget }),
    [resolveFileTarget, onOpenFileTarget],
  );
  const base = React.useMemo(
    () => buildBaseComponents(resolveMention, fileLinks),
    [resolveMention, fileLinks],
  );
  // Whole-value inline code that resolves to a file renders as a link; anything
  // else keeps the ordinary code span. The resolve happens BEFORE choosing, so an
  // unresolved path (or no resolver) still renders its text — never an empty slot.
  const withCode = React.useMemo<Components>(
    () => ({
      ...base,
      code: (props) => {
        // Inline only — same detection MarkdownCode itself uses (react-markdown
        // ≥9 dropped the `inline` prop).
        const inline = props.node
          ? isInlineCode(props.node as Parameters<typeof isInlineCode>[0])
          : false;
        const code = inline ? String(props.children ?? '') : '';
        const target =
          code && !/[\n\r]/.test(code) ? (fileLinks.resolveFileTarget?.(code) ?? null) : null;
        if (target) {
          return (
            <FileLinkSpan
              className="border-muted bg-surface-200 text-primary rounded border px-1 py-0.5 font-mono text-[0.85em]"
              onOpen={() => fileLinks.onOpenFileTarget?.(target)}
            >
              {code}
            </FileLinkSpan>
          );
        }
        return <MarkdownCode {...props} />;
      },
    }),
    [base, fileLinks],
  );
  const merged = components ? { ...withCode, ...components } : withCode;
  // While streaming, close open tokens so partial markdown renders monotonically.
  const rendered = streaming ? completeMarkdown(source) : source;

  return (
    <div className={cn('rich-markdown', className)} data-streaming={streaming ? '' : undefined}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkFoldMentionAt, remarkFileLinks(fileLinks)]}
        urlTransform={safeUrlTransform}
        components={merged}
      >
        {rendered}
      </ReactMarkdown>
    </div>
  );
}

export default RichMarkdown;
