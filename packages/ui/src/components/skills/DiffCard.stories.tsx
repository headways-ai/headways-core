import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react';

/* ────────────────────────────────────────────────────────────────────────────
 * Local re-implementation of the apps/web DiffCard for Storybook.
 *
 * apps/web is a React Router app without its own Storybook configuration, and
 * importing across the app boundary into a @repo/ui story breaks the
 * monorepo's package isolation. The actual component lives at
 * apps/web/app/components/skills/DiffCard.tsx and shares this exact prop
 * surface. Changes here must mirror that file.
 * ────────────────────────────────────────────────────────────────────────── */

import { useMemo, useState } from 'react';
import { Button } from '../ui/button';
import { cn } from '../../utils';

type DiffCardSuggestion = {
  id: string;
  filePath: string;
  originalText: string;
  proposedText: string;
};
type DiffCardStatus = 'open' | 'accepted' | 'declined' | 'reverted';
type DiffCardProps = {
  suggestion: DiffCardSuggestion;
  status?: DiffCardStatus;
  onAccept: (suggestionId: string) => void;
  onDecline: (suggestionId: string, reason?: string) => void;
  /** Storybook-only: opens the decline-feedback panel on initial render. */
  initialDeclineOpen?: boolean;
};

type DiffRowKind = 'context' | 'add' | 'del';
type DiffRow = { kind: DiffRowKind; text: string };

function computeLineDiff(original: string, proposed: string): DiffRow[] {
  const a = original.split('\n');
  const b = proposed.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) lcs[i][j] = lcs[i + 1][j + 1] + 1;
      else lcs[i][j] = Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'context', text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      rows.push({ kind: 'del', text: a[i] });
      i++;
    } else {
      rows.push({ kind: 'add', text: b[j] });
      j++;
    }
  }
  while (i < n) rows.push({ kind: 'del', text: a[i++] });
  while (j < m) rows.push({ kind: 'add', text: b[j++] });
  return rows;
}

const COLLAPSED_MAX_HEIGHT_PX = 240;

function StatusPill({ status }: { status: DiffCardStatus }) {
  const label =
    status === 'open'
      ? 'Open'
      : status === 'accepted'
        ? 'Accepted'
        : status === 'declined'
          ? 'Declined'
          : 'Reverted';
  const className =
    status === 'open'
      ? 'bg-brand-200 text-brand-link'
      : status === 'accepted'
        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
        : status === 'declined'
          ? 'bg-muted text-muted-foreground'
          : 'border border-destructive text-destructive';
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase',
        className,
      )}
    >
      {label}
    </span>
  );
}

function DiffBody({ rows }: { rows: DiffRow[] }) {
  const [expanded, setExpanded] = useState(false);
  const isLarge = rows.length > 14;
  return (
    <div className="border-default bg-background overflow-hidden rounded-sm border">
      <pre
        className={cn(
          'overflow-x-auto font-mono text-xs leading-relaxed',
          !expanded && isLarge && 'overflow-y-hidden',
        )}
        style={!expanded && isLarge ? { maxHeight: COLLAPSED_MAX_HEIGHT_PX } : undefined}
      >
        {rows.map((row, idx) => {
          if (row.kind === 'add') {
            return (
              <div
                key={idx}
                className="bg-emerald-500/10 px-2 text-emerald-700 dark:text-emerald-300"
              >
                <span className="opacity-60 select-none">+ </span>
                {row.text || ' '}
              </div>
            );
          }
          if (row.kind === 'del') {
            return (
              <div key={idx} className="bg-destructive/10 text-destructive px-2">
                <span className="opacity-60 select-none">- </span>
                {row.text || ' '}
              </div>
            );
          }
          return (
            <div key={idx} className="text-muted-foreground px-2">
              <span className="opacity-50 select-none">{'  '}</span>
              {row.text || ' '}
            </div>
          );
        })}
      </pre>
      {isLarge && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="border-default text-muted-foreground hover:bg-accent w-full border-t px-2 py-1 text-[11px] font-semibold tracking-wide uppercase"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}

function DiffCard(props: DiffCardProps): React.JSX.Element {
  const { suggestion, status = 'open', onAccept, onDecline, initialDeclineOpen = false } = props;
  const [declineOpen, setDeclineOpen] = useState(initialDeclineOpen);
  const [reason, setReason] = useState('');

  const rows = useMemo(
    () => computeLineDiff(suggestion.originalText, suggestion.proposedText),
    [suggestion.originalText, suggestion.proposedText],
  );

  return (
    <div className="border-default bg-card rounded-md border p-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-muted-foreground text-2xs font-semibold tracking-wide uppercase">
            Proposed change
          </div>
          <div className="text-foreground truncate font-mono text-xs" title={suggestion.filePath}>
            {suggestion.filePath}
          </div>
        </div>
        <StatusPill status={status} />
      </div>

      <DiffBody rows={rows} />

      {status === 'open' ? (
        <div className="mt-3">
          {declineOpen ? (
            <div className="border-default bg-background rounded-md border p-2">
              <label
                htmlFor={`decline-reason-${suggestion.id}`}
                className="text-muted-foreground mb-1 block text-[11px] font-semibold tracking-wide uppercase"
              >
                Tell the agent what's wrong (optional)
              </label>
              <textarea
                id={`decline-reason-${suggestion.id}`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                className="border-default bg-background w-full resize-none rounded-md border px-2 py-1 text-xs outline-none"
                placeholder="Wrong tone, breaks the example, etc."
              />
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDeclineOpen(false);
                    setReason('');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const t = reason.trim();
                    onDecline(suggestion.id, t.length > 0 ? t : undefined);
                    setDeclineOpen(false);
                    setReason('');
                  }}
                >
                  Submit
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDeclineOpen(true)}
              >
                Decline
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => onAccept(suggestion.id)}
              >
                Approve
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="text-muted-foreground mt-2 text-xs">
          {status === 'accepted' && 'Accepted'}
          {status === 'declined' && 'Declined'}
          {status === 'reverted' && 'Reverted'}
        </div>
      )}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Story setup
 * ────────────────────────────────────────────────────────────────────────── */

const meta = {
  title: 'Skills/DiffCard',
  component: DiffCard,
  parameters: { layout: 'centered' },
  decorators: [
    (Story) => (
      <div style={{ width: 480 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DiffCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

const smallDiff: DiffCardSuggestion = {
  id: 'sug-small',
  filePath: 'skills/example/SKILL.md',
  originalText: [
    '# Example Skill',
    '',
    'This skill helps you do many things.',
    'It is broadly useful across contexts.',
    '',
    '## Usage',
    'Invoke with /example.',
  ].join('\n'),
  proposedText: [
    '# Example Skill',
    '',
    'This skill turns vague intent into a single concrete output.',
    '',
    '## Usage',
    'Invoke with /example to generate the output.',
  ].join('\n'),
};

const largeDiff: DiffCardSuggestion = {
  id: 'sug-large',
  filePath: 'skills/example/SKILL.md',
  originalText: Array.from({ length: 30 }, (_, i) => `line ${i + 1} original content here`).join(
    '\n',
  ),
  proposedText: Array.from(
    { length: 32 },
    (_, i) => `line ${i + 1} ${i % 3 === 0 ? 'edited' : 'kept'} content`,
  ).join('\n'),
};

export const Open: Story = {
  args: {
    suggestion: smallDiff,
    status: 'open',
    onAccept: noop,
    onDecline: noop,
  },
};

export const OpenWithLargeDiff: Story = {
  args: {
    suggestion: largeDiff,
    status: 'open',
    onAccept: noop,
    onDecline: noop,
  },
};

export const WithDeclineOpen: Story = {
  args: {
    suggestion: smallDiff,
    status: 'open',
    onAccept: noop,
    onDecline: noop,
    initialDeclineOpen: true,
  },
};

export const Accepted: Story = {
  args: {
    suggestion: smallDiff,
    status: 'accepted',
    onAccept: noop,
    onDecline: noop,
  },
};

export const Declined: Story = {
  args: {
    suggestion: smallDiff,
    status: 'declined',
    onAccept: noop,
    onDecline: noop,
  },
};

export const Reverted: Story = {
  args: {
    suggestion: smallDiff,
    status: 'reverted',
    onAccept: noop,
    onDecline: noop,
  },
};
