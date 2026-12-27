import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

/* ────────────────────────────────────────────────────────────────────────────
 * Local re-implementation of the apps/web AgentChatDrawer for Storybook.
 *
 * apps/web is a React Router app without its own Storybook configuration, and
 * importing across the app boundary into a @repo/ui story breaks the
 * monorepo's package isolation. The actual component lives at
 * apps/web/app/components/skills/AgentChatDrawer.tsx and shares this exact
 * prop surface. Changes here must mirror that file.
 * ────────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileTextIcon, XIcon, SendIcon } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../../utils';

type ChatRole = 'user' | 'assistant';
type ChatMessage = {
  id: string;
  role: ChatRole;
  text: string;
  createdAt: string;
  pinnedAnchor?: { text: string; startOffset: number; endOffset: number };
  suggestion?: {
    id: string;
    filePath: string;
    originalText: string;
    proposedText: string;
  };
};
type AgentChatDrawerProps = {
  open: boolean;
  filePath: string;
  messages: ChatMessage[];
  pinnedAnchor: { text: string; startOffset: number; endOffset: number } | null;
  pending?: boolean;
  onSend: (text: string) => void;
  onClearAnchor: () => void;
  onClose: () => void;
  onAcceptSuggestion?: (suggestionId: string) => void;
  onDeclineSuggestion?: (suggestionId: string, reason?: string) => void;
};

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function useIsNarrowViewport(): boolean {
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(max-width: 959px)');
    const update = () => setIsNarrow(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);
  return isNarrow;
}

function AgentChatDrawer(props: AgentChatDrawerProps): React.JSX.Element | null {
  const {
    open,
    filePath,
    messages,
    pinnedAnchor,
    pending,
    onSend,
    onClearAnchor,
    onClose,
    onAcceptSuggestion,
    onDeclineSuggestion,
  } = props;
  const isNarrow = useIsNarrowViewport();
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (open) composerRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isNearBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, pending]);

  const headerLabel = useMemo(() => filePath.split('/').slice(-1)[0] || filePath, [filePath]);

  if (!open) return null;

  const trimmed = draft.trim();
  const disabled = trimmed.length === 0 && pinnedAnchor === null;
  const submit = useCallback(() => {
    if (disabled) return;
    onSend(trimmed);
    setDraft('');
  }, [disabled, trimmed, onSend]);

  const panel = (
    <div
      role="dialog"
      aria-label="Skill agent chat"
      aria-modal={isNarrow ? 'true' : undefined}
      className={cn(
        'bg-card border-default text-foreground flex flex-col shadow-lg',
        isNarrow
          ? 'fixed inset-0 z-50 h-screen w-screen'
          : 'fixed top-0 right-0 z-40 h-screen w-[min(480px,40vw)] border-l',
      )}
    >
      <div className="border-default flex items-center gap-2 border-b p-3">
        <FileTextIcon className="text-brand-600 size-4 shrink-0" />
        <span className="flex-1 truncate text-sm font-semibold" title={filePath}>
          {headerLabel}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          className="rounded-sm p-1 opacity-70 hover:opacity-100"
        >
          <XIcon className="size-4" />
        </button>
      </div>

      {pinnedAnchor && (
        <div className="border-default bg-brand-200 mx-3 mt-2 mb-1 flex items-center gap-2 rounded-md border px-2 py-1 text-xs">
          <span className="text-brand-600 font-semibold tracking-wide uppercase">Anchored</span>
          <span className="truncate">“{truncate(pinnedAnchor.text, 80)}”</span>
          <button
            type="button"
            onClick={onClearAnchor}
            aria-label="Clear pinned anchor"
            className="ml-auto rounded-sm p-0.5 opacity-70 hover:opacity-100"
          >
            <XIcon className="size-3" />
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
          isNearBottomRef.current = distance < 80;
        }}
        className="flex-1 overflow-y-auto px-3 py-3"
      >
        {messages.length === 0 && !pending ? (
          <div className="text-muted-foreground flex h-full items-center justify-center text-center text-sm">
            <div>
              <div className="text-foreground font-semibold">Ask the agent</div>
              <div className="mt-1 text-xs">Select text in the file or just start typing.</div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {messages.map((m) => {
              const isUser = m.role === 'user';
              return (
                <div
                  key={m.id}
                  className={cn('flex flex-col gap-1', isUser ? 'items-end' : 'items-start')}
                >
                  {m.pinnedAnchor && (
                    <div className="text-muted-foreground max-w-full truncate text-[11px]">
                      Anchored to: “{truncate(m.pinnedAnchor.text, 60)}”
                    </div>
                  )}
                  <div
                    className={cn(
                      'max-w-[85%] rounded-md px-3 py-2 text-sm',
                      isUser
                        ? 'bg-brand-200 text-foreground'
                        : 'bg-card border-default text-foreground border',
                    )}
                  >
                    {m.text}
                  </div>
                  {m.suggestion && !isUser && (
                    <div className="border-default bg-card mt-2 w-full max-w-[95%] rounded-md border p-3">
                      <div className="text-brand-600 mb-2 text-xs font-semibold tracking-wide uppercase">
                        Proposed change
                      </div>
                      <pre className="border-default bg-background rounded-sm border px-2 py-1 font-mono text-xs whitespace-pre-wrap">
                        {m.suggestion.originalText}
                      </pre>
                      <pre className="border-default bg-brand-200 mt-1 rounded-sm border px-2 py-1 font-mono text-xs whitespace-pre-wrap">
                        {m.suggestion.proposedText}
                      </pre>
                      <div className="mt-3 flex justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onDeclineSuggestion?.(m.suggestion!.id)}
                          type="button"
                        >
                          Decline
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => onAcceptSuggestion?.(m.suggestion!.id)}
                          type="button"
                        >
                          Approve
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {pending && (
              <div className="flex items-start">
                <div className="bg-card border-default rounded-md border px-3 py-2">
                  <span
                    className="inline-flex items-center gap-1"
                    aria-label="Assistant is thinking"
                  >
                    <span className="bg-foreground/60 size-1.5 animate-bounce rounded-full [animation-delay:-0.3s]" />
                    <span className="bg-foreground/60 size-1.5 animate-bounce rounded-full [animation-delay:-0.15s]" />
                    <span className="bg-foreground/60 size-1.5 animate-bounce rounded-full" />
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="border-default bg-card flex items-end gap-2 border-t p-3"
      >
        <textarea
          ref={composerRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          rows={1}
          placeholder={pinnedAnchor ? 'Ask about the anchored selection…' : 'Message the agent…'}
          aria-label="Message composer"
          className="border-default bg-card field-sizing-content max-h-[9rem] min-h-[2.25rem] flex-1 resize-none rounded-md border px-3 py-2 text-sm outline-none"
        />
        <Button
          type="submit"
          size="md"
          variant="primary"
          disabled={disabled}
          aria-label="Send message"
        >
          <SendIcon className="size-3.5" />
          <span>Send</span>
        </Button>
      </form>
    </div>
  );

  if (isNarrow) {
    return (
      <>
        <div className="bg-scrim fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />
        {panel}
      </>
    );
  }
  return panel;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Story setup
 * ────────────────────────────────────────────────────────────────────────── */

const meta = {
  title: 'Skills/AgentChatDrawer',
  component: AgentChatDrawer,
  // 'padded' (Storybook default for sized iframes) instead of 'fullscreen':
  // fullscreen sets sb-main-fullscreen on body which makes Playwright's
  // body-locator visibility check time out under the `portal` tag. The drawer
  // is position:fixed and overlays the canvas regardless of layout, so this
  // is a Storybook-side concern only; matches the pattern in sheet.stories.tsx.
  parameters: { layout: 'padded' },
} satisfies Meta<typeof AgentChatDrawer>;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

const baseProps: AgentChatDrawerProps = {
  open: true,
  filePath: 'skills/example/SKILL.md',
  messages: [],
  pinnedAnchor: null,
  onSend: noop,
  onClearAnchor: noop,
  onClose: noop,
  onAcceptSuggestion: noop,
  onDeclineSuggestion: noop,
};

const sampleMessages: ChatMessage[] = [
  {
    id: 'm1',
    role: 'user',
    text: 'Can you tighten the intro paragraph?',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'm2',
    role: 'assistant',
    text: 'Sure, here is a tighter version focused on the user outcome.',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'm3',
    role: 'user',
    text: 'Apply it to the anchored selection.',
    createdAt: new Date().toISOString(),
    pinnedAnchor: {
      text: 'This skill helps you do many things.',
      startOffset: 100,
      endOffset: 140,
    },
  },
];

// AgentChatDrawer renders into a viewport-level portal slot, so
// #storybook-root is effectively empty. The visual-regression suite uses
// the `portal` tag to screenshot the full body instead of the root.
export const Empty: Story = {
  tags: ['portal'],
  args: baseProps,
};

export const Conversation: Story = {
  tags: ['portal'],
  args: { ...baseProps, messages: sampleMessages },
};

export const WithPinnedAnchor: Story = {
  tags: ['portal'],
  args: {
    ...baseProps,
    messages: sampleMessages.slice(0, 2),
    pinnedAnchor: {
      text: 'This skill helps you do many things, perhaps too many things to list in a short summary.',
      startOffset: 100,
      endOffset: 190,
    },
  },
};

export const WithSuggestion: Story = {
  tags: ['portal'],
  args: {
    ...baseProps,
    messages: [
      sampleMessages[0],
      {
        id: 'm-sug',
        role: 'assistant',
        text: 'Here is a proposed edit.',
        createdAt: new Date().toISOString(),
        suggestion: {
          id: 'sug-1',
          filePath: 'skills/example/SKILL.md',
          originalText: 'This skill helps you do many things.',
          proposedText: 'This skill turns vague intent into a single concrete output.',
        },
      },
    ],
  },
};

export const Pending: Story = {
  tags: ['portal'],
  args: { ...baseProps, messages: sampleMessages.slice(0, 2), pending: true },
};

export const MobileViewport: Story = {
  tags: ['portal'],
  args: { ...baseProps, messages: sampleMessages.slice(0, 2) },
  parameters: {
    viewport: { defaultViewport: 'mobile1' },
  },
};
