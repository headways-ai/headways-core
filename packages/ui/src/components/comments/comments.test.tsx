import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CommentHighlight, commentHighlightClass } from './highlight';
import {
  COMMENT_POPOVER,
  COMMENT_RAIL,
  commentLayout,
  commentPopoverPlacement,
  commentSurfaceGates,
  layoutCommentRail,
  sanitizeCommentRect,
  selectionRowRects,
  toCommentRect,
} from './rail';
import { CommentComposer } from './composer';
import {
  CommentBody,
  CommentEntry,
  CommentEntryActions,
  CommentReactionPicker,
  CommentReactionPill,
  CommentReactionRow,
  CommentThreadCard,
  CommentThreadEntries,
  CommentUnreadDot,
  splitUrlPunct,
} from './thread-card';
import {
  filterMentions,
  insertMention,
  mentionComboboxProps,
  mentionFragmentAt,
} from './mention-picker';
import {
  SelectionAction,
  SelectionActions,
  selectionActionsWidth,
  selectionChipBox,
} from './selection-actions';
import { CommentGutterMarker, CommentGutterMarkerGroup } from './rail';

describe('commentHighlightClass', () => {
  it('marks a reading surface in the selection colour and a diff in review amber', () => {
    expect(commentHighlightClass({ tone: 'selection' })).toContain('bg-brand/30');
    expect(commentHighlightClass({ tone: 'review' })).toContain('bg-warning/30');
  });

  it('tints the passage under an open composer more strongly', () => {
    expect(commentHighlightClass({ tone: 'selection', state: 'composing' })).toContain(
      'bg-brand/45',
    );
  });

  it('rings the open thread and mutes a resolved one', () => {
    expect(commentHighlightClass({ state: 'open' })).toContain('ring-2');
    expect(commentHighlightClass({ state: 'resolved' })).toContain('opacity-50');
  });
});

describe('CommentHighlight', () => {
  const rect = { top: 4, left: 8, width: 120, height: 20 };

  it('is the control that opens its thread', async () => {
    const onClick = vi.fn();
    render(<CommentHighlight rect={rect} aria-label="Open comment thread" onClick={onClick} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open comment thread' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('is a mark, not a control, on a read-only surface', () => {
    const { container } = render(<CommentHighlight rect={rect} interactive={false} />);
    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('[data-slot="comment-highlight"]')).toHaveAttribute(
      'aria-hidden',
    );
  });

  it('positions itself over the passage it marks', () => {
    const { container } = render(<CommentHighlight rect={rect} interactive={false} />);
    const mark = container.querySelector('[data-slot="comment-highlight"]') as HTMLElement;
    expect(mark.style.top).toBe('4px');
    expect(mark.style.left).toBe('8px');
    expect(mark.style.width).toBe('120px');
    // One extra pixel keeps the underline clear of the glyph baseline.
    expect(mark.style.height).toBe('21px');
  });
});

describe('rail geometry', () => {
  it('keeps a card as close to its anchor as it can without covering the one above', () => {
    const laid = layoutCommentRail(
      [
        { key: 'a', desiredTop: 0, height: 100 },
        { key: 'b', desiredTop: 20, height: 100 },
        { key: 'c', desiredTop: 400, height: 100 },
      ],
      { gap: 8 },
    );
    expect(laid.map((i) => [i.key, i.top])).toEqual([
      ['a', 0],
      ['b', 108],
      ['c', 400],
    ]);
  });

  it('places items in anchor order whatever order they arrive in', () => {
    const laid = layoutCommentRail([
      { key: 'late', desiredTop: 200, height: 10 },
      { key: 'early', desiredTop: 10, height: 10 },
    ]);
    expect(laid.map((i) => i.key)).toEqual(['early', 'late']);
  });

  it('gives the open card its anchor and moves the rest out of its way', () => {
    const laid = layoutCommentRail(
      [
        { key: 'above', desiredTop: 100, height: 100 },
        { key: 'open', desiredTop: 150, height: 200 },
        { key: 'below', desiredTop: 200, height: 100 },
      ],
      { gap: 8, activeKey: 'open' },
    );
    expect(laid.map((i) => [i.key, i.top])).toEqual([
      // Pushed up to clear the open card, which sits exactly on its anchor.
      ['above', 42],
      ['open', 150],
      ['below', 358],
    ]);
  });

  it('keeps the stack on the page when the open card has no room above it', () => {
    const laid = layoutCommentRail(
      [
        { key: 'above', desiredTop: 0, height: 100 },
        { key: 'open', desiredTop: 10, height: 100 },
      ],
      { gap: 8, activeKey: 'open' },
    );
    expect(laid.map((i) => i.top)).toEqual([0, 108]);
  });

  it('gives the width back to the text when comments are closed', () => {
    const closed = commentLayout({ containerWidth: 1000, open: false });
    expect(closed).toEqual({
      contentWidth: COMMENT_RAIL.zoneWidth,
      contentOffset: 76,
      railWidth: 0,
      railLeft: 876,
      railFits: true,
      mode: 'push',
    });
    // Never wider than a readable column, however wide the window is.
    expect(commentLayout({ containerWidth: 2000, open: false }).contentWidth).toBe(
      COMMENT_RAIL.zoneWidth,
    );
  });

  it('keeps the column its own width and re-centres it beside the drawer', () => {
    const closed = commentLayout({ containerWidth: 1600, open: false });
    const open = commentLayout({ containerWidth: 1600, open: true });
    expect(open.railWidth).toBe(COMMENT_RAIL.maxWidth);
    // The text is not reflowed by opening comments: same width, new centre.
    expect(open.contentWidth).toBe(closed.contentWidth);
    expect(open.contentOffset).toBeLessThan(closed.contentOffset);
    // Centred in what the drawer leaves, which is everything left of it.
    const outer = 1552 - COMMENT_RAIL.maxWidth - COMMENT_RAIL.contentGap;
    expect(open.contentOffset).toBe(Math.round((outer - open.contentWidth) / 2));
    // The drawer is pinned to the container's right edge.
    expect(open.contentOffset + open.railLeft + open.railWidth).toBe(1552);
  });

  it('narrows the column only once the drawer crowds it, keeping its padding', () => {
    const open = commentLayout({ containerWidth: 1000, open: true });
    expect(open.contentWidth).toBeLessThan(COMMENT_RAIL.zoneWidth);
    expect(open.contentOffset).toBe(0);
    // Column, gap and rail together fill the container's inner width exactly,
    // so the column keeps contentGap clear of the rail and the page padding
    // keeps it clear of the edge.
    expect(open.contentWidth + COMMENT_RAIL.contentGap + open.railWidth).toBe(952);
  });

  it('leaves the page alone when the drawer overlays it', () => {
    const closed = commentLayout({ containerWidth: 1600, open: false, mode: 'overlay' });
    const open = commentLayout({ containerWidth: 1600, open: true, mode: 'overlay' });
    // An overlaid drawer takes no width, so the page never reflows.
    expect(open.contentWidth).toBe(closed.contentWidth);
    expect(open.contentOffset).toBe(0);
    // Still pinned to the right edge, now floating over the page.
    expect(open.railLeft + open.railWidth).toBe(1552);
  });

  it('honours a wider page than a reading column', () => {
    const wide = commentLayout({
      containerWidth: 1600,
      open: true,
      mode: 'overlay',
      contentMax: 1100,
    });
    expect(wide.contentWidth).toBe(1100);
    // Below its max the page stays fluid.
    expect(
      commentLayout({ containerWidth: 900, open: true, mode: 'overlay', contentMax: 1100 })
        .contentWidth,
    ).toBe(852);
  });

  it('squeezes the rail rather than the text once the window is tight', () => {
    const open = commentLayout({ containerWidth: 668, open: true });
    expect(open.contentWidth).toBe(COMMENT_RAIL.contentMin);
    expect(open.railWidth).toBeGreaterThanOrEqual(COMMENT_RAIL.minWidth);
    expect(open.railWidth).toBeLessThan(COMMENT_RAIL.maxWidth);
  });

  it('overlays rather than squeezing the text off a narrow window', () => {
    const tight = commentLayout({ containerWidth: 560, open: true });
    // A drawer still fits, so comments stay readable; it just stops taking
    // width from the page.
    expect(tight.railFits).toBe(true);
    expect(tight.mode).toBe('overlay');
    expect(tight.railWidth).toBeGreaterThanOrEqual(COMMENT_RAIL.minWidth);
    // The text keeps the whole container instead of being squeezed for nothing.
    expect(tight.contentWidth).toBe(512);
    expect(tight.contentOffset).toBe(0);
  });

  it('drops the drawer only where no drawer would fit at all', () => {
    const none = commentLayout({ containerWidth: 200, open: true });
    expect(none.railFits).toBe(false);
    expect(none.railWidth).toBe(0);
  });

  it('pulls the column left before it squeezes the text below its minimum', () => {
    const open = commentLayout({ containerWidth: 928, open: true });
    const wide = commentLayout({ containerWidth: 1600, open: true });
    expect(open.contentWidth).toBeGreaterThanOrEqual(COMMENT_RAIL.contentMin);
    // A wide window keeps the full reading width beside a full-width rail.
    expect(wide.contentWidth).toBe(COMMENT_RAIL.zoneWidth);
    expect(wide.railWidth).toBe(COMMENT_RAIL.maxWidth);
  });

  it('lets a reader who cannot write still open a thread to record their own state', () => {
    const viewer = commentSurfaceGates({ readOnly: true, railFits: true, perReaderState: true });
    expect(viewer).toEqual({ readOnlyHere: true, canOpenThread: true });
    // Nothing to record, so a read-only surface keeps its cards shut.
    expect(
      commentSurfaceGates({ readOnly: true, railFits: true, perReaderState: false }).canOpenThread,
    ).toBe(false);
    // No rail is no thread, whatever the reader may write.
    expect(commentSurfaceGates({ readOnly: false, railFits: false, perReaderState: true })).toEqual(
      { readOnlyHere: true, canOpenThread: false },
    );
  });

  it('fits a stored rect to the content and drops a degenerate one', () => {
    expect(sanitizeCommentRect({ top: 0, left: 10, width: 400, height: 20 }, 300)).toEqual({
      top: 0,
      left: 10,
      width: 290,
      height: 20,
    });
    // A rect taller than a couple of lines is a bad capture, not a block.
    expect(sanitizeCommentRect({ top: 0, left: 0, width: 100, height: 400 }, 300)?.height).toBe(44);
    expect(sanitizeCommentRect({ top: 0, left: 320, width: 100, height: 20 }, 300)).toBeNull();
  });

  it('expresses a viewport rect in the reading column coordinates', () => {
    const zone = { top: 100, left: 50 } as DOMRect;
    const rect = { top: 120, left: 70, width: 30, height: 20 } as DOMRect;
    expect(toCommentRect(rect, zone)).toEqual({ top: 20, left: 20, width: 30, height: 20 });
  });
});

describe('the open thread\u2019s solid mark', () => {
  it('drops its own tint when the range beneath it is painted', () => {
    // Two fills would stack: the overlay sits above the text, and the range
    // paint is what actually colours the passage and its letters.
    const painted = commentHighlightClass({ state: 'open', solid: true });
    expect(painted).toContain('bg-transparent');
    // Nor a ring. It would trace the mark's box, which is taller than the
    // range the paint covers, so the passage would read as filled colour
    // inside an outline with bare page between them.
    expect(painted).not.toContain('ring-ring');
    expect(commentHighlightClass({ state: 'open' })).toContain('ring-ring');
  });

  it('applies to a comment being written, not only an open one', () => {
    // The passage a new comment is about gets the same treatment; the mark
    // over it steps aside for the paint the same way.
    expect(commentHighlightClass({ state: 'composing', solid: true })).toContain('bg-transparent');
  });

  it('keeps the tint where a browser cannot paint a range', () => {
    const fallback = commentHighlightClass({ state: 'open', solid: false });
    expect(fallback).not.toContain('bg-transparent');
    expect(fallback).toContain('bg-brand/30');
  });
});

describe('CommentEntry', () => {
  it('gives every entry its own avatar, so a thread reads as several voices', () => {
    const { container } = render(
      <CommentThreadEntries>
        <CommentEntry
          author="Olivia Owner"
          time="2 hours ago"
          body="Is this the number?"
          showName
        />
        <CommentEntry author="Sam Second" time="an hour ago" body="Yes, that one." />
        <CommentEntry author="Tam Third" time="a minute ago" body="Tracking it." />
      </CommentThreadEntries>,
    );
    expect(container.querySelectorAll('[data-slot="comment-entry"]')).toHaveLength(3);
    // Three authors, three sets of initials.
    expect(screen.getByText('OO')).toBeTruthy();
    expect(screen.getByText('SS')).toBeTruthy();
    expect(screen.getByText('TT')).toBeTruthy();
  });

  it('names the author beside every entry that asks for it', () => {
    render(
      <CommentThreadEntries>
        <CommentEntry author="Olivia Owner" time="2 hours ago" body="First." showName />
        <CommentEntry author="Olivia Owner" time="an hour ago" body="Second." showName />
      </CommentThreadEntries>,
    );
    expect(screen.getAllByText('Olivia Owner')).toHaveLength(2);
    expect(screen.getByText('2 hours ago')).toBeTruthy();
  });

  it('leaves the name off when the surface groups runs itself', () => {
    render(
      <CommentThreadEntries>
        <CommentEntry author="Olivia Owner" time="2 hours ago" body="First." showName />
        <CommentEntry author="Olivia Owner" time="an hour ago" body="Second." />
      </CommentThreadEntries>,
    );
    expect(screen.getAllByText('Olivia Owner')).toHaveLength(1);
  });

  it('keeps the avatar out of the tab order, since a collapsed card is one control', () => {
    const { container } = render(
      <CommentThreadEntries>
        <CommentEntry author="Olivia Owner" body="Only entry." />
      </CommentThreadEntries>,
    );
    const trigger = container.querySelector('[data-slot="comment-entry"] [tabindex]');
    expect(trigger?.getAttribute('tabindex')).toBe('-1');
  });
});

describe('CommentThreadCard', () => {
  it('shows the thread it was given', () => {
    render(
      <CommentThreadCard>
        <CommentEntry author="Ada Lovelace" body="Looks right to me." showName />
      </CommentThreadCard>,
    );
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Looks right to me.')).toBeInTheDocument();
  });

  it('is the open control while collapsed, by pointer and by keyboard', async () => {
    const onOpen = vi.fn();
    render(
      <CommentThreadCard onOpen={onOpen}>
        <CommentBody body="Looks right to me." />
      </CommentThreadCard>,
    );
    const card = screen.getByRole('button', { name: 'Open comment thread' });
    await userEvent.click(card);
    card.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it('marks the open card by lifting it, not by ringing it', () => {
    const { container } = render(<CommentThreadCard expanded>{null}</CommentThreadCard>);
    const card = container.querySelector('[data-slot="comment-thread-card"]')!;
    expect(card.className).toContain('border-(--border-stronger)');
    expect(card.className).toContain('bg-surface-200');
    // No ring of its own: the composer inside the open card already shows one.
    expect(card.className).not.toContain('ring-ring');
    // An outside ring would be cut off by the slot that clips while a card grows.
    expect(card.className).not.toContain('ring-2');
  });

  it('stops being a control once open, so the composer inside it works', () => {
    render(
      <CommentThreadCard expanded onOpen={() => {}}>
        <CommentBody body="Looks right to me." />
      </CommentThreadCard>,
    );
    expect(screen.queryByRole('button', { name: 'Open comment thread' })).toBeNull();
  });
});

describe('CommentBody', () => {
  it('links a pasted URL and leaves the sentence punctuation outside it', () => {
    render(<CommentBody body="see https://headways.ai/docs." />);
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'https://headways.ai/docs');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('never links a scheme other than http and https', () => {
    render(<CommentBody body="javascript:alert(1) and data:text/html,x" />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('keeps a click on a link from also opening the thread', async () => {
    const onOpen = vi.fn();
    const { container } = render(
      <CommentThreadCard onOpen={onOpen}>
        <CommentBody body="see https://headways.ai/docs" />
      </CommentThreadCard>,
    );
    // Queried by tag, not by role: a collapsed card is one control, so the
    // accessibility tree treats what is inside it as presentational until the
    // thread is open.
    const link = container.querySelector('a');
    expect(link).not.toBeNull();
    await userEvent.click(link!);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('CommentBody mentions', () => {
  it('marks a multi-word display name as one mention', () => {
    // The composer writes `@` plus a display name, which usually has a space
    // in it. Without the roster the pattern stops at the space and half the
    // name renders as plain text.
    const { container } = render(
      <CommentBody body="@Olivia Owner should see this." mentions={['Olivia Owner']} />,
    );
    const marked = [...container.querySelectorAll('span')].filter((el) =>
      el.className.includes('text-brand-link'),
    );
    expect(marked.map((el) => el.textContent)).toEqual(['@Olivia Owner']);
  });

  it('prefers the longer name when one prefixes another', () => {
    const { container } = render(
      <CommentBody body="@Sam Altman replied." mentions={['Sam', 'Sam Altman']} />,
    );
    const marked = [...container.querySelectorAll('span')].filter((el) =>
      el.className.includes('text-brand-link'),
    );
    expect(marked.map((el) => el.textContent)).toEqual(['@Sam Altman']);
  });

  it('still marks a bare mention when no roster is given', () => {
    const { container } = render(<CommentBody body="@olivia take a look." />);
    const marked = [...container.querySelectorAll('span')].filter((el) =>
      el.className.includes('text-brand-link'),
    );
    expect(marked.map((el) => el.textContent)).toEqual(['@olivia']);
  });

  it('does not let a name containing regex punctuation break the pattern', () => {
    const { container } = render(
      <CommentBody body="@A.B (ops) shipped it." mentions={['A.B (ops)']} />,
    );
    const marked = [...container.querySelectorAll('span')].filter((el) =>
      el.className.includes('text-brand-link'),
    );
    expect(marked.map((el) => el.textContent)).toEqual(['@A.B (ops)']);
  });
});

describe('splitUrlPunct', () => {
  it('leaves a balanced bracket inside the URL', () => {
    expect(splitUrlPunct('https://x.com/Foo_(bar)')).toEqual(['https://x.com/Foo_(bar)', '']);
  });

  it('strips a closing bracket the match swallowed', () => {
    expect(splitUrlPunct('https://x.com/p)')).toEqual(['https://x.com/p', ')']);
  });
});

describe('CommentEntry avatars', () => {
  it('falls back to initials when someone has no picture', () => {
    render(<CommentEntry author="Olivia Owner" body="Hello." showName />);
    expect(screen.getByText('OO')).toBeInTheDocument();
    expect(screen.getByText('Olivia Owner')).toBeInTheDocument();
  });
});

describe('mentions', () => {
  const team = [
    { id: '1', name: 'Sam', email: 'sam@example.com' },
    { id: '2', name: 'Sam Altman', email: 'altman@example.com' },
  ];

  it('matches on name or email, and offers every match', () => {
    expect(filterMentions(team, 'sam').map((u) => u.id)).toEqual(['1', '2']);
    expect(filterMentions(team, 'altman@').map((u) => u.id)).toEqual(['2']);
  });

  it('reads the fragment under the cursor, and nothing when there is no mention', () => {
    expect(mentionFragmentAt('cc @oli', 7)).toBe('oli');
    expect(mentionFragmentAt('no mention here', 15)).toBeNull();
    expect(mentionFragmentAt('cc @oli and more', 16)).toBeNull();
  });

  it('replaces the fragment and leaves the trailing space the encoder needs', () => {
    expect(insertMention('cc @sa', 6, team[1]!)).toEqual({
      value: 'cc @Sam Altman ',
      cursor: 15,
    });
  });

  it('points the textarea at the highlighted option only while the list is live', () => {
    const live = mentionComboboxProps({ open: true, count: 2, listboxId: 'l', activeIndex: 1 });
    expect(live.role).toBe('combobox');
    expect(live['aria-expanded']).toBe(true);
    expect(live['aria-activedescendant']).toBe('l-opt-1');
  });

  it('leaves a plain reply box alone, rather than calling it an empty combobox', () => {
    // The role would cost the textarea its multiline semantics and announce a
    // combobox with nothing in it.
    expect(mentionComboboxProps({ open: false, count: 0, listboxId: 'l', activeIndex: 0 })).toEqual(
      {},
    );
    expect(mentionComboboxProps({ open: true, count: 0, listboxId: 'l', activeIndex: 0 })).toEqual(
      {},
    );
  });
});

describe('SelectionActions', () => {
  it('keeps the selection alive when an action is pressed', async () => {
    const onClick = vi.fn();
    render(
      <SelectionActions position={{ x: 10, y: 40 }}>
        <SelectionAction label="Comment" onClick={onClick}>
          <span>icon</span>
        </SelectionAction>
      </SelectionActions>,
    );
    const button = screen.getByRole('button', { name: 'Comment' });
    const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('widens a lone action to the touch target and splits two with a divider', () => {
    const { container: solo } = render(
      <SelectionActions position={{ x: 0, y: 0 }}>
        <SelectionAction label="Comment">
          <span>icon</span>
        </SelectionAction>
      </SelectionActions>,
    );
    expect(solo.querySelector('[data-slot="selection-action"]')?.className).toContain('w-11');

    const { container: pair } = render(
      <SelectionActions position={{ x: 0, y: 0 }}>
        <SelectionAction label="Comment">
          <span>icon</span>
        </SelectionAction>
        <SelectionAction label="Edit source">
          <span>icon</span>
        </SelectionAction>
      </SelectionActions>,
    );
    expect(pair.querySelectorAll('[data-slot="selection-action"]')[0]?.className).toContain('w-8');
    expect(selectionActionsWidth(1)).toBe(44);
    // Two 32px slots, the 4px divider, and the 4px gap off the selection.
    expect(selectionActionsWidth(2)).toBe(72);
  });

  it('measures the chip it paints, which is not the target it sits in', () => {
    // The group is a 44px touch target; the chip insets 8px inside it. Placing
    // anything against the target leaves a gap the reader reads as a mistake.
    expect(selectionChipBox(2).height).toBe(28);
    // Left padding, then a 32px slot per action with a hairline between.
    expect(selectionChipBox(2)).toEqual({ left: 4, right: 4 + 64 + 1, height: 28 });
    // A lone action fills the target and insets from both of its edges.
    expect(selectionChipBox(1)).toEqual({ left: 8, right: 36, height: 28 });
  });

  it('holds a pill of two off the selection, and leaves a lone one centred', () => {
    const { container: pair } = render(
      <SelectionActions position={{ x: 0, y: 0 }}>
        <SelectionAction label="Comment">
          <span>icon</span>
        </SelectionAction>
        <SelectionAction label="Edit source">
          <span>icon</span>
        </SelectionAction>
      </SelectionActions>,
    );
    expect(pair.querySelector('[data-slot="selection-actions"]')?.className).toContain('pl-1');
    const { container: solo } = render(
      <SelectionActions position={{ x: 0, y: 0 }}>
        <SelectionAction label="Comment">
          <span>icon</span>
        </SelectionAction>
      </SelectionActions>,
    );
    // Its chip is already inset inside the 44px target, so it needs no gap.
    expect(solo.querySelector('[data-slot="selection-actions"]')?.className).not.toContain('pl-1');
  });

  it('renders nothing when a surface offers no actions', () => {
    const { container } = render(
      <SelectionActions position={{ x: 0, y: 0 }}>{null}</SelectionActions>,
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('CommentComposer', () => {
  const props = {
    value: '',
    onValueChange: () => {},
    onSubmit: () => {},
    onCancel: () => {},
    autoFocus: false,
  };

  it('waits for something to send before it offers to send it', () => {
    const { rerender } = render(<CommentComposer {...props} submitLabel="Comment" />);
    expect(screen.getByRole('button', { name: 'Comment' })).toBeDisabled();
    rerender(<CommentComposer {...props} value="Worth a look" submitLabel="Comment" />);
    expect(screen.getByRole('button', { name: 'Comment' })).toBeEnabled();
  });

  it('is one box, with no second way to abandon the draft', () => {
    render(<CommentComposer {...props} submitLabel="Reply" />);
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
  });

  it('offers a mention only where the surface can handle one', async () => {
    const onMention = vi.fn();
    const { rerender } = render(<CommentComposer {...props} />);
    expect(screen.queryByRole('button', { name: 'Mention someone' })).toBeNull();
    rerender(<CommentComposer {...props} onMention={onMention} />);
    await userEvent.click(screen.getByRole('button', { name: 'Mention someone' }));
    expect(onMention).toHaveBeenCalled();
  });

  it('cancels on Escape, so a surface never needs a button for it', async () => {
    const onCancel = vi.fn();
    render(<CommentComposer {...props} onCancel={onCancel} label="Add a comment" />);
    await userEvent.type(screen.getByLabelText('Add a comment'), '{Escape}');
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('CommentEntryActions', () => {
  it('stays out of the way until the comment is hovered', () => {
    render(
      <CommentEntry
        author="Olivia Owner"
        body="Is this the number on the homepage?"
        actions={
          <CommentEntryActions>
            <button type="button">Resolve</button>
          </CommentEntryActions>
        }
      />,
    );
    const row = screen.getByRole('button', { name: 'Resolve' }).parentElement!;
    expect(row.className).toContain('opacity-0');
    expect(row.className).toContain('group-hover/entry:opacity-100');
  });

  it('stays put while its menu is open, which the pointer has to leave the comment to reach', () => {
    render(
      <CommentEntry
        author="Olivia Owner"
        body="Is this the number on the homepage?"
        actions={
          <CommentEntryActions pinned>
            <button type="button">Resolve</button>
          </CommentEntryActions>
        }
      />,
    );
    expect(screen.getByRole('button', { name: 'Resolve' }).parentElement!.className).toContain(
      'opacity-100',
    );
  });
});

describe('CommentGutterMarkerGroup', () => {
  it('grows leftward from the margin, so the page keeps its width', () => {
    const { container } = render(
      <CommentGutterMarkerGroup top={40} right={900}>
        <CommentGutterMarker aria-label="one" />
        <CommentGutterMarker aria-label="two" />
      </CommentGutterMarkerGroup>,
    );
    const group = container.querySelector('[data-slot="comment-gutter-marker-group"]');
    // Positioned by its right edge: the stack hangs off the margin rather
    // than running out of it into whatever is to the right.
    expect((group as HTMLElement).style.left).toBe('900px');
    expect((group as HTMLElement).style.transform).toBe('translateX(-100%)');
  });

  it('lets a mark in a stack sit in the flow, and alone sit where it is put', () => {
    const { container } = render(
      <>
        <CommentGutterMarker aria-label="stacked" z={2} />
        <CommentGutterMarker aria-label="alone" top={10} left={20} />
      </>,
    );
    const [stacked, alone] = Array.from(
      container.querySelectorAll('[data-slot="comment-gutter-marker"]'),
    ) as HTMLElement[];
    // A stacked mark is laid out by its group, so it must not be absolute.
    expect(stacked!.className).toContain('relative');
    expect(stacked!.style.zIndex).toBe('2');
    expect(alone!.className).toContain('absolute');
    expect(alone!.style.top).toBe('10px');
  });
});

describe('commentPopoverPlacement', () => {
  const chip = selectionChipBox(2);
  /** A pill off the right of a passage that ends at x=340, y=140. */
  const pillAt = (right: number, bottom: number) => ({
    left: right + chip.left,
    right: right + chip.right,
    bottom,
  });

  it('stacks under the pill, which is the one way a card opens', () => {
    const p = commentPopoverPlacement({ pill: pillAt(340, 140), containerWidth: 1100 });
    // The chip's left edge, and one gap under its lower edge.
    expect(p).toEqual({ top: 140 + COMMENT_POPOVER.gap, left: 340 + chip.left, side: 'below' });
  });

  it('takes the pill’s own edges, not the passage’s', () => {
    // The card never sees a rect, so a passage whose rows disagree with the
    // pill (a table cell taller and wider than its words) cannot move it.
    const p = commentPopoverPlacement({
      pill: { left: 500, right: 565, bottom: 300 },
      containerWidth: 1100,
    });
    expect(p.left).toBe(500);
    expect(p.top).toBe(304);
  });

  it('swaps to the pill’s other edge where its left one leaves no room', () => {
    const p = commentPopoverPlacement({ pill: pillAt(740, 120), containerWidth: 900 });
    // The chip runs 744 to 809, and 744 + 320 would pass the container, so the
    // card hangs from the chip's right edge rather than drifting off the pill.
    expect(p.left + COMMENT_POPOVER.width).toBe(740 + chip.right);
    expect(p.top).toBe(120 + COMMENT_POPOVER.gap);
  });

  it('keeps the card in the container when even that would overflow', () => {
    const p = commentPopoverPlacement({ pill: pillAt(740, 120), containerWidth: 800 });
    // The chip's right edge is 809, past the container's own 800. The
    // container wins: a card off the page is no use to anyone.
    expect(p.left).toBe(800 - COMMENT_POPOVER.width);
  });

  it('never places the card off the left of a container narrower than it is', () => {
    const p = commentPopoverPlacement({ pill: pillAt(340, 140), containerWidth: 200 });
    expect(p.left).toBe(0);
    expect(p.side).toBe('below');
  });
});

describe('selectionRowRects', () => {
  it('merges the fragments of one line into a single row', () => {
    const rows = selectionRowRects([
      { top: 10, left: 0, width: 50, height: 20 },
      { top: 10.4, left: 50, width: 30, height: 20 },
    ]);
    expect(rows).toEqual([{ top: 10, left: 0, width: 80, height: 20 }]);
  });

  it('fills every line to the column when the passage runs over more than one', () => {
    const rows = selectionRowRects(
      [
        { top: 0, left: 40, width: 260, height: 20 },
        { top: 20, left: 0, width: 300, height: 20 },
        { top: 40, left: 0, width: 120, height: 20 },
      ],
      { left: 0, right: 400 },
    );
    expect(rows).toEqual([
      // Runs to the column's right edge, which is where the pill then sits.
      { top: 0, left: 40, width: 360, height: 20 },
      { top: 20, left: 0, width: 400, height: 20 },
      // The last line stops where the words do.
      { top: 40, left: 0, width: 120, height: 20 },
    ]);
  });

  it('leaves a one-line passage at the width of its words', () => {
    const rows = selectionRowRects([{ top: 0, left: 40, width: 100, height: 20 }], {
      left: 0,
      right: 400,
    });
    expect(rows).toEqual([{ top: 0, left: 40, width: 100, height: 20 }]);
  });

  it('drops a degenerate rect rather than painting it', () => {
    expect(selectionRowRects([{ top: 0, left: 0, width: 0, height: 20 }])).toEqual([]);
  });
});

describe('unread and reactions', () => {
  it('marks an unread comment and leaves a read one unmarked', () => {
    const { container } = render(
      <CommentThreadEntries>
        <CommentEntry author="Olivia Owner" body="New." showName marker={<CommentUnreadDot />} />
        <CommentEntry author="Sam Second" body="Seen." showName />
      </CommentThreadEntries>,
    );
    expect(container.querySelectorAll('[data-slot="comment-unread-dot"]')).toHaveLength(1);
    expect(screen.getByLabelText('Unread')).toBeTruthy();
  });

  it('fades the dot for the action row only when there is one to replace it', () => {
    const { container } = render(
      <>
        <CommentEntry author="A" body="x" showName marker={<CommentUnreadDot swap />} />
        <CommentEntry author="B" body="y" showName marker={<CommentUnreadDot />} />
      </>,
    );
    const [swapped, kept] = Array.from(
      container.querySelectorAll('[data-slot="comment-unread-dot"]'),
    );
    expect(swapped?.className).toContain('group-hover/entry:opacity-0');
    expect(kept?.className).not.toContain('group-hover/entry:opacity-0');
  });

  it('reads the reader own reaction as pressed and reports the tally', async () => {
    const onClick = vi.fn();
    render(
      <CommentReactionRow>
        <CommentReactionPill emoji="👍" count={3} mine aria-label="thumbs up 3" />
        <CommentReactionPill emoji="👀" count={1} aria-label="eyes 1" onClick={onClick} />
      </CommentReactionRow>,
    );
    expect(screen.getByLabelText('thumbs up 3').getAttribute('aria-pressed')).toBe('true');
    const other = screen.getByLabelText('eyes 1');
    expect(other.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(other);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('offers each emoji as a menu item the menu can move between', async () => {
    const onToggle = vi.fn();
    render(<CommentReactionPicker emoji={['👍', '👀']} mine={['👍']} open onToggle={onToggle} />);
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual(['👍', '👀']);
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    // Nothing in the menu but its items, so the arrow keys and the typeahead
    // have somewhere to go.
    expect(screen.getByRole('menu').querySelector('button')).toBeNull();
    await userEvent.click(items[1]!);
    expect(onToggle).toHaveBeenCalledWith('👀', true);
    await userEvent.click(items[0]!);
    expect(onToggle).toHaveBeenLastCalledWith('👍', false);
  });

  it('keeps a reaction out of the tab order while its card is one control', () => {
    const { container } = render(
      <CommentThreadCard onOpen={() => {}}>
        <CommentEntry
          author="Olivia Owner"
          body="Ship it."
          showName
          footer={
            <CommentReactionRow>
              <CommentReactionPill emoji="🎉" count={1} />
            </CommentReactionRow>
          }
        />
      </CommentThreadCard>,
    );
    const pill = container.querySelector('[data-slot="comment-reaction-pill"]')!;
    expect(pill.getAttribute('tabindex')).toBe('-1');
  });

  it('puts reactions under the body rather than beside it', () => {
    const { container } = render(
      <CommentEntry
        author="Olivia Owner"
        body="Ship it."
        showName
        footer={
          <CommentReactionRow>
            <CommentReactionPill emoji="🎉" count={1} />
          </CommentReactionRow>
        }
      />,
    );
    const entry = container.querySelector('[data-slot="comment-entry"]')!;
    const body = entry.querySelector('[data-slot="comment-body"]')!;
    const row = entry.querySelector('[data-slot="comment-reaction-row"]')!;
    expect(body.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
