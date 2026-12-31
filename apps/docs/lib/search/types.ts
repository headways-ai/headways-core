/** One searchable unit: a page intro or a heading section within a page. */
export type SearchRecord = {
  id: number;
  /** Destination URL, including #fragment for heading records. */
  url: string;
  /** Page title (always present, used for grouping context). */
  page: string;
  /** Heading text when the record is a sub-section of a page. */
  heading?: string;
  /** Trimmed body text under the page intro or heading. */
  content: string;
  /** Display group, e.g. "Guides" or "Design System". */
  section: string;
};
