import type { ReactNode } from 'react';

/** A single row in a props table. */
export interface PropRow {
  prop: string;
  type: string;
  default?: string;
  description?: string;
}

/** Props table for one exported component (composite components ship several). */
export interface PropsGroup {
  /** Exported component name, e.g. "DialogContent". */
  component: string;
  props: PropRow[];
}

/** Pixel size specs rendered as a table, following the reference platform template. */
export interface SizeSpec {
  columns: string[];
  rows: string[][];
  note?: string;
}

/** One live example: preview region + code block with copy. */
export interface ComponentExample {
  /** Anchor id, e.g. "variants". */
  id: string;
  title: string;
  /** Optional one-line guidance shown under the heading. */
  whenToUse?: string;
  /** Code sample shown in the Code tab (display text only, not executed). */
  code: string;
  render: ReactNode;
  /** Extra classes for the preview region (e.g. block layout for full-width demos). */
  previewClassName?: string;
}

/** Data backing one component documentation page. */
export interface ComponentDoc {
  slug: string;
  name: string;
  /** Lead paragraph under the page title. */
  lead: string;
  /** Import statement shown in the Import section. */
  importStatement: string;
  examples: ComponentExample[];
  sizes?: SizeSpec;
  props: PropsGroup[];
  /** Accessibility bullet points. */
  accessibility?: string[];
}
