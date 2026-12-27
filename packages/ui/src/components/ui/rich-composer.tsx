'use client';

import * as React from 'react';

import { cn } from '../../utils';
import {
  chipClassName,
  chipAvatarHtml,
  chipGlyphHtml,
  chipLogoHtml,
  isAgentMentionLabel,
  truncateMiddle,
} from './chip';

/**
 * RichComposer — a contenteditable editor with an atomic-token model.
 *
 * This is a from-scratch token editor (no Tiptap) that emulates Tiptap's feel:
 * smooth atomic inline tokens, clean caret behavior, paste-as-plaintext. It
 * follows the same "uncontrolled with imperative reset" pattern as
 * ContentEditableEditor — React never owns the DOM on a keystroke basis, which
 * is what keeps the caret from jumping. State flows out via `onChange`; the DOM
 * is mutated imperatively only via the ref API (insertToken/clear).
 *
 * ─── Value model ─────────────────────────────────────────────────────────────
 * Content serializes to an ordered node list so a token's position in the text
 * is preserved:
 *
 *   ComposerNode =
 *     | { type: 'text'; value: string }
 *     | { type: 'token'; token: ComposerToken }
 *
 *   ComposerValue = { text: string; nodes: ComposerNode[]; tokens: ComposerToken[] }
 *
 * `text` is the flat string with each token rendered as its label (what you'd
 * copy). `nodes` is the ordered interleave used to reconstruct or submit. The
 * standalone `serialize(root)` helper produces this from a DOM root.
 *
 * Tokens are DOM spans marked `data-token` carrying `data-token-id`,
 * `data-token-type`, `data-token-label`, and a base64 `data-token-data` payload.
 */

export type ComposerToken = {
  type: string;
  id: string;
  label: string;
  /** Arbitrary caller payload (member id, skill slug, connector ref, etc.). */
  data?: unknown;
};

export type ComposerNode =
  | { type: 'text'; value: string }
  | { type: 'token'; token: ComposerToken };

export type ComposerValue = {
  text: string;
  nodes: ComposerNode[];
  tokens: ComposerToken[];
};

export type TriggerInfo = {
  char: '/' | '@' | '#';
  /** Text typed after the trigger char up to the caret. */
  query: string;
  /** Caret rect, viewport coords; anchor a menu against this. */
  rect: DOMRect;
};

export type RichComposerHandle = {
  /** Insert a token at the current caret (or at the end if unfocused). Pass
   *  `{ focus: false }` to seed a token without stealing focus from the page. */
  insertToken: (token: ComposerToken, options?: { focus?: boolean }) => void;
  /** Replace the active trigger run (the `/@#` char + its query) with a token.
   *  Used when a row is chosen from the inline trigger menu. Falls back to a
   *  caret insert if no trigger is currently open. */
  insertTokenAtTrigger: (token: ComposerToken) => void;
  /** Insert plain text at the current caret (or at the end if unfocused). Used by
   *  voice dictation to append transcribed speech without clobbering tokens. */
  insertText: (text: string) => void;
  /** Clear a programmatically-inserted token by id (e.g. toggling off the @HEADWAYS chip). */
  removeToken: (id: string) => void;
  /** Show/hide the caret-anchored "•••" dictation indicator. */
  setDictating: (active: boolean) => void;
  /** Replace the entire content with plain text and place the caret at the end. */
  setText: (text: string) => void;
  focus: () => void;
  clear: () => void;
  getValue: () => ComposerValue;
  /** The contenteditable element, for measuring its laid-out size (e.g. line
   *  count) without reaching into the composer's internals. */
  getEditorEl: () => HTMLElement | null;
};

export type RichComposerProps = {
  placeholder?: string;
  ariaLabel?: string;
  ariaLabelledby?: string;
  className?: string;
  disabled?: boolean;
  /** Fired on every edit with the serialized value. */
  onChange?: (value: ComposerValue) => void;
  /** Raw key handler; runs before built-in submit handling so callers can
   *  intercept (e.g. drive a trigger menu's arrow keys). Call preventDefault to
   *  stop the composer from acting on the same key. */
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  /** Fired when the configured submit chord is pressed. */
  onSubmit?: (value: ComposerValue) => void;
  /** Which chord submits. 'enter' → Enter submits, Shift+Enter inserts a
   *  newline. 'mod-enter' → Cmd/Ctrl+Enter submits, plain Enter inserts a
   *  newline. Default 'enter'. */
  submitOn?: 'enter' | 'mod-enter';
  /** Fired as the user types a `/` or `@` trigger + query at the caret. S2
   *  anchors a CommandMenu off `rect` and filters by `query`. Suppressed during
   *  IME composition. */
  onTrigger?: (info: TriggerInfo) => void;
  /** Fired when a trigger context ends (caret moved off it, char deleted, space
   *  typed, blur). S2 closes the menu here. */
  onCloseTrigger?: () => void;
  /** Fired when the user pastes clipboard files (e.g. a screenshot). Called
   *  instead of the text-paste path; the composer inserts nothing itself. */
  onPasteFiles?: (files: File[]) => void;
};

const TOKEN_SELECTOR = '[data-token="true"]';
// The transient "listening" indicator dropped at the caret during voice dictation.
const DICTATION_SELECTOR = '[data-dictation="true"]';
// Custom clipboard type carrying the ordered node model so a copied/cut token
// pastes back as a live token (not its plain-text label).
const COMPOSER_MIME = 'application/x-headways-composer';

/** Invisible marker inserted while dictation is active, tracking where
 *  transcribed speech will land. Non-editable and excluded from serialize.
 *  The visual volume indicator is shown at the mic button instead. */
function createDictationEl(doc: Document): HTMLSpanElement {
  const el = doc.createElement('span');
  el.setAttribute('data-dictation', 'true');
  el.setAttribute('contenteditable', 'false');
  el.setAttribute('aria-hidden', 'true');
  // Invisible marker — just a zero-width space to track insertion point
  el.style.width = '0';
  el.style.display = 'inline';
  el.innerHTML = '​';
  return el;
}

/** Build a token DOM node from a ComposerToken. Atomic + non-editable. */
function createTokenEl(doc: Document, token: ComposerToken): HTMLSpanElement {
  const el = doc.createElement('span');
  el.setAttribute('data-token', 'true');
  el.setAttribute('data-token-id', token.id);
  el.setAttribute('data-token-type', token.type);
  el.setAttribute('data-token-label', token.label);
  el.setAttribute('contenteditable', 'false');
  // Reuse the Chip styling so an imperatively-inserted token looks identical to
  // the React Chip component. Variant is keyed off the token type.
  el.className = chipClassName();
  el.title = token.label;
  // Payload survives serialize without re-plumbing app state through the DOM.
  // Encoded so labels/quotes in data can't break the attribute.
  if (token.data !== undefined) {
    try {
      el.setAttribute('data-token-data', encodeBase64(JSON.stringify(token.data)));
    } catch {
      // Non-serializable data is dropped rather than crashing the editor.
    }
  }
  // Icon + label, matching the Badge component. The icon markup is our own
  // trusted constant; the label is escaped since it flows through innerHTML.
  // data-token-label carries the raw label for serialize/copy. Tokens are
  // removed with Backspace/Delete, not a hover control.
  const escaped = escapeHtml(truncateMiddle(token.label, 28));
  // Mentions and connectors lead with their picked-from media — the teammate's
  // avatar or the connector's logo — and drop the trigger glyph entirely. Skills
  // keep the `/` glyph (a slash command has no avatar/logo). The HEADWAYS agent
  // chip leads with its text alone — the logomark already fronts the tray
  // toggle that produced it, and the doubled mark read as noise.
  const data = token.data as { image?: string | null } | undefined;
  const isAgentMention = token.type === 'mention' && isAgentMentionLabel(token.label);
  const leading = isAgentMention
    ? ''
    : token.type === 'mention'
      ? chipAvatarHtml(token.label, data?.image)
      : token.type === 'connector'
        ? chipLogoHtml(data?.image)
        : chipGlyphHtml(token.type);
  el.innerHTML = leading + `<span>${escaped}</span>`;
  // A connector whose logo asset is missing (no bundled brand mark)
  // would otherwise render a broken-image box — drop the logo wrapper on error
  // so the chip falls back to just its label.
  const logo = el.querySelector('img[data-chip-logo-img]');
  if (logo) logo.addEventListener('error', () => logo.closest('[data-chip-logo]')?.remove());
  return el;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A boundary node sits right before the caret and isn't whitespace — i.e. text
 *  not ending in a space, or another token. Used to decide whether to prefix an
 *  inserted token with a separating space. */
function isNonSpaceBoundary(node: Node | null): boolean {
  if (!node) return false;
  if (node.nodeType === Node.TEXT_NODE) {
    const t = node.textContent ?? '';
    return t.length > 0 && !/\s$/.test(t);
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    return (node as Element).matches?.(TOKEN_SELECTOR) ?? false;
  }
  return false;
}

function caretNeedsLeadingSpace(range: Range): boolean {
  const { startContainer, startOffset } = range;
  if (startContainer.nodeType === Node.TEXT_NODE) {
    if (startOffset > 0) {
      const ch = (startContainer.textContent ?? '')[startOffset - 1];
      return !!ch && !/\s/.test(ch);
    }
    return isNonSpaceBoundary(startContainer.previousSibling);
  }
  // Element container: the node immediately before the caret offset.
  return isNonSpaceBoundary(startContainer.childNodes[startOffset - 1] ?? null);
}

// UTF-8 safe base64 via btoa/atob. The editor only runs in the browser
// (contenteditable), so these globals are always present; the encode wrapper
// keeps multibyte labels/data intact.
function encodeBase64(s: string): string {
  return btoa(unescape(encodeURIComponent(s)));
}

function decodeBase64(s: string): string {
  return decodeURIComponent(escape(atob(s)));
}

function readToken(el: Element): ComposerToken {
  const raw = el.getAttribute('data-token-data');
  let data: unknown;
  if (raw != null) {
    try {
      data = JSON.parse(decodeBase64(raw));
    } catch {
      data = undefined;
    }
  }
  return {
    id: el.getAttribute('data-token-id') ?? '',
    type: el.getAttribute('data-token-type') ?? 'generic',
    label: el.getAttribute('data-token-label') ?? (el.textContent || ''),
    ...(data !== undefined ? { data } : {}),
  };
}

/**
 * Serialize a contenteditable root into the ordered value model. Walks the DOM
 * in document order; token spans become token nodes, everything else collapses
 * to text. Adjacent text segments are merged. `<br>` and block boundaries map to
 * newlines so multiline content round-trips.
 */
export function serialize(root: HTMLElement): ComposerValue {
  const nodes: ComposerNode[] = [];
  const tokens: ComposerToken[] = [];

  const pushText = (value: string) => {
    if (!value) return;
    const last = nodes[nodes.length - 1];
    if (last && last.type === 'text') last.value += value;
    else nodes.push({ type: 'text', value });
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      // NBSP spacers we insert around tokens normalize back to plain spaces so
      // the serialized value never leaks   to consumers.
      pushText((node.textContent ?? '').replace(/ /g, ' '));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    // The transient dictation indicator is decorative — never part of the value.
    if (el.matches(DICTATION_SELECTOR)) return;
    if (el.matches(TOKEN_SELECTOR)) {
      const token = readToken(el);
      tokens.push(token);
      nodes.push({ type: 'token', token });
      // A chip is contenteditable=false, but that only discourages editing it —
      // a keystroke at the chip boundary can still land as a raw text node
      // inside the span. Everything the chip renders itself (glyph/avatar/logo
      // and the label) lives in child ELEMENTS, so a direct text child is the
      // user's, and returning without it is how a typed sentence disappears
      // between the editor and the stored value.
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          pushText((child.textContent ?? '').replace(/ /g, ' '));
        }
      }
      return;
    }
    if (el.tagName === 'BR') {
      pushText('\n');
      return;
    }
    const block = isBlock(el);
    for (const child of Array.from(el.childNodes)) walk(child);
    // A block element (div from Enter) ends a line; don't double-count the
    // editor root itself.
    if (block && el !== root) pushText('\n');
  };

  for (const child of Array.from(root.childNodes)) walk(child);

  // Trim a single trailing newline the block walk may add after the last line.
  const lastNode = nodes[nodes.length - 1];
  if (lastNode && lastNode.type === 'text' && lastNode.value.endsWith('\n')) {
    lastNode.value = lastNode.value.replace(/\n$/, '');
    if (lastNode.value === '') nodes.pop();
  }

  const text = nodes.map((n) => (n.type === 'text' ? n.value : n.token.label)).join('');

  return { text, nodes, tokens };
}

function isBlock(el: Element): boolean {
  const tag = el.tagName;
  return tag === 'DIV' || tag === 'P';
}

/** Whether the value carries any text or token content. */
function isValueEmpty(v: ComposerValue): boolean {
  return v.text.trim().length === 0 && v.tokens.length === 0;
}

export const RichComposer = React.forwardRef<RichComposerHandle, RichComposerProps>(
  function RichComposer(
    {
      placeholder,
      ariaLabel,
      ariaLabelledby,
      className,
      disabled,
      onChange,
      onKeyDown,
      onSubmit,
      submitOn = 'enter',
      onTrigger,
      onCloseTrigger,
      onPasteFiles,
    },
    ref,
  ) {
    const editorRef = React.useRef<HTMLDivElement | null>(null);
    // True between compositionstart/end (IME). We must not fire triggers or
    // treat keystrokes as final while a composition is in flight.
    const composingRef = React.useRef(false);
    // Whether a trigger context is currently open, so we only fire onCloseTrigger
    // on a real transition (open → closed), never repeatedly.
    const triggerOpenRef = React.useRef(false);
    // Last in-editor caret/selection, captured before focus can move to a menu
    // popover, so insertToken drops the token at the caret (not at the start).
    const savedRangeRef = React.useRef<Range | null>(null);
    // The text span of the active `/@#` trigger run (char + query), so the inline
    // menu can replace it with a token. Null when no trigger is open.
    const triggerRangeRef = React.useRef<{ node: Node; start: number; end: number } | null>(null);

    const saveSelection = React.useCallback(() => {
      const el = editorRef.current;
      if (!el) return;
      const sel = el.ownerDocument.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.focusNode)) {
        savedRangeRef.current = sel.getRangeAt(0).cloneRange();
      }
    }, []);

    // Mark tokens that fall inside the current (non-collapsed) selection so they
    // read as selected — the affordance that they can be copied/cut.
    const syncTokenSelection = React.useCallback(() => {
      const el = editorRef.current;
      if (!el) return;
      const sel = el.ownerDocument.getSelection();
      const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      const active = !!range && !range.collapsed && el.contains(range.commonAncestorContainer);
      el.querySelectorAll(TOKEN_SELECTOR).forEach((t) => {
        if (active && range!.intersectsNode(t)) t.setAttribute('data-selected', 'true');
        else t.removeAttribute('data-selected');
      });
    }, []);

    const getValue = React.useCallback((): ComposerValue => {
      const el = editorRef.current;
      if (!el) return { text: '', nodes: [], tokens: [] };
      return serialize(el);
    }, []);

    const emitChange = React.useCallback(() => {
      onChange?.(getValue());
    }, [getValue, onChange]);

    const closeTrigger = React.useCallback(() => {
      triggerRangeRef.current = null;
      if (!triggerOpenRef.current) return;
      triggerOpenRef.current = false;
      onCloseTrigger?.();
    }, [onCloseTrigger]);

    /** Inspect the caret's text run for a `/`, `@`, or `#` trigger and report it.
     *  A trigger fires when the run before the caret matches `[/@#]\S*` and the
     *  char before the trigger is start-of-line or whitespace (so `a/b` and an
     *  email's `@` mid-word don't trigger). A space in the query closes it. */
    const detectTrigger = React.useCallback(() => {
      if (composingRef.current) return;
      const sel = getSelection(editorRef.current);
      if (!sel || !sel.isCollapsed) {
        closeTrigger();
        return;
      }
      const { focusNode, focusOffset } = sel;
      if (!focusNode || focusNode.nodeType !== Node.TEXT_NODE) {
        closeTrigger();
        return;
      }
      const textBefore = (focusNode.textContent ?? '').slice(0, focusOffset);
      const m = textBefore.match(/(^|\s)([/@#])(\S*)$/);
      if (!m) {
        closeTrigger();
        return;
      }
      const char = m[2] as '/' | '@' | '#';
      const query = m[3] ?? '';
      const rect = caretRect(editorRef.current);
      if (!rect) {
        closeTrigger();
        return;
      }
      // Record the run [triggerChar … caret] so insertTokenAtTrigger can replace
      // it. start = caret − 1 (the char) − query length; the leading space (m[1])
      // stays so the token reads "… [token]".
      triggerRangeRef.current = {
        node: focusNode,
        start: focusOffset - 1 - query.length,
        end: focusOffset,
      };
      triggerOpenRef.current = true;
      onTrigger?.({ char, query, rect });
    }, [closeTrigger, onTrigger]);

    const insertToken = React.useCallback(
      (token: ComposerToken, options?: { focus?: boolean }) => {
        const el = editorRef.current;
        if (!el) return;
        const doc = el.ownerDocument;
        const focus = options?.focus !== false;
        const tokenEl = createTokenEl(doc, token);
        // A trailing space after the token keeps the caret outside the atomic
        // chip and gives a natural typing position (Tiptap-like).
        const spacer = doc.createTextNode(' ');
        const sel = doc.getSelection();
        // Insert at the caret: prefer the live in-editor selection, then the
        // caret saved before focus moved to the "+" menu, then the end. A
        // background seed always appends so it can't clobber a draft selection.
        let range: Range;
        if (focus && sel && sel.rangeCount > 0 && el.contains(sel.focusNode)) {
          range = sel.getRangeAt(0);
        } else if (
          focus &&
          savedRangeRef.current &&
          el.contains(savedRangeRef.current.startContainer)
        ) {
          range = savedRangeRef.current.cloneRange();
        } else {
          range = doc.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
        }
        range.deleteContents();
        // Separate the token from preceding text with a space so it reads (and
        // copies) cleanly: "...current text [token] ".
        const needsLeadingSpace = caretNeedsLeadingSpace(range);
        // insertNode stacks at the range start, so the visual order ends up
        // [leadingSpace?][token][spacer][caret].
        range.insertNode(spacer);
        range.insertNode(tokenEl);
        if (needsLeadingSpace) range.insertNode(doc.createTextNode(' '));
        range.setStartAfter(spacer);
        range.collapse(true);
        if (focus) {
          el.focus();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
        savedRangeRef.current = range.cloneRange();
        closeTrigger();
        emitChange();
      },
      [closeTrigger, emitChange],
    );

    // Replace the active `/@#` trigger run with a token (inline menu selection):
    // delete the typed "char + query", drop the caret there, then reuse the
    // caret-insert path so spacing/atomicity stay identical to the "+" menu.
    const insertTokenAtTrigger = React.useCallback(
      (token: ComposerToken) => {
        const el = editorRef.current;
        const tr = triggerRangeRef.current;
        if (el && tr && el.contains(tr.node)) {
          try {
            const range = el.ownerDocument.createRange();
            range.setStart(tr.node, tr.start);
            range.setEnd(tr.node, tr.end);
            range.deleteContents();
            range.collapse(true);
            const sel = el.ownerDocument.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(range);
          } catch {
            // Stale offsets (content changed) — fall back to a plain caret insert.
          }
        }
        insertToken(token);
      },
      [insertToken],
    );

    // Remove a token chip (via its hover X) plus one adjacent spacer space so the
    // surrounding text doesn't collapse to a double space.
    const clear = React.useCallback(() => {
      const el = editorRef.current;
      if (!el) return;
      el.replaceChildren();
      closeTrigger();
      emitChange();
    }, [closeTrigger, emitChange]);

    const removeToken = React.useCallback(
      (id: string) => {
        const el = editorRef.current;
        if (!el) return;
        let removed = false;
        el.querySelectorAll(`[data-token-id="${CSS.escape(id)}"]`).forEach((tokenEl) => {
          // insertToken leaves a trailing spacer after each chip — drop it too or a double space remains.
          const next = tokenEl.nextSibling;
          if (next && next.nodeType === Node.TEXT_NODE && /^\s/.test(next.textContent ?? '')) {
            const trimmed = (next.textContent ?? '').replace(/^\s/, '');
            if (trimmed) next.textContent = trimmed;
            else next.remove();
          }
          tokenEl.remove();
          removed = true;
        });
        if (!removed) return;
        updateEmptyState(el);
        closeTrigger();
        emitChange();
      },
      [closeTrigger, emitChange],
    );

    const insertText = React.useCallback(
      (text: string) => {
        const el = editorRef.current;
        if (!el || !text) return;
        const doc = el.ownerDocument;
        const sel = doc.getSelection();
        let range: Range;
        if (sel && sel.rangeCount > 0 && el.contains(sel.focusNode)) {
          range = sel.getRangeAt(0);
        } else if (savedRangeRef.current && el.contains(savedRangeRef.current.startContainer)) {
          range = savedRangeRef.current.cloneRange();
        } else {
          range = doc.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
        }
        range.deleteContents();
        const node = doc.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        el.focus();
        sel?.removeAllRanges();
        sel?.addRange(range);
        savedRangeRef.current = range.cloneRange();
        updateEmptyState(el);
        closeTrigger();
        emitChange();
      },
      [closeTrigger, emitChange],
    );

    const setDictating = React.useCallback((active: boolean) => {
      const el = editorRef.current;
      if (!el) return;
      const existing = el.querySelector(DICTATION_SELECTOR);
      if (!active) {
        existing?.remove();
        updateEmptyState(el);
        return;
      }
      if (existing) return;
      const doc = el.ownerDocument;
      const marker = createDictationEl(doc);
      // Drop the indicator at the caret (live selection, else the caret saved
      // when focus left for the mic button, else the end) so it marks where the
      // next transcribed text will land.
      const sel = doc.getSelection();
      let range: Range;
      if (sel && sel.rangeCount > 0 && el.contains(sel.focusNode)) {
        range = sel.getRangeAt(0);
      } else if (savedRangeRef.current && el.contains(savedRangeRef.current.startContainer)) {
        range = savedRangeRef.current.cloneRange();
      } else {
        range = doc.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
      }
      range.collapse(true);
      range.insertNode(marker);
      // Keep the caret before the marker so insertText lands text to its left.
      range.setStartBefore(marker);
      range.collapse(true);
      savedRangeRef.current = range.cloneRange();
      updateEmptyState(el);
    }, []);

    const setText = React.useCallback(
      (text: string) => {
        const el = editorRef.current;
        if (!el) return;
        el.textContent = text;
        updateEmptyState(el);
        // Caret to end so the user can keep typing after a prefill.
        const doc = el.ownerDocument;
        const range = doc.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = doc.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        closeTrigger();
        emitChange();
      },
      [closeTrigger, emitChange],
    );

    React.useImperativeHandle(
      ref,
      () => ({
        insertToken,
        insertTokenAtTrigger,
        insertText,
        removeToken,
        setDictating,
        setText,
        focus: () => editorRef.current?.focus(),
        clear,
        getValue,
        getEditorEl: () => editorRef.current,
      }),
      [
        insertToken,
        insertTokenAtTrigger,
        insertText,
        removeToken,
        setDictating,
        setText,
        clear,
        getValue,
      ],
    );

    const handleInput = React.useCallback(() => {
      if (disabled) return;
      updateEmptyState(editorRef.current);
      emitChange();
      detectTrigger();
      saveSelection();
      syncTokenSelection();
    }, [disabled, emitChange, detectTrigger, saveSelection, syncTokenSelection]);

    // Write the selected content to the clipboard as both plain text and the
    // ordered node model, so a copied/cut token can paste back as a live token.
    // Returns false (no tokens) so the caller can fall through to native copy.
    const writeClipboard = React.useCallback((e: React.ClipboardEvent<HTMLDivElement>): boolean => {
      const el = editorRef.current;
      if (!el) return false;
      const sel = el.ownerDocument.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.commonAncestorContainer)) return false;
      const tmp = el.ownerDocument.createElement('div');
      tmp.appendChild(range.cloneContents());
      const value = serialize(tmp);
      if (value.tokens.length === 0) return false; // let the browser handle plain text
      e.preventDefault();
      e.clipboardData.setData('text/plain', value.text);
      e.clipboardData.setData(COMPOSER_MIME, JSON.stringify(value.nodes));
      return true;
    }, []);

    const handleCopy = React.useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        writeClipboard(e);
      },
      [writeClipboard],
    );

    const handleCut = React.useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        if (writeClipboard(e)) {
          // Atomic contenteditable=false token chips survive both
          // deleteFromDocument and range.deleteContents, so remove any token that
          // the selection covers by hand, then delete the remaining text range.
          const el = e.currentTarget;
          const sel = el.ownerDocument.getSelection();
          if (sel && sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            const tokens = Array.from(el.querySelectorAll(TOKEN_SELECTOR)).filter((t) =>
              range.intersectsNode(t),
            );
            range.deleteContents();
            tokens.forEach((t) => t.remove());
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
          }
          handleInput();
        }
      },
      [disabled, writeClipboard, handleInput],
    );

    const handlePaste = React.useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        e.preventDefault();
        // Screenshot/file paste wins over text: the text/plain fallback a
        // screenshot paste carries is usually empty or a stray file path.
        // .files only — item.getAsFile() hands out a fresh File object per
        // call, so scanning items too would stage the same image twice.
        const files = Array.from(e.clipboardData.files).filter((f) => f.size > 0);
        if (onPasteFiles && files.length > 0) {
          onPasteFiles(files);
          return;
        }
        const doc = e.currentTarget.ownerDocument;
        const sel = doc.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const fragment = doc.createDocumentFragment();
        const encoded = e.clipboardData.getData(COMPOSER_MIME);
        let handled = false;
        if (encoded) {
          // Reconstruct live tokens + text from a copied composer selection.
          try {
            const nodes = JSON.parse(encoded) as ComposerNode[];
            for (const n of nodes) {
              if (n.type === 'token') fragment.appendChild(createTokenEl(doc, n.token));
              else {
                const lines = n.value.split('\n');
                lines.forEach((line, i) => {
                  if (i > 0) fragment.appendChild(doc.createElement('br'));
                  fragment.appendChild(doc.createTextNode(line));
                });
              }
            }
            handled = true;
          } catch {
            // Malformed payload: drop any partially-built nodes and fall through
            // to plain text so a forged payload can't inject half a token.
            fragment.replaceChildren();
          }
        }
        if (!handled) {
          // Plain text only: strip any HTML so pasted markup can't inject live
          // DOM. Preserve newlines as <br> so multiline paste keeps its shape.
          const text = e.clipboardData.getData('text/plain');
          const lines = text.split('\n');
          lines.forEach((line, i) => {
            if (i > 0) fragment.appendChild(doc.createElement('br'));
            fragment.appendChild(doc.createTextNode(line));
          });
        }
        const last = fragment.lastChild;
        range.insertNode(fragment);
        if (last) {
          range.setStartAfter(last);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        handleInput();
      },
      [disabled, handleInput, onPasteFiles],
    );

    const handleKeyDown = React.useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        // Consumer hook first; they may preventDefault to claim the key.
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        // IME: never treat Enter as submit while composing (the Enter commits
        // the candidate). Browsers also report keyCode 229 during composition.
        const composing = composingRef.current || e.nativeEvent.isComposing;

        if (e.key === 'Escape') {
          if (triggerOpenRef.current) {
            e.preventDefault();
            closeTrigger();
          }
          return;
        }

        // A range selection spanning a token: native delete leaves the atomic
        // contenteditable=false chip behind, so sweep covered tokens by hand.
        if (e.key === 'Backspace' || e.key === 'Delete') {
          const el = editorRef.current;
          const sel = el?.ownerDocument.getSelection();
          if (el && sel && sel.rangeCount > 0 && !sel.isCollapsed) {
            const range = sel.getRangeAt(0);
            const tokens = Array.from(el.querySelectorAll(TOKEN_SELECTOR)).filter((t) =>
              range.intersectsNode(t),
            );
            if (tokens.length > 0) {
              e.preventDefault();
              range.deleteContents();
              tokens.forEach((t) => t.remove());
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
              handleInput();
              return;
            }
          }
        }

        if (e.key === 'Backspace' && deleteTokenBeforeCaret(editorRef.current)) {
          e.preventDefault();
          handleInput();
          return;
        }
        if (e.key === 'Delete' && deleteTokenAfterCaret(editorRef.current)) {
          e.preventDefault();
          handleInput();
          return;
        }

        if (e.key === 'Enter' && !composing) {
          const mod = e.metaKey || e.ctrlKey;
          const submitNow = submitOn === 'mod-enter' ? mod : !e.shiftKey;
          if (submitNow) {
            e.preventDefault();
            const value = getValue();
            if (!isValueEmpty(value)) onSubmit?.(value);
            return;
          }
          // Otherwise fall through and let the browser insert a newline.
        }
      },
      [disabled, onKeyDown, submitOn, getValue, onSubmit, handleInput, closeTrigger],
    );

    const handleKeyUp = React.useCallback(() => {
      // Arrow keys / clicks move the caret without an input event; re-evaluate
      // the trigger context, remember the caret, and update token selection.
      detectTrigger();
      saveSelection();
      syncTokenSelection();
    }, [detectTrigger, saveSelection, syncTokenSelection]);

    // Clicking a token chip selects the whole chip (so the ring shows and it can
    // be cut/copied); clicking anywhere else falls through to normal caret
    // placement, which collapses the selection and clears the ring.
    const handleMouseDown = React.useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const el = editorRef.current;
        if (!el) return;
        const token = (e.target as Element | null)?.closest?.(TOKEN_SELECTOR);
        if (!token || !el.contains(token)) return;
        e.preventDefault();
        el.focus();
        const doc = el.ownerDocument;
        const range = doc.createRange();
        range.selectNode(token);
        const sel = doc.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        saveSelection();
        syncTokenSelection();
      },
      [saveSelection, syncTokenSelection],
    );

    const handleCompositionStart = React.useCallback(() => {
      composingRef.current = true;
    }, []);

    const handleCompositionEnd = React.useCallback(() => {
      composingRef.current = false;
      // The committed text only lands now; re-run the edit pipeline.
      handleInput();
    }, [handleInput]);

    const handleBlur = React.useCallback(() => {
      // Capture the caret before focus leaves (e.g. to the "+" menu) so a token
      // inserted from the menu lands where the user was typing.
      saveSelection();
      closeTrigger();
    }, [saveSelection, closeTrigger]);

    // Reflect empty state for the CSS placeholder on mount.
    React.useEffect(() => {
      updateEmptyState(editorRef.current);
    }, []);

    // Highlight tokens live as the selection is dragged over them — before the
    // mouse is released — by listening to selectionchange, which fires throughout
    // a drag (mouseup only fires at the end). syncTokenSelection is a no-op unless
    // a non-collapsed selection sits inside the editor.
    React.useEffect(() => {
      const el = editorRef.current;
      if (!el) return;
      const doc = el.ownerDocument;
      const onSelectionChange = () => syncTokenSelection();
      doc.addEventListener('selectionchange', onSelectionChange);
      return () => doc.removeEventListener('selectionchange', onSelectionChange);
    }, [syncTokenSelection]);

    return (
      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabelledby ? undefined : ariaLabel}
        aria-labelledby={ariaLabelledby}
        aria-disabled={disabled ? 'true' : 'false'}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck
        data-empty="true"
        data-placeholder={placeholder}
        onInput={handleInput}
        onPaste={handlePaste}
        onCopy={handleCopy}
        onCut={handleCut}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onMouseDown={handleMouseDown}
        onMouseUp={handleKeyUp}
        onCompositionStart={handleCompositionStart}
        onCompositionEnd={handleCompositionEnd}
        onBlur={handleBlur}
        className={cn(
          'text-foreground min-h-[1.5rem] w-full bg-transparent text-base leading-relaxed break-words whitespace-pre-wrap outline-none',
          // Placeholder via data-attr + CSS so it never enters the value model.
          // Gated on not-focus so it clears the moment the editor is focused.
          'data-[empty=true]:not-focus:before:pointer-events-none data-[empty=true]:not-focus:before:text-(--foreground-muted) data-[empty=true]:not-focus:before:italic data-[empty=true]:not-focus:before:content-[attr(data-placeholder)]',
          className,
        )}
      />
    );
  },
);

/* ── caret / token helpers (pure DOM) ─────────────────────────────────────── */

function getSelection(el: HTMLElement | null): Selection | null {
  if (!el) return null;
  const sel = el.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  if (!el.contains(sel.focusNode)) return null;
  return sel;
}

/** Reflect whether the editor has any visible content, for the CSS placeholder.
 *  An editor that only contains a stray <br> (Chrome leaves one after clearing)
 *  still counts as empty. */
function updateEmptyState(el: HTMLElement | null) {
  if (!el) return;
  const hasToken = el.querySelector(TOKEN_SELECTOR) != null;
  const text = (el.textContent ?? '').replace(/ /g, ' ').trim();
  // The dictation indicator counts as content so it replaces the placeholder
  // rather than sitting after it on a fresh prompt.
  const hasMarker = el.querySelector(DICTATION_SELECTOR) != null;
  el.setAttribute('data-empty', String(!hasToken && !hasMarker && text.length === 0));
}

/** Viewport caret rect. Falls back to the editor's own rect when the selection
 *  is collapsed at a boundary with no native client rect. */
function caretRect(el: HTMLElement | null): DOMRect | null {
  if (!el) return null;
  const sel = el.ownerDocument.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0).cloneRange();
  const rects = range.getClientRects();
  if (rects.length > 0) return rects[0]!;
  // Collapsed caret with no rect: insert a zero-width probe to measure, then
  // remove it. Avoids a (0,0) rect that would mis-anchor the menu.
  const rect = range.getBoundingClientRect();
  if (rect.width !== 0 || rect.height !== 0) return rect;
  return el.getBoundingClientRect();
}

/** If the caret sits immediately after a token (collapsed, at offset 0 of a
 *  node whose previous sibling is a token, or right after the token element),
 *  remove the whole token and return true. */
function deleteTokenBeforeCaret(el: HTMLElement | null): boolean {
  const sel = getSelection(el);
  if (!sel || !sel.isCollapsed) return false;
  const node = sel.focusNode!;
  const offset = sel.focusOffset;
  const token = tokenBefore(node, offset, el!);
  if (!token) return false;
  removeTokenWithSpacer(token, sel, 'before');
  return true;
}

/** Forward-delete: caret immediately before a token. */
function deleteTokenAfterCaret(el: HTMLElement | null): boolean {
  const sel = getSelection(el);
  if (!sel || !sel.isCollapsed) return false;
  const node = sel.focusNode!;
  const offset = sel.focusOffset;
  const token = tokenAfter(node, offset, el!);
  if (!token) return false;
  removeTokenWithSpacer(token, sel, 'after');
  return true;
}

function isToken(n: Node | null): n is HTMLElement {
  return !!n && n.nodeType === Node.ELEMENT_NODE && (n as Element).matches(TOKEN_SELECTOR);
}

/** Resolve the token element (if any) sitting just before the caret position. */
function tokenBefore(node: Node, offset: number, root: HTMLElement): HTMLElement | null {
  // Caret inside a text node, but only when at its very start (offset 0) — then
  // the token must be the text node's previous sibling. A non-zero offset means
  // there are characters to delete first.
  if (node.nodeType === Node.TEXT_NODE) {
    // Only when the caret is at the very start of the text node — otherwise
    // there are characters to delete first. The token is then the prev sibling.
    if (offset === 0 && isToken(node.previousSibling)) return node.previousSibling as HTMLElement;
    return null;
  }
  // Caret between child nodes of an element: the child at offset-1.
  if (node === root || node.nodeType === Node.ELEMENT_NODE) {
    const prev = node.childNodes[offset - 1] ?? null;
    if (isToken(prev)) return prev as HTMLElement;
  }
  return null;
}

function tokenAfter(node: Node, offset: number, root: HTMLElement): HTMLElement | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (offset === text.length && isToken(node.nextSibling)) {
      return node.nextSibling as HTMLElement;
    }
    return null;
  }
  if (node === root || node.nodeType === Node.ELEMENT_NODE) {
    const next = node.childNodes[offset] ?? null;
    if (isToken(next)) return next as HTMLElement;
  }
  return null;
}

/** Remove a token plus the spacer we inserted alongside it, then place the caret
 *  where the token was so typing continues naturally. */
function removeTokenWithSpacer(token: HTMLElement, sel: Selection, direction: 'before' | 'after') {
  const doc = token.ownerDocument;
  const parent = token.parentNode;
  if (!parent) return;
  const anchorSibling = direction === 'before' ? token.previousSibling : token.nextSibling;
  // Drop the NBSP spacer adjacent to the token in the deletion direction so the
  // chip doesn't leave a stray space behind.
  const spacerSide = direction === 'before' ? token.nextSibling : token.previousSibling;
  const range = doc.createRange();
  if (anchorSibling) {
    if (direction === 'before') range.setStartAfter(anchorSibling);
    else range.setStartBefore(anchorSibling);
  } else {
    range.setStartBefore(token);
  }
  range.collapse(true);
  if (
    spacerSide &&
    spacerSide.nodeType === Node.TEXT_NODE &&
    /^[ \s]$/.test(spacerSide.textContent ?? '')
  ) {
    spacerSide.parentNode?.removeChild(spacerSide);
  }
  parent.removeChild(token);
  sel.removeAllRanges();
  sel.addRange(range);
}
