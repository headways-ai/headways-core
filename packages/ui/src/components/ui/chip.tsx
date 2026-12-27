import * as React from 'react';

import { cn } from '../../utils';
import { Badge, badgeVariants } from './badge';
import { headwaysAvatarHtml } from './headways-avatar';

/**
 * Chip — a compact, atomic pill: a leading glyph/avatar/logo + a short label.
 *
 * The chip is a neutral high-contrast surface (white in light mode, black in
 * dark) and the KIND is conveyed by a color-accented leading glyph
 * (skill=green, connector=blue, mention=purple), not by the fill. It renders the
 * shared Badge and is `contentEditable={false}` so it can live inside a rich
 * editor as an indivisible token; the host (RichComposer) owns deletion and
 * builds a matching chip in the DOM via the `chip*Html` helpers below.
 *
 * Use it anywhere you need a labelled token: composer tokens, filter pills,
 * selected-entity chips, etc.
 */

export type ChipVariant =
  | 'skill'
  | 'connector'
  | 'mention'
  | 'file'
  | 'knowledge_base'
  | 'folder'
  | 'image'
  | 'generic';

/** The chart accent CSS var for a chip kind — used by the glyph color here and
 *  by any matching menu/row icon tint. */
export const CHIP_ACCENT_VAR: Record<ChipVariant, string> = {
  skill: '--chart-1',
  connector: '--chart-2',
  mention: '--chart-4',
  file: '--chart-3',
  knowledge_base: '--chart-6',
  folder: '--chart-5',
  image: '--foreground-light',
  generic: '--foreground-light',
};

export const CHIP_VARIANTS = Object.keys(CHIP_ACCENT_VAR) as ChipVariant[];

function asVariant(value: string): ChipVariant {
  return (CHIP_VARIANTS as string[]).includes(value) ? (value as ChipVariant) : 'generic';
}

// Neutral chip: white in light mode (Badge "white" recipe), black in dark mode.
// data-selected draws a ring when the chip falls inside an editor selection
// (copy/cut affordance).
const NEUTRAL_CHIP = cn(
  badgeVariants({ variant: 'white' }),
  // Symmetric padding (overrides the badge size's px-1/py-px) so media — an
  // avatar or logo taller than the label — sits centered with equal space on
  // every side, instead of crammed against the top/bottom.
  'p-1',
  // Center every chip on the text line so avatar chips and glyph chips don't
  // drift vertically relative to each other (they have different inner heights).
  // `leading-none` keeps the chip's height content-driven (media + padding) in
  // any container — without it a relaxed-leading surface (message bubble, the
  // composer editable) stretches the chip and `align-middle` makes it ride high.
  'relative align-middle leading-none',
  // Long labels (artifact filenames, UUID slugs) can't be allowed to size the
  // chip: cap the label and ellipsize it. Full name stays on the title attr.
  'max-w-(--chip-max-w)',
  'dark:border-(--badge-black-border) dark:bg-(--badge-black-bg) dark:text-(--foreground-contrast)',
  'data-[selected=true]:ring-2 data-[selected=true]:ring-ring',
  // The data-selected ring already conveys selection; suppress the native blue
  // ::selection fill on the chip + its label so the two don't stack.
  'selection:bg-transparent [&_*]:selection:bg-transparent',
);

// Head+tail truncation keeps the file extension visible (…t_markdown.md); the
// CSS truncate class is the backstop when the container is narrower than the cap.
export function truncateMiddle(label: string, max: number): string {
  if (label.length <= max) return label;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return label.slice(0, head) + '…' + label.slice(label.length - tail);
}

/** Resolve the chip classes. Shared with RichComposer, which builds chips
 *  imperatively in the DOM and needs the same styling. Kind is conveyed by the
 *  glyph color, so this is kind-independent. */
export function chipClassName(): string {
  return NEUTRAL_CHIP;
}

// The trigger character that summons each chip kind inline, reused as the chip's
// leading glyph so a chip reads like the `/`, `#`, `@` you typed to make it.
export const CHIP_TRIGGER_CHAR: Record<ChipVariant, string> = {
  skill: '/',
  connector: '#',
  mention: '@',
  file: '#',
  knowledge_base: '#',
  folder: '#',
  image: '+',
  generic: '+',
};

/** Markup for a chip's leading glyph — the trigger char, mono and colored to its
 *  kind accent — so RichComposer can inject it into a DOM-built chip. Image
 *  chips have no trigger char; they get a picture glyph instead. */
export function chipGlyphHtml(value: string): string {
  const v = asVariant(value);
  if (v === 'image') {
    return `<span aria-hidden="true" style="display:inline-flex;align-items:center;color:var(${CHIP_ACCENT_VAR[v]})"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.5" cy="6.5" r="1"/><path d="m2.5 11.5 3.5-3.5 3 3 2-2 2.5 2.5"/></svg></span>`;
  }
  return `<span aria-hidden="true" style="color:var(${CHIP_ACCENT_VAR[v]});font-family:var(--font-mono,ui-monospace,monospace);font-weight:600;line-height:1">${CHIP_TRIGGER_CHAR[v]}</span>`;
}

function escapeChipHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initialsFromLabel(label: string): string {
  const parts = label.trim().replace(/^@/, '').split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

/** True for the HEADWAYS agent's own mention chip, which renders text-only —
 *  callers match on the display label because tokens surface only the label. */
export function isAgentMentionLabel(label: string): boolean {
  return label.replace(/^@/, '').toUpperCase() === 'HEADWAYS';
}

/** Allow a same-origin relative asset path (e.g. a `logoSrc()` brand mark,
 *  `/avatars/u.jpg`) or an explicit http(s)/data-image URL — and nothing else.
 *  This markup is also rebuilt from pasted, attacker-controllable clipboard
 *  payloads, so reject any other scheme (`javascript:`, protocol-relative
 *  `//evil`, etc.). Returns the src when safe, else null. */
function safeChipImage(image?: string | null): string | null {
  return image && /^(\/[^/]|https?:|data:image\/)/i.test(image) ? image : null;
}

/** Markup for a connector chip's logo: the connector's brand mark in a small
 *  rounded square, sitting beside the `#` glyph (so the chip reads like the row
 *  it was picked from). Returns '' when there's no usable image, so the caller
 *  falls back to the glyph alone. */
export function chipLogoHtml(image?: string | null): string {
  const safeImage = safeChipImage(image);
  if (!safeImage) return '';
  const box =
    'display:inline-flex;align-items:center;justify-content:center;width:1rem;height:1rem;border-radius:0.25rem;overflow:hidden;flex:none';
  // `data-chip-logo` lets the host editor wire an error-fallback that drops the
  // wrapper when the asset 404s (connectors without a bundled logo).
  return `<span data-chip-logo aria-hidden="true" style="${box}"><img data-chip-logo-img src="${escapeChipHtml(safeImage)}" alt="" style="width:100%;height:100%;object-fit:contain"/></span>`;
}

/** Markup for a mention chip's avatar: a teammate photo when we have one,
 *  brand-tinted initials otherwise — matching the Avatar component so a
 *  `@`-mention chip reads like the row it was picked from. The HEADWAYS agent
 *  gets the branded logomark, not initials. */
export function chipAvatarHtml(label: string, image?: string | null): string {
  const box =
    'display:inline-flex;align-items:center;justify-content:center;width:1rem;height:1rem;border-radius:9999px;overflow:hidden;flex:none;font-size:var(--text-2xs);font-weight:600;line-height:1';
  const safeImage = safeChipImage(image);
  if (safeImage) {
    return `<span aria-hidden="true" style="${box}"><img src="${escapeChipHtml(safeImage)}" alt="" style="width:100%;height:100%;object-fit:cover"/></span>`;
  }
  if (isAgentMentionLabel(label)) {
    return headwaysAvatarHtml();
  }
  return `<span aria-hidden="true" class="bg-brand text-brand-200" style="${box}">${escapeChipHtml(initialsFromLabel(label))}</span>`;
}

export type ChipProps = Omit<React.ComponentProps<typeof Badge>, 'variant'> & {
  variant?: ChipVariant;
  /** Leading node (glyph, avatar, logo); rendered in the kind accent color. */
  icon?: React.ReactNode;
  /** Visible label; also the copy/serialized representation upstream. */
  label: React.ReactNode;
};

function Chip({ className, variant = 'generic', icon, label, ...props }: ChipProps) {
  const text = typeof label === 'string' ? label : null;
  return (
    <Badge
      data-slot="chip"
      data-variant={variant}
      // Atomic to the caret; an editor's selection/copy logic reads the visible
      // label, so the chip survives copy/paste as its text.
      contentEditable={false}
      variant="white"
      title={text ?? undefined}
      className={cn(NEUTRAL_CHIP, className)}
      {...props}
    >
      {icon ? (
        // inline-flex + items-center so media taller than the text (an avatar or
        // logo) is centered in the chip rather than sitting on the text baseline.
        <span
          className="inline-flex items-center [&>svg]:size-3"
          style={{ color: `var(${CHIP_ACCENT_VAR[asVariant(variant)]})` }}
        >
          {icon}
        </span>
      ) : null}
      {text ? (
        <span className="min-w-0 truncate">{truncateMiddle(text, 28)}</span>
      ) : (
        <span>{label}</span>
      )}
    </Badge>
  );
}

export { Chip };
