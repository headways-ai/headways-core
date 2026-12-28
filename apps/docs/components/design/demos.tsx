'use client';

import { useId, useState, type ComponentProps, type SVGProps } from 'react';
import { NakedInput } from '@repo/ui/naked-input';
import { PageTabs } from '@repo/ui/page-tabs';
import { ConfirmDialog } from '@repo/ui/confirm-dialog';
import { NavDrawer, DrawerHeader, DrawerTitle, DrawerDescription } from '@repo/ui/drawer';
import { EmptyState } from '@repo/ui/empty-state';
import { Button } from '@repo/ui/button';
import { CommentHighlight } from '@repo/ui/comments/highlight';
import { CommentRail, CommentRailCard, layoutCommentRail } from '@repo/ui/comments/rail';
import {
  CommentBadge,
  CommentBadgeRow,
  CommentEntry,
  CommentEntryGroup,
  CommentResolvedBadge,
  CommentThreadCard,
  CommentThreadEntries,
} from '@repo/ui/comments/thread-card';
import { CommentComposer } from '@repo/ui/comments/composer';
import { CommentMentionPicker, filterMentions } from '@repo/ui/comments/mention-picker';
import { Toaster, toast } from '@repo/ui/toast';
import { Banner } from '@repo/ui/banner';

/**
 * Stateful demo wrappers for components whose props are not serializable
 * across the server/client boundary (event handlers, controlled state,
 * icon component props). Everything that can render uncontrolled lives
 * directly in the registry instead.
 */

// ── Inline demo icons ──────────────────────────────────────────────────────
// The docs app does not depend on lucide-react; these match the Lucide
// 24x24 stroke style closely enough for previews.

function svgProps(props: SVGProps<SVGSVGElement>) {
  return {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    ...props,
  };
}

export function IconInbox(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

export function IconMail(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <rect width={20} height={16} x={2} y={4} rx={2} />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );
}

export function IconPlus(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
  );
}

export function IconMore(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <circle cx={12} cy={12} r={1} />
      <circle cx={19} cy={12} r={1} />
      <circle cx={5} cy={12} r={1} />
    </svg>
  );
}

export function IconTrash(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  );
}

export function IconSettings(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <circle cx={12} cy={12} r={3} />
      <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83" />
    </svg>
  );
}

export function IconMessageSquare(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

export function IconPencil(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svgProps(props)}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

// ── Comment demos ──────────────────────────────────────────────────────────
// The comment components are interactive (handlers, refs, layout state), so
// their previews live here in the client module and the registry references
// them, the same way every other stateful demo works.

const COMMENT_ENTRIES = [
  {
    id: '1',
    author: 'Olivia Owner',
    time: '2 hours ago',
    body: 'Is this the number we show on the homepage today?',
  },
  {
    id: '2',
    author: 'Avery Admin',
    time: 'an hour ago',
    body: 'Yes. The analytics page still reads "coming soon", so this is the gap.',
  },
  {
    id: '3',
    author: 'Avery Admin',
    time: '20 minutes ago',
    body: 'Tracking it in the value analytics task.',
  },
];

const COMMENT_TEAM = [
  { id: '1', name: 'Olivia Owner', email: 'olivia@example.com' },
  { id: '2', name: 'Avery Admin', email: 'avery@example.com' },
  { id: '3', name: 'Morgan Member', email: 'morgan@example.com' },
  { id: '4', name: 'Sam', email: 'sam@example.com' },
  { id: '5', name: 'Sam Altman', email: 'altman@example.com' },
];

function CommentEntries() {
  return (
    <>
      {COMMENT_ENTRIES.map((entry) => (
        <CommentEntry
          key={entry.id}
          author={entry.author}
          time={entry.time}
          body={entry.body}
          showName
        />
      ))}
    </>
  );
}

export function CommentThreadCardDemo({
  variant = 'collapsed',
}: {
  variant?: 'collapsed' | 'resolved' | 'orphaned' | 'tokens';
}) {
  if (variant === 'tokens') {
    return (
      <div style={{ width: 260 }}>
        <CommentThreadCard>
          <CommentThreadEntries>
            <CommentEntryGroup>
              <CommentEntry
                author="Morgan Member"
                time="2 hours ago"
                body="@Olivia Owner see https://headways.ai/docs/acceptance-rate. Worth a look."
                showName
              />
            </CommentEntryGroup>
          </CommentThreadEntries>
        </CommentThreadCard>
      </div>
    );
  }
  return (
    <div style={{ width: 260 }}>
      <CommentThreadCard resolved={variant === 'resolved'} onOpen={() => {}}>
        <CommentThreadEntries>
          {variant === 'resolved' && (
            <CommentBadgeRow>
              <CommentResolvedBadge />
            </CommentBadgeRow>
          )}
          {variant === 'orphaned' && (
            <CommentBadgeRow>
              <CommentBadge className="text-foreground" title="Anchor no longer matches">
                Orphaned
              </CommentBadge>
            </CommentBadgeRow>
          )}
          <CommentEntries />
        </CommentThreadEntries>
      </CommentThreadCard>
    </div>
  );
}

const RAIL_LINES = [
  'The acceptance rate metric shows how often a team keeps what the agent produced.',
  'Every skill version can be rolled back in one click, and the rollback is recorded.',
  'Publishing follows one rule: review before publish. Drafts stay private to their author.',
  'Partners deliver the first thirty days of a deployment, inside the customer runtime.',
  'A skill carries its own context files, so the agent reads the same brief every run.',
];

// Anchored on the second, third and fourth lines: close enough together that
// the cards cannot all sit on their anchor at once, which is the arrangement
// worth showing.
const RAIL_THREADS = [
  { id: 'a', top: 72, author: 'Olivia Owner', body: 'Is this the number on the homepage?' },
  { id: 'b', top: 144, author: 'Avery Admin', body: 'Two anchors on neighbouring lines.' },
  { id: 'c', top: 216, author: 'Morgan Member', body: 'And one further down the page.' },
];

export function CommentRailDemo({ openId }: { openId?: string } = {}) {
  const positioned = layoutCommentRail(
    RAIL_THREADS.map((t) => ({ key: t.id, desiredTop: t.top, height: 92 })),
    { activeKey: openId },
  );
  return (
    <div className="relative w-full text-sm leading-6" style={{ minHeight: 380 }}>
      <div style={{ maxWidth: 380 }}>
        {RAIL_LINES.map((line) => (
          <p key={line} className="mt-0 mb-6">
            {line}
          </p>
        ))}
      </div>
      {RAIL_THREADS.map((t) => (
        <CommentHighlight
          key={t.id}
          rect={{ top: t.top, left: 0, width: 174, height: 20 }}
          state={t.id === openId ? 'open' : 'default'}
          interactive={false}
        />
      ))}
      {/* Pinned inside the example rather than at the column's right padding,
          so the whole arrangement fits the preview. */}
      <CommentRail className="absolute inset-0">
        {positioned.map((item) => {
          const thread = RAIL_THREADS.find((t) => t.id === item.key)!;
          return (
            <CommentRailCard key={item.key} id={item.key} top={item.top} left={400} width={240}>
              <CommentThreadCard
                expanded={item.key === openId}
                onOpen={item.key === openId ? undefined : () => {}}
              >
                <CommentThreadEntries>
                  <CommentEntryGroup>
                    <CommentEntry author={thread.author} body={thread.body} showName />
                  </CommentEntryGroup>
                </CommentThreadEntries>
              </CommentThreadCard>
            </CommentRailCard>
          );
        })}
      </CommentRail>
    </div>
  );
}

export function CommentComposerDemo({ variant = 'new' }: { variant?: 'new' | 'reply' }) {
  const [body, setBody] = useState(
    variant === 'reply' ? 'Agreed, this should say which tier.' : '',
  );
  const composer = (
    <CommentComposer
      value={body}
      onValueChange={setBody}
      onSubmit={() => setBody('')}
      onCancel={() => setBody('')}
      onMention={() => setBody(`${body}@`)}
      autoFocus={false}
      submitLabel={variant === 'reply' ? 'Reply' : 'Comment'}
      placeholder={variant === 'reply' ? 'Reply…' : 'Add a comment…'}
    />
  );
  return (
    <div style={{ width: 260 }}>
      {variant === 'reply' ? (
        <CommentThreadCard expanded>
          <CommentThreadEntries>
            <CommentEntry
              author="Olivia Owner"
              time="2h"
              body="Is this the number on the homepage?"
              showName
            />
          </CommentThreadEntries>
          {composer}
        </CommentThreadCard>
      ) : (
        composer
      )}
    </div>
  );
}

export function CommentMentionPickerDemo({
  variant = 'default',
}: {
  variant?: 'default' | 'active' | 'filtered';
}) {
  const listboxId = useId();
  const users = variant === 'filtered' ? filterMentions(COMMENT_TEAM, 'sam') : COMMENT_TEAM;
  return (
    <div className="relative" style={{ width: 260, height: 230 }}>
      <CommentMentionPicker
        users={users}
        activeIndex={variant === 'active' ? 2 : 0}
        listboxId={listboxId}
        onPick={() => {}}
      />
    </div>
  );
}

// ── Stateful demos ─────────────────────────────────────────────────────────

export function NakedInputDemo({ size = 'default' }: { size?: 'default' | 'lg' }) {
  const [value, setValue] = useState('Quarterly report');
  const [saved, setSaved] = useState('Quarterly report');
  return (
    <div className="flex w-64 flex-col gap-2">
      <NakedInput
        value={value}
        size={size}
        onChange={setValue}
        onSave={(v) => setSaved(v)}
        onCancel={() => setValue(saved)}
      />
      <span className="text-foreground-muted text-xs">Saved value: {saved}</span>
    </div>
  );
}

export function PageTabsDemo() {
  const [active, setActive] = useState('overview');
  return (
    <PageTabs
      tabs={[
        { id: 'overview', label: 'Overview' },
        { id: 'activity', label: 'Activity' },
        { id: 'settings', label: 'Settings' },
      ]}
      active={active}
      onChange={setActive}
    />
  );
}

export function ConfirmDialogDemo({
  variant = 'default',
}: {
  variant?: ComponentProps<typeof ConfirmDialog>['variant'];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant={variant === 'destructive' ? 'destructive' : 'outline'}
        onClick={() => setOpen(true)}
      >
        {variant === 'destructive' ? 'Delete project' : 'Archive project'}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={variant === 'destructive' ? 'Delete this project?' : 'Archive this project?'}
        description={
          variant === 'destructive'
            ? 'This permanently removes the project and all of its data.'
            : 'The project moves to your archive. You can restore it later.'
        }
        confirmLabel={variant === 'destructive' ? 'Delete' : 'Archive'}
        variant={variant}
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}

export function NavDrawerDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Open nav-aware drawer
      </Button>
      <NavDrawer open={open} onOpenChange={setOpen} className="w-full p-0 sm:max-w-[320px]">
        <DrawerHeader className="border-b px-4">
          <DrawerTitle className="text-base font-semibold">Notifications</DrawerTitle>
          <DrawerDescription>
            Docks beside the nav, stays non-modal, and slides out from behind it.
          </DrawerDescription>
        </DrawerHeader>
        <div className="p-4 text-sm">
          The nav and the rest of the app stay clickable while this is open. Click the dimmed area
          to dismiss.
        </div>
      </NavDrawer>
    </>
  );
}

export function EmptyStateDemo() {
  const [count, setCount] = useState(0);
  return (
    <EmptyState
      icon={IconInbox as ComponentProps<typeof EmptyState>['icon']}
      title="No conversations yet"
      description="Start a conversation and it will show up here."
      action={{
        label: count > 0 ? `Created (${count})` : 'New conversation',
        onClick: () => setCount((c) => c + 1),
      }}
    />
  );
}

export function ToastDemo() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Toaster />
      <Button variant="outline" onClick={() => toast('Draft saved')}>
        Default
      </Button>
      <Button variant="outline" onClick={() => toast.success('Workspace created')}>
        Success
      </Button>
      <Button variant="outline" onClick={() => toast.error('Upload failed')}>
        Error
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          toast('Member invited', {
            description: 'They will get an email with a join link.',
            action: { label: 'Undo', onClick: () => {} },
          })
        }
      >
        With action
      </Button>
    </div>
  );
}

export function BannerDismissDemo() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) {
    return (
      <div className="flex items-center justify-center py-3">
        <Button variant="outline" size="sm" onClick={() => setDismissed(false)}>
          Show again
        </Button>
      </div>
    );
  }
  return (
    <Banner
      variant="warning"
      action={
        <a href="/connectors" className="underline underline-offset-2">
          Reconnect
        </a>
      }
      onDismiss={() => setDismissed(true)}
    >
      A connector needs to be reconnected before this routine can run.
    </Banner>
  );
}
