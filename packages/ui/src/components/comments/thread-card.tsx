'use client';

import * as React from 'react';
import { CheckCircle2, SmilePlus } from 'lucide-react';

import { cn } from '../../utils';
import { Avatar, AvatarFallback, AvatarImage, AvatarLabel } from '../ui/avatar';
import { Button } from '../ui/button';
import { initialsFromLabel } from '../ui/chip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip';

/**
 * True while the surrounding card is a single control, so anything inside it
 * that would otherwise take focus stays out of the tab order: a tab stop
 * inside a `role="button"` is unreachable in the accessibility tree anyway.
 */
const InertContext = React.createContext(false);

/**
 * A comment thread as a card in the rail.
 *
 * Collapsed, the whole card is the control that opens the thread, so a reader
 * can reply from anywhere on it. Expanded, it holds its entries and a
 * composer, and it is raised: a higher-contrast border and a deeper shadow,
 * plus a lighter ground in dark mode, where there is room above the card
 * colour to go. Padding does not change between the two states, so the
 * comment text never shifts as the composer reveals below it.
 */
/** How far a card leans toward its passage, and so how much clip margin the
 *  rail's slot has to keep for it. */
export const HOVER_TRAVEL_PX = 4;

export function CommentThreadCard({
  expanded = false,
  resolved = false,
  onOpen,
  openLabel = 'Open comment thread',
  className,
  style,
  ...props
}: React.ComponentProps<'div'> & {
  expanded?: boolean;
  /** Resolved threads render muted, with Reopen in place of Resolve. */
  resolved?: boolean;
  /** Makes the collapsed card the open control. Omit on read-only surfaces. */
  onOpen?: () => void;
  openLabel?: string;
}) {
  const clickable = !expanded && !!onOpen;
  return (
    <InertContext.Provider value={clickable}>
      <div
        data-slot="comment-thread-card"
        data-expanded={expanded || undefined}
        data-resolved={resolved || undefined}
        // The open card holds the lean hover gives a closed one: it is the
        // card the reader is in, and one that leans only while pointed at
        // loses its passage the moment they move across to type. Set here
        // rather than as a utility, since the rail's own geometry is inline
        // and the hover twin is the only translate the build generates.
        style={expanded ? { transform: `translateX(-${HOVER_TRAVEL_PX}px)`, ...style } : style}
        className={cn(
          'flex w-full flex-col gap-3 rounded-lg border p-3',
          // The open card is raised, and carries no focus ring of its own: the
          // composer inside it already shows one, and a second ring around the
          // whole card reads as an error. In dark mode it also takes a lighter
          // ground; on paper the card is already white, so elevation does the
          // work instead and the hover tint stays clearly distinct from it.
          // Stated either/or: these token names are not one tailwind-merge
          // group, so both would survive and stylesheet order would pick.
          expanded
            ? 'dark:bg-surface-200 bg-card border-(--border-stronger) shadow-md'
            : 'bg-card border-(--kb-card-border,--border-default) shadow-sm',
          // Hover settles the card toward the page rather than lifting it, so a
          // rail of cards does not flash as the pointer crosses it, and leans
          // it a few pixels toward the passage it is about. The rail's slot
          // keeps clip margin for that travel.
          clickable &&
            'hover:bg-card-hover dark:hover:bg-background cursor-pointer hover:-translate-x-1',
          clickable && 'transition-transform motion-reduce:transition-none',
          resolved && 'opacity-70',
          className,
        )}
        {...props}
        {...(clickable
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': openLabel,
              onClick: (e: React.MouseEvent<HTMLDivElement>) => {
                props.onClick?.(e);
                onOpen();
              },
              onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
                props.onKeyDown?.(e);
                if (e.defaultPrevented) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpen();
                }
              },
            }
          : {})}
      />
    </InertContext.Provider>
  );
}

/**
 * The entries region of a thread.
 *
 * Expanded, entries and composer have to fit the viewport together, so this
 * region scrolls. Collapsed it must not be a scroll region, or Space is
 * intercepted from the card's open control and the page cannot be paged.
 */
export function CommentThreadEntries({
  scroll = false,
  className,
  ...props
}: React.ComponentProps<'div'> & { scroll?: boolean }) {
  return (
    <div
      data-slot="comment-thread-entries"
      className={cn(
        'flex flex-col gap-1.5 rounded-md',
        scroll && 'max-h-[calc(100vh-16rem)] overflow-y-auto',
        className,
      )}
      {...props}
    />
  );
}

/**
 * One comment in a thread: its author's avatar, then what they wrote.
 *
 * Every entry carries its own avatar, so a thread with three voices in it
 * reads as three voices rather than one person talking to themselves. The
 * name and the time are written out once per run of consecutive entries by
 * the same author (`showName`); on every entry they are also available by
 * hovering the avatar, which costs the rail no height.
 *
 * The avatar is deliberately not a tab stop. A collapsed card is a single
 * control, and a focusable element inside it would be unreachable anyway.
 */
export function CommentEntry({
  author,
  image,
  initials,
  time,
  body,
  mentions,
  showName = false,
  actions,
  marker,
  footer,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  author: string;
  image?: string | null;
  /** Override the derived initials (e.g. from a full member record). */
  initials?: string;
  /** Shown beside the name on hover. */
  time?: React.ReactNode;
  body: string;
  /** Display names that may appear as mentions, so multi-word ones match. */
  mentions?: readonly string[];
  /** Write the author's name above the text as well. */
  showName?: boolean;
  /** This comment's own actions, revealed at its top right on hover. */
  actions?: React.ReactNode;
  /** State shown at the same top right while the actions are hidden. */
  marker?: React.ReactNode;
  /** Under the body: reactions, and anything else about the comment rather
   *  than about reading it. */
  footer?: React.ReactNode;
}) {
  const avatarTooltip = (avatar: React.ReactNode) => (
    // The provider travels with the entry, so an entry works wherever it is
    // mounted rather than only inside a thread.
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={-1} className="shrink-0">
            {avatar}
          </span>
        </TooltipTrigger>
        <TooltipContent side="left">
          {author}
          {time ? <span className="opacity-70"> · {time}</span> : null}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
  if (!showName) {
    return (
      <div
        data-slot="comment-entry"
        className={cn('group/entry relative flex items-start gap-2', className)}
        {...props}
      >
        {avatarTooltip(
          <Avatar size="sm">
            {image ? <AvatarImage src={image} alt="" /> : null}
            <AvatarFallback>{initials ?? initialsFromLabel(author)}</AvatarFallback>
          </Avatar>,
        )}
        <div className="min-w-0 flex-1">
          <CommentBody body={body} mentions={mentions} />
          {footer}
        </div>
        {marker}
        {actions}
      </div>
    );
  }
  return (
    <div
      data-slot="comment-entry"
      className={cn('group/entry relative flex flex-col gap-1', className)}
      {...props}
    >
      <AvatarLabel name={author} meta={time} image={image} initials={initials}>
        {avatarTooltip}
      </AvatarLabel>
      {/* Indented past the avatar, so the text hangs under the name. */}
      <CommentBody body={body} mentions={mentions} className="pl-8" />
      {footer ? <div className="pl-8">{footer}</div> : null}
      {marker}
      {actions}
    </div>
  );
}

/**
 * "N more replies" under a collapsed thread.
 *
 * A collapsed card shows the opening entry only. Rendering a long thread at
 * rest would push every card below it down the rail, and a collapsed card
 * cannot be a scroll region without taking Space away from paging the page.
 */
export function CommentMoreReplies({
  count,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & { count: number }) {
  if (count < 1) return null;
  return (
    <div
      data-slot="comment-more-replies"
      className={cn('text-foreground-muted mt-2 pl-8 text-xs', className)}
      {...props}
    >
      {count} more {count === 1 ? 'reply' : 'replies'}
    </div>
  );
}

/** A run of entries, for surfaces that group them. */
export function CommentEntryGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="comment-entry-group"
      className={cn('flex flex-col gap-1', className)}
      {...props}
    />
  );
}

// Body tokens: http(s) URLs and @mentions, everything else plain text. Only
// http and https are matched, so a pasted `javascript:` (or any other scheme)
// can never become a live href.
const BODY_TOKEN_RE = /(https?:\/\/[^\s]+|@[A-Za-z0-9._@-]+)/g;

const RE_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/**
 * The same pattern, taught the names it might meet. The composer writes a
 * mention as `@` plus a display name, which usually contains a space, and a
 * space is where the bare pattern stops: without the roster, `@Olivia Owner`
 * renders as a styled `@Olivia` followed by a plain `Owner`. Longest name
 * first, so one name that prefixes another does not win over it.
 */
function bodyTokenRe(names?: readonly string[]): RegExp {
  if (!names?.length) return BODY_TOKEN_RE;
  const alt = [...names]
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(RE_SPECIAL, '\\$&'))
    .join('|');
  return new RegExp(`(https?:\\/\\/[^\\s]+|@(?:${alt})|@[A-Za-z0-9._@-]+)`, 'g');
}

/**
 * Split a greedily matched URL into the href and any trailing sentence
 * punctuation the match swallowed, so "see https://x.com/p." and
 * "(https://x.com/p)" do not produce broken links. A closing bracket counts
 * as trailing only when the URL has no opener, so ".../Foo_(bar)" keeps its
 * bracket.
 */
export function splitUrlPunct(raw: string): [string, string] {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1]!;
    if ('.,;:!?'.includes(ch)) {
      end--;
    } else if (ch === ')' && !raw.slice(0, end).includes('(')) {
      end--;
    } else if (ch === ']' && !raw.slice(0, end).includes('[')) {
      end--;
    } else {
      break;
    }
  }
  return [raw.slice(0, end), raw.slice(end)];
}

/**
 * One comment body. Pasted links
 * render as anchors that open in a new tab and swallow the click, so a link
 * inside a collapsed card does not also open the thread; mentions render as
 * brand-link text.
 */
export function CommentBody({
  body,
  mentions,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  body: string;
  /** Display names that may appear as mentions, so multi-word ones match. */
  mentions?: readonly string[];
}) {
  const inert = React.useContext(InertContext);
  return (
    // A div, not a paragraph: a card floats over pages that set their own
    // typography, and a `p` there arrives with the page's margins on it.
    <div data-slot="comment-body" className={cn('text-foreground text-sm', className)} {...props}>
      {body.split(bodyTokenRe(mentions)).map((part, i) => {
        if (/^https?:\/\//.test(part)) {
          const [url, trailing] = splitUrlPunct(part);
          return (
            <span key={i}>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                tabIndex={inert ? -1 : undefined}
                onClick={(e) => e.stopPropagation()}
                className="text-brand-link font-semibold break-all underline underline-offset-2 hover:opacity-80"
              >
                {url}
              </a>
              {trailing}
            </span>
          );
        }
        if (part.startsWith('@')) {
          return (
            <span key={i} className="text-brand-link font-semibold">
              {part}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </div>
  );
}

/**
 * State marker on a thread card, top right. Keep the label to one word: the
 * card is 180px wide at its narrowest.
 */
export function CommentBadge({
  icon,
  className,
  children,
  ...props
}: React.ComponentProps<'span'> & { icon?: React.ReactNode }) {
  return (
    <span
      data-slot="comment-badge"
      className={cn(
        'text-foreground-muted text-2xs flex shrink-0 items-center gap-1 rounded border border-(--kb-card-border,--border-default) px-1.5 py-0.5',
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </span>
  );
}

/** Row above the entries, right-aligned, for a thread's badges. */
export function CommentBadgeRow({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('flex items-center justify-end gap-1', className)} {...props} />;
}

/**
 * One comment's actions, floating at its top right.
 *
 * Hidden until the pointer is on that comment or something inside it has
 * focus, so a rail at rest is comment text and nothing else. It carries the
 * card's own ground and a border, because it sits over the author row rather
 * than taking a line of its own: the rail is 180px wide at its narrowest and
 * a button bar would cost every comment a row it does not need.
 *
 * `pinned` keeps it visible while its menu is open, which would otherwise
 * vanish the moment the pointer left the comment to reach the menu.
 */
export function CommentEntryActions({
  pinned = false,
  className,
  ...props
}: React.ComponentProps<'div'> & { pinned?: boolean }) {
  return (
    <div
      data-slot="comment-entry-actions"
      className={cn(
        'bg-card text-foreground-muted absolute top-0 right-0 z-10 flex items-center gap-0.5 rounded-lg border border-(--kb-card-border,--border-default) p-0.5 opacity-0 shadow-sm',
        'group-focus-within/entry:opacity-100 group-hover/entry:opacity-100',
        pinned && 'opacity-100',
        className,
      )}
      {...props}
    />
  );
}

/** The resolved marker: a thread someone has closed but anyone can reopen. */
export function CommentResolvedBadge(props: React.ComponentProps<'span'>) {
  return (
    <CommentBadge icon={<CheckCircle2 className="size-3" aria-hidden />} {...props}>
      Resolved
    </CommentBadge>
  );
}

/**
 * The unread marker: a comment this reader has not read.
 *
 * It takes the same top-right corner the action row uses, so a comment shows
 * one or the other and never both. `swap` fades it for the row that replaces
 * it; without a row to replace it the dot stays, since a marker that vanishes
 * under the pointer with nothing in its place reads as a fault.
 */
export function CommentUnreadDot({
  swap = false,
  className,
  ...props
}: Omit<React.ComponentProps<'span'>, 'children'> & { swap?: boolean }) {
  return (
    <span
      data-slot="comment-unread-dot"
      aria-label="Unread"
      role="img"
      className={cn(
        'bg-brand-link absolute top-1 right-1 z-10 size-2 rounded-full',
        swap && 'group-focus-within/entry:opacity-0 group-hover/entry:opacity-0',
        'transition-opacity motion-reduce:transition-none',
        className,
      )}
      {...props}
    />
  );
}

/** Reactions under a comment body, left-aligned and wrapping. */
export function CommentReactionRow({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="comment-reaction-row"
      className={cn('mt-1.5 flex flex-wrap items-center gap-1', className)}
      {...props}
    />
  );
}

/**
 * One emoji and its tally. The reader's own reaction is marked by the brand
 * border, so it reads as theirs without spending a second row on a label.
 */
export function CommentReactionPill({
  emoji,
  count,
  mine = false,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'children'> & {
  emoji: string;
  count: number;
  mine?: boolean;
}) {
  // A collapsed card is one control, so a tab stop inside it is unreachable in
  // the accessibility tree. The pill still takes a click there; the reader
  // reaches it by keyboard once the thread is open.
  const inert = React.useContext(InertContext);
  return (
    <button
      type="button"
      data-slot="comment-reaction-pill"
      data-mine={mine || undefined}
      aria-pressed={mine}
      tabIndex={inert ? -1 : props.tabIndex}
      className={cn(
        // rounded-md, not a full pill: DESIGN.md caps an interactive control at
        // rounded-xl, and this one is a button.
        'text-2xs text-foreground-muted flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5',
        // The reader's own reaction takes the brand fill, since a stronger
        // border alone is not a difference at this size.
        mine
          ? 'bg-brand-200 border-brand-500 text-brand-600 hover:bg-brand-300'
          : 'bg-card hover:bg-card-hover border-(--border-default)',
        className,
      )}
      {...props}
    >
      <span aria-hidden>{emoji}</span>
      {count}
    </button>
  );
}

/**
 * Add a reaction to a comment: one row of the emoji on offer, each toggling
 * the reader's own.
 */
export function CommentReactionPicker({
  emoji,
  mine,
  open,
  onOpenChange,
  onToggle,
}: {
  emoji: readonly string[];
  /** The emoji this reader has already reacted with. */
  mine: readonly string[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onToggle: (emoji: string, on: boolean) => void;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="React">
          <SmilePlus />
        </Button>
      </DropdownMenuTrigger>
      {/* A row, not a list: six emoji are quicker to hit side by side than
          stacked, and the rail has no width for labels. */}
      <DropdownMenuContent align="end" className="flex gap-0.5 p-1">
        {emoji.map((e) => {
          const on = mine.includes(e);
          return (
            // A menu owns menu items, so each emoji is one: plain buttons here
            // would leave the arrow keys and the typeahead nothing to move
            // between. The checkbox role carries the toggle it already is.
            <DropdownMenuItem
              key={e}
              role="menuitemcheckbox"
              aria-checked={on}
              aria-label={e}
              className="size-6 justify-center p-0"
              onSelect={() => onToggle(e, !on)}
            >
              <span aria-hidden>{e}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
