'use client';

import * as React from 'react';
import { ChevronRightIcon, SearchIcon } from 'lucide-react';

import { cn } from '../../utils';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './popover';

/** A single selectable row in a {@link CommandMenu}. */
interface CommandMenuItem {
  id: string;
  label: string;
  /** Leading glyph; rendered at size-4 with muted ink unless it carries its own color class. */
  icon?: React.ReactNode;
  /** Right-aligned hint text (e.g. a shortcut or count). */
  hint?: string;
  /** Right-aligned rich slot (chip, avatar). Sits before the chevron. */
  trailing?: React.ReactNode;
  /** Shows a chevron, signalling the row opens a nested menu rather than selecting. */
  hasSubmenu?: boolean;
  /** Extra terms matched by the search filter in addition to `label`. */
  keywords?: string[];
  /** Override the label's classes (e.g. a larger size for top-level categories). */
  labelClassName?: string;
  disabled?: boolean;
}

/** A labelled cluster of items. `heading` is optional for ungrouped lists. */
interface CommandMenuGroup {
  heading?: string;
  items: CommandMenuItem[];
}

interface CommandMenuProps {
  /** Grouped item source. Empty groups are skipped. */
  items: CommandMenuGroup[];
  /** Fired when a non-disabled, non-submenu row is chosen (Enter or click). */
  onSelect: (item: CommandMenuItem) => void;
  /** Fired when a submenu row is chosen. Falls back to `onSelect` when omitted. */
  onSubmenu?: (item: CommandMenuItem) => void;
  /** Render the search field. Defaults to true. */
  searchable?: boolean;
  placeholder?: string;
  /** Controlled search value. Leave undefined for internal state. */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Copy shown when the filter matches nothing. */
  emptyMessage?: string;
  /** Cap each group's matched rows (after filtering) to its first N. */
  maxItemsPerGroup?: number;
  /** Optional persistent footer (e.g. a "Connect more" action). */
  footer?: React.ReactNode;
  /** Stable id root for aria-activedescendant wiring. */
  id?: string;
  className?: string;
}

/** Imperative controls for driving the menu from outside (inline trigger menus
 *  keep focus in the editor and forward arrow/enter keys here). */
interface CommandMenuHandle {
  /** Move the highlight down (1) or up (-1), wrapping. */
  move: (direction: 1 | -1) => void;
  /** Fire onSelect/onSubmenu for the currently highlighted row. */
  commitHighlighted: () => void;
}

function normalize(value: string): string {
  return value.toLowerCase().trim();
}

// Strip everything but letters/digits so a multi-word label is reachable as its
// spaceless/camelCase form: "Google Drive" / "google-drive" → "googledrive".
function alnum(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function itemMatches(item: CommandMenuItem, query: string): boolean {
  if (!query) return true;
  const haystack = [item.label, ...(item.keywords ?? [])].join(' ').toLowerCase();
  // Raw substring match, plus an alphanumeric-only match so a query without the
  // label's spaces/punctuation (e.g. "googledr" for "Google Drive") still hits.
  // Guard the empty alnum case so a punctuation-only query doesn't match all.
  const aq = alnum(query);
  return haystack.includes(query) || (aq !== '' && alnum(haystack).includes(aq));
}

/** Filtered match count for a query — the same matching the menu renders. Lets a
 *  caret-anchored caller hide the menu and release Enter when nothing matches. */
function countCommandMenuMatches(items: CommandMenuGroup[], query: string): number {
  const normalized = normalize(query);
  // Disabled rows render but can't be committed — counting them would keep the
  // menu open while Enter has nothing to select (the swallowed-Enter bug).
  return items.reduce(
    (n, group) =>
      n + group.items.filter((item) => !item.disabled && itemMatches(item, normalized)).length,
    0,
  );
}

/**
 * Presentational, keyboard-driven, searchable command list. Self-contained: no
 * cmdk dependency. Compose it inside the existing Popover via
 * {@link CommandMenuPopover}, or drop the body anywhere a panel is needed.
 *
 * Highlight is a flat index across the filtered, flattened item list. Arrow keys
 * wrap; Home/End jump to ends; Enter fires onSelect (or onSubmenu); type-to-filter
 * runs through the search field. Mouse hover mirrors keyboard highlight.
 */
const CommandMenu = React.forwardRef<CommandMenuHandle, CommandMenuProps>(function CommandMenu(
  {
    items,
    onSelect,
    onSubmenu,
    searchable = true,
    placeholder = 'Search…',
    value,
    onValueChange,
    emptyMessage = 'No results',
    maxItemsPerGroup,
    footer,
    id,
    className,
  },
  ref,
) {
  const reactId = React.useId();
  const baseId = id ?? `command-menu-${reactId}`;
  const listId = `${baseId}-list`;

  const [internalValue, setInternalValue] = React.useState('');
  const isControlled = value !== undefined;
  const query = isControlled ? value : internalValue;

  const setQuery = React.useCallback(
    (next: string) => {
      if (!isControlled) setInternalValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange],
  );

  // Flatten the filtered groups so the highlight is a single linear index that
  // skips disabled rows for selection but still renders them.
  const { renderGroups, flatItems, truncated } = React.useMemo(() => {
    const normalized = normalize(query);
    const flat: CommandMenuItem[] = [];
    let dropped = 0;
    const groups = items
      .map((group) => {
        const matched = group.items.filter((item) => itemMatches(item, normalized));
        if (maxItemsPerGroup && matched.length > maxItemsPerGroup) {
          dropped += matched.length - maxItemsPerGroup;
        }
        return {
          heading: group.heading,
          items: maxItemsPerGroup ? matched.slice(0, maxItemsPerGroup) : matched,
        };
      })
      .filter((group) => group.items.length > 0);
    for (const group of groups) flat.push(...group.items);
    return { renderGroups: groups, flatItems: flat, truncated: dropped };
  }, [items, query, maxItemsPerGroup]);

  const selectableIndexes = React.useMemo(
    () => flatItems.map((item, i) => (item.disabled ? -1 : i)).filter((i) => i !== -1),
    [flatItems],
  );

  const [highlight, setHighlight] = React.useState(0);

  // Keep the highlight valid as the result set changes. Clamp rather than always
  // reset to the first row: a parent re-render (e.g. the inline trigger menu
  // re-firing onTrigger on arrow keyup) recreates `items` with the same content,
  // and a hard reset there would snap the cursor back to the top mid-navigation.
  React.useEffect(() => {
    setHighlight((cur) => (selectableIndexes.includes(cur) ? cur : (selectableIndexes[0] ?? -1)));
  }, [selectableIndexes]);

  const listRef = React.useRef<HTMLDivElement>(null);

  const moveHighlight = React.useCallback(
    (direction: 1 | -1) => {
      if (selectableIndexes.length === 0) return;
      setHighlight((current) => {
        const pos = selectableIndexes.indexOf(current);
        const nextPos =
          pos === -1
            ? direction === 1
              ? 0
              : selectableIndexes.length - 1
            : (pos + direction + selectableIndexes.length) % selectableIndexes.length;
        return selectableIndexes[nextPos] ?? current;
      });
    },
    [selectableIndexes],
  );

  const commit = React.useCallback(
    (item: CommandMenuItem) => {
      if (item.disabled) return;
      if (item.hasSubmenu) (onSubmenu ?? onSelect)(item);
      else onSelect(item);
    },
    [onSelect, onSubmenu],
  );

  React.useImperativeHandle(
    ref,
    () => ({
      move: moveHighlight,
      commitHighlighted: () => {
        const item = flatItems[highlight];
        if (item) commit(item);
      },
    }),
    [moveHighlight, commit, flatItems, highlight],
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent) => {
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault();
          moveHighlight(1);
          break;
        case 'ArrowUp':
          event.preventDefault();
          moveHighlight(-1);
          break;
        case 'Home':
          event.preventDefault();
          setHighlight(selectableIndexes[0] ?? -1);
          break;
        case 'End':
          event.preventDefault();
          setHighlight(selectableIndexes[selectableIndexes.length - 1] ?? -1);
          break;
        case 'Enter': {
          event.preventDefault();
          const item = flatItems[highlight];
          if (item) commit(item);
          break;
        }
        case 'Escape':
          // Clear a non-empty filter first; let an empty Esc bubble so a parent
          // Popover/Dialog can close on the second press.
          if (query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery('');
          }
          break;
        default:
          break;
      }
    },
    [moveHighlight, selectableIndexes, flatItems, highlight, commit, query, setQuery],
  );

  // Keep the highlighted row in view as the cursor moves via keyboard.
  React.useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${highlight}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [highlight]);

  const activeId = highlight >= 0 ? `${baseId}-option-${highlight}` : undefined;
  const isEmpty = flatItems.length === 0;

  return (
    <div
      data-slot="command-menu"
      className={cn(
        'flex w-80 flex-col overflow-hidden rounded-(--radius-lg) bg-(--background-overlay) text-(--foreground-default)',
        className,
      )}
      onKeyDown={searchable ? undefined : handleKeyDown}
      // When the search field is hidden the container itself takes focus and
      // keyboard input, so it must be tabbable and carry the activedescendant.
      tabIndex={searchable ? undefined : 0}
      role={searchable ? undefined : 'combobox'}
      aria-expanded={searchable ? undefined : true}
      aria-controls={searchable ? undefined : listId}
      aria-activedescendant={searchable ? undefined : activeId}
    >
      {searchable ? (
        <div className="flex items-center gap-2 border-b border-(--border-default) px-3">
          <SearchIcon className="size-4 shrink-0 text-(--foreground-muted)" aria-hidden />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            className="h-10 w-full bg-transparent text-(length:--text-sm) text-(--foreground-default) outline-none placeholder:text-(--foreground-muted)"
          />
        </div>
      ) : null}

      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Commands"
        className="max-h-72 overflow-x-hidden overflow-y-auto p-1"
      >
        {isEmpty ? (
          <div className="px-3 py-6 text-center text-(length:--text-sm) text-(--foreground-muted)">
            {emptyMessage}
          </div>
        ) : (
          renderGroups.map((group, groupIndex) => {
            const headingId = group.heading ? `${baseId}-group-${groupIndex}` : undefined;
            return (
              <div key={group.heading ?? groupIndex} role="group" aria-labelledby={headingId}>
                {group.heading ? (
                  <div
                    id={headingId}
                    className="px-2 pt-2 pb-1 text-(length:--text-2xs) font-semibold tracking-wide text-(--foreground-muted) uppercase"
                  >
                    {group.heading}
                  </div>
                ) : null}
                {group.items.map((item) => {
                  const flatIndex = flatItems.indexOf(item);
                  const isActive = flatIndex === highlight;
                  return (
                    <div
                      key={item.id}
                      id={`${baseId}-option-${flatIndex}`}
                      data-index={flatIndex}
                      role="option"
                      aria-selected={isActive}
                      aria-disabled={item.disabled || undefined}
                      onPointerMove={() => {
                        if (!item.disabled) setHighlight(flatIndex);
                      }}
                      // Keep focus where it is (e.g. the composer caret) so clicking
                      // a row doesn't blur the editor and tear down an open trigger
                      // before the click selects.
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => commit(item)}
                      className={cn(
                        'flex cursor-pointer items-center gap-2.5 rounded-(--radius-sm) px-2 py-1.5 text-(length:--text-sm) outline-none select-none',
                        item.disabled && 'pointer-events-none italic opacity-50',
                        isActive && 'bg-(--background-selection) text-(--foreground-default)',
                      )}
                    >
                      {item.icon ? (
                        // Content-sized: each leading element keeps its natural
                        // width (glyph or 24px avatar) and the row gap is the same
                        // for all, so a small glyph doesn't leave a big gap and an
                        // avatar doesn't crowd the label. Left edge lines up with
                        // the search icon/heading since it's the first child.
                        <span className="flex shrink-0 items-center text-(--foreground-light) [&_svg]:size-4">
                          {item.icon}
                        </span>
                      ) : null}
                      <span
                        className={cn(
                          'flex-1 truncate',
                          item.labelClassName ?? 'text-(length:--text-sm)',
                        )}
                      >
                        {item.label}
                      </span>
                      {item.hint ? (
                        <span className="shrink-0 text-(length:--text-xs) text-(--foreground-muted)">
                          {item.hint}
                        </span>
                      ) : null}
                      {item.trailing ? (
                        <span className="flex shrink-0 items-center">{item.trailing}</span>
                      ) : null}
                      {item.hasSubmenu ? (
                        <ChevronRightIcon
                          className="size-4 shrink-0 text-(--foreground-muted)"
                          aria-hidden
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            );
          })
        )}
      </div>

      {footer ? <div className="border-t border-(--border-default) p-1">{footer}</div> : null}
      {!footer && truncated > 0 ? (
        <div className="text-(--foreground-lighter) border-t border-(--border-default) px-2 py-1 text-xs">
          {truncated} more — type to narrow
        </div>
      ) : null}
    </div>
  );
});

interface CommandMenuPopoverProps extends CommandMenuProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  /** Trigger node, rendered via Popover anchor + trigger. */
  trigger?: React.ReactNode;
  /** Render an invisible anchor instead of a trigger (for caret-anchored use). */
  anchor?: React.ReactNode;
  align?: React.ComponentProps<typeof PopoverContent>['align'];
  side?: React.ComponentProps<typeof PopoverContent>['side'];
  sideOffset?: number;
  contentClassName?: string;
  /** Forwarded to the inner CommandMenu for external keyboard control. */
  commandRef?: React.Ref<CommandMenuHandle>;
  /** When false, the popover doesn't pull focus on open — caret-anchored inline
   *  menus keep focus in the editor and forward keys via `commandRef`. */
  autoFocusContent?: boolean;
}

/**
 * CommandMenu wrapped in the existing Popover. Use `trigger` for a button-opened
 * menu (the `+` composer menu) or `anchor` for caret-anchored slash/mention
 * popovers. The body keeps all of CommandMenu's keyboard + a11y behaviour.
 */
function CommandMenuPopover({
  open,
  onOpenChange,
  defaultOpen,
  trigger,
  anchor,
  align = 'start',
  side,
  sideOffset = 6,
  contentClassName,
  commandRef,
  autoFocusContent = true,
  ...menuProps
}: CommandMenuPopoverProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange} defaultOpen={defaultOpen}>
      {anchor ? <PopoverAnchor asChild>{anchor}</PopoverAnchor> : null}
      {trigger ? <PopoverTrigger asChild>{trigger}</PopoverTrigger> : null}
      <PopoverContent
        align={align}
        side={side}
        sideOffset={sideOffset}
        // The body owns its own padding, radius, and surface; strip the
        // Popover defaults so the menu chrome isn't double-applied.
        className={cn('w-80 border-(--border-default) p-0 shadow-(--shadow-lg)', contentClassName)}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          // Inline/anchored menus keep focus in the editor (keys are forwarded
          // via commandRef); only the button-opened menu claims focus itself.
          if (!autoFocusContent) return;
          const root = event.currentTarget as HTMLElement;
          const focusable = root.querySelector<HTMLElement>('input, [tabindex]');
          focusable?.focus();
        }}
      >
        <CommandMenu ref={commandRef} {...menuProps} />
      </PopoverContent>
    </Popover>
  );
}

export { CommandMenu, CommandMenuPopover, countCommandMenuMatches };
export type {
  CommandMenuItem,
  CommandMenuGroup,
  CommandMenuProps,
  CommandMenuPopoverProps,
  CommandMenuHandle,
};
