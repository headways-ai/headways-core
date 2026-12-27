'use client';

import * as React from 'react';

import { cn } from '../../utils';

/** Someone who can be mentioned in a comment. */
export type MentionUser = { id: string; name: string; email?: string };

/**
 * People matching what has been typed after the `@`. Name and email both
 * match, so a shared first name can be narrowed by typing the address.
 * Case-insensitive, input order preserved. Every match is offered: the picker
 * scrolls, and hiding matches with no sign of it strands whoever is last.
 */
export function filterMentions(
  users: MentionUser[],
  fragment: string,
  limit?: number,
): MentionUser[] {
  const q = fragment.toLowerCase();
  const matched = users.filter(
    (u) => u.name.toLowerCase().includes(q) || (u.email ?? '').toLowerCase().includes(q),
  );
  return limit === undefined ? matched : matched.slice(0, limit);
}

/**
 * The `@` fragment under the cursor: the run of non-space, non-`@` characters
 * after the last `@`, or null when the cursor is not in a mention. Dots and
 * dashes are kept, so an email prefix can be typed.
 */
export function mentionFragmentAt(value: string, cursor: number): string | null {
  const before = value.slice(0, cursor);
  const match = before.match(/@([^\s@]*)$/);
  return match ? (match[1] ?? '') : null;
}

/**
 * Replace the `@` fragment under the cursor with a mention of `user`, and
 * report where the cursor should land. The trailing space is the delimiter
 * that later lets a shorter name be told apart from a longer one it prefixes
 * ("@Sam" inside "@Sam Altman"), so it is part of the contract.
 */
export function insertMention(
  value: string,
  cursor: number,
  user: MentionUser,
): { value: string; cursor: number } {
  const before = value.slice(0, cursor);
  const at = before.lastIndexOf('@');
  if (at < 0) return { value, cursor };
  const inserted = `@${user.name} `;
  const next = `${value.slice(0, at)}${inserted}${value.slice(cursor)}`;
  return { value: next, cursor: at + inserted.length };
}

/** Option id for the active-descendant wiring, given the listbox id. */
export function mentionOptionId(listboxId: string, index: number): string {
  return `${listboxId}-opt-${index}`;
}

/**
 * Combobox attributes for the textarea the picker belongs to, so a screen
 * reader announces the arrow-key-highlighted person. Spread onto the
 * composer's `textareaProps`.
 */
export function mentionComboboxProps({
  open,
  count,
  listboxId,
  activeIndex,
}: {
  open: boolean;
  count: number;
  listboxId: string;
  activeIndex: number;
}): React.AriaAttributes & { role?: 'combobox' } {
  const live = open && count > 0;
  // Only a live picker makes the box a combobox. A plain reply textarea that
  // claimed the role would lose its multiline semantics and be announced as a
  // combobox with nothing to choose from.
  if (!live) return {};
  return {
    role: 'combobox',
    'aria-expanded': true,
    'aria-controls': listboxId,
    'aria-activedescendant': mentionOptionId(listboxId, activeIndex),
    'aria-autocomplete': 'list',
  };
}

/**
 * The list of people offered while typing an `@` mention.
 *
 * Positioned against the composer's textarea, and overflowing its card, so
 * the card that holds it has to stop clipping while the picker is open.
 * Pointer selection runs on mousedown: the textarea must not lose focus, and
 * a click would arrive after the blur that closes the picker.
 */
export function CommentMentionPicker({
  users,
  activeIndex,
  listboxId,
  onPick,
  label = 'Mention a teammate',
  optionRefs,
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  users: MentionUser[];
  activeIndex: number;
  listboxId: string;
  onPick: (user: MentionUser) => void;
  label?: string;
  /** Collects option nodes so the owner can scroll the active one into view. */
  optionRefs?: React.RefObject<(HTMLButtonElement | null)[]>;
}) {
  if (users.length === 0) return null;
  return (
    <div
      data-slot="comment-mention-picker"
      role="listbox"
      id={listboxId}
      aria-label={label}
      className={cn(
        // Below the box it belongs to, rather than over the words being
        // written: the composer is its positioning context.
        'bg-card absolute top-full left-0 z-30 mt-1 max-h-56 w-64 overflow-y-auto rounded-lg border border-(--kb-card-border,--border-default) shadow-md',
        className,
      )}
      {...props}
    >
      {users.map((user, i) => (
        <button
          key={user.id}
          ref={(el) => {
            if (optionRefs?.current) optionRefs.current[i] = el;
          }}
          type="button"
          role="option"
          // The textarea keeps focus and drives the list through
          // aria-activedescendant, so the options are not tab stops.
          tabIndex={-1}
          id={mentionOptionId(listboxId, i)}
          aria-selected={i === activeIndex}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(user);
          }}
          className={cn(
            'flex w-full flex-col items-start px-3 py-1.5 text-left',
            i === activeIndex ? 'bg-overlay-hover' : 'hover:bg-overlay-hover',
          )}
        >
          <span className="text-foreground text-sm">@{user.name}</span>
          {user.email ? <span className="text-foreground-muted text-2xs">{user.email}</span> : null}
        </button>
      ))}
    </div>
  );
}
