import { describe, expect, it } from 'vitest';
import { serialize } from './rich-composer';

/**
 * Regression cover for feedback text going missing when it was typed after an
 * image chip. `serialize` is the only thing standing between what the user sees
 * in the editor and what we persist, so it must never drop a character.
 */

/** Build the DOM shape `insertToken` produces: [text][chip][nbsp spacer]. */
function editorWithChip(before: string, after: string): HTMLElement {
  const root = document.createElement('div');
  if (before) root.appendChild(document.createTextNode(before));
  const chip = document.createElement('span');
  chip.setAttribute('data-token', 'true');
  chip.setAttribute('data-token-id', 'img-1');
  chip.setAttribute('data-token-type', 'image');
  chip.setAttribute('data-token-label', 'image1');
  chip.setAttribute('contenteditable', 'false');
  chip.innerHTML = '<span>image1</span>';
  root.appendChild(chip);
  root.appendChild(document.createTextNode(' '));
  if (after) root.appendChild(document.createTextNode(after));
  return root;
}

describe('serialize — text around an image chip', () => {
  it('keeps text typed after the chip (the normal sibling-text shape)', () => {
    const root = editorWithChip('the popup when you click the profile ', 'consolidate the two');
    const value = serialize(root);
    expect(value.text).toContain('consolidate the two');
    expect(value.nodes.filter((n) => n.type === 'token')).toHaveLength(1);
  });

  it('keeps text the browser parks INSIDE the chip instead of after it', () => {
    // Some browsers put a keystroke at a chip boundary inside the atomic span.
    // The chip is contenteditable=false, which discourages but does not prevent
    // this. Dropping it silently is how a sentence disappears between the
    // editor and the stored feedback.
    const root = editorWithChip('before ', '');
    const chip = root.querySelector('[data-token="true"]')!;
    chip.appendChild(document.createTextNode('consolidate the two'));
    const value = serialize(root);
    expect(value.text).toContain('consolidate the two');
  });

  it('keeps stray text on both sides of the chip label', () => {
    const root = editorWithChip('before ', '');
    const chip = root.querySelector('[data-token="true"]')!;
    chip.insertBefore(document.createTextNode('lead '), chip.firstChild);
    chip.appendChild(document.createTextNode(' trail'));
    const value = serialize(root);
    expect(value.text).toContain('lead ');
    expect(value.text).toContain(' trail');
  });

  it('does not double-count the chip label as message text', () => {
    const root = editorWithChip('before ', 'after');
    const value = serialize(root);
    // The label belongs to the token node, and appears exactly once in `text`.
    expect(value.text.match(/image1/g) ?? []).toHaveLength(1);
  });
});

describe('serialize — image-only value', () => {
  it('is non-empty so attachment-only submissions pass the send gate', () => {
    // The DOM shape insertToken produces for a paste into an empty editor:
    // [chip][spacer]. The popover's send button gates on value.text being
    // non-empty, so the label must count as content here.
    const root = editorWithChip('', '');
    const value = serialize(root);
    expect(value.text.trim().length).toBeGreaterThan(0);
  });
});
