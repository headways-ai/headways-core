/**
 * Pure markdown → Notion block converter for the write tools (create page
 * body, append content). Covers the common text block types the reader path
 * already extracts (see TEXT_BLOCK_TYPES in notion.ts): headings, paragraphs,
 * bulleted/numbered lists, to-dos, quotes, code fences, dividers — plus inline
 * bold / italic / code / links. Not a full Notion-flavored-markdown engine;
 * unsupported constructs degrade to plain paragraphs rather than erroring.
 */
import { toRichText } from './notion-properties.js';

// Notion caps one append/create call at 100 blocks; the input cap bounds the
// regex scan (worst-case backtracking is quadratic on pathological input).
const MAX_BLOCKS = 100;
const MAX_CONTENT_CHARS = 100_000;

type Annotations = { bold?: boolean; italic?: boolean; code?: boolean };
type RichText = {
  type: 'text';
  text: { content: string; link?: { url: string } };
  annotations?: Annotations;
};

function chunk(content: string, extra: { annotations?: Annotations; link?: { url: string } }): RichText[] {
  return toRichText(content).map((base) => {
    const rt: RichText = { type: 'text', text: { content: base.text.content } };
    if (extra.link) rt.text.link = extra.link;
    if (extra.annotations && Object.keys(extra.annotations).length > 0) {
      rt.annotations = extra.annotations;
    }
    return rt;
  });
}

// One global scan, no re-slicing. Alternatives in match-priority order: code
// span, bold, italic, link. Emphasis requires a non-space char just inside
// each delimiter so literal asterisks in prose ("2 * 3 = 6") stay literal.
// Link URLs allow one level of nested parens (wiki-style `/Foo_(bar)`).
// Token contents are length-bounded to keep failed-match backtracking cheap.
// Capture groups: 1 code, 2 bold, 3 italic, 4 link text, 5 link url.
const INLINE =
  /`([^`\n]{1,2000})`|\*\*(?!\s)([^*\n]{0,1998}[^*\s])\*\*|\*(?!\s)([^*\n]{0,1998}[^*\s])\*|\[([^\]\n]{1,2000})\]\(([^()\s]{0,2000}(?:\([^()\s]{0,2000}\)[^()\s]{0,2000})*)\)/g;

/** Parse inline markdown (bold / italic / code / links) into rich text. */
export function parseInline(text: string): RichText[] {
  const out: RichText[] = [];
  let last = 0;
  INLINE.lastIndex = 0;
  for (let m = INLINE.exec(text); m; m = INLINE.exec(text)) {
    if (m.index > last) out.push(...chunk(text.slice(last, m.index), {}));
    if (m[1] !== undefined) out.push(...chunk(m[1], { annotations: { code: true } }));
    else if (m[2] !== undefined) out.push(...chunk(m[2], { annotations: { bold: true } }));
    else if (m[3] !== undefined) out.push(...chunk(m[3], { annotations: { italic: true } }));
    else out.push(...chunk(m[4]!, { link: { url: m[5]! } }));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(...chunk(text.slice(last), {}));
  return out;
}

type Block = { object: 'block'; type: string } & Record<string, unknown>;

function textBlock(type: string, richText: RichText[], extra?: Record<string, unknown>): Block {
  return { object: 'block', type, [type]: { rich_text: richText, ...extra } };
}

/**
 * Convert markdown to Notion blocks. Throws when the result exceeds Notion's
 * 100-block per-call cap so the agent splits the content (the check runs
 * inside the loop, so an over-cap body bails without parsing the rest).
 */
export function markdownToNotionBlocks(markdown: string): Block[] {
  if (markdown.length > MAX_CONTENT_CHARS) {
    throw new Error(
      `content is ${markdown.length} chars; the limit per call is ${MAX_CONTENT_CHARS} — send the first part, then add the rest with append_content`,
    );
  }
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let paragraph: string[] = [];
  let code: { lang: string; lines: string[] } | null = null;

  const overCap = () =>
    new Error(
      `content converts to more than ${MAX_BLOCKS} blocks (Notion's per-call cap) — send the first ~${MAX_BLOCKS} blocks of content, then add the rest with append_content`,
    );
  const push = (block: Block) => {
    if (blocks.length >= MAX_BLOCKS) throw overCap();
    blocks.push(block);
  };
  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    push(textBlock('paragraph', parseInline(paragraph.join('\n'))));
    paragraph = [];
  };
  const flushCode = () => {
    if (!code) return;
    push(textBlock('code', chunk(code.lines.join('\n'), {}), { language: code.lang }));
    code = null;
  };

  for (const raw of lines) {
    if (code) {
      // Only a bare fence closes (CommonMark: a closing fence has no info
      // string), so fenced content that itself documents fences stays inside.
      if (/^`{3,}\s*$/.test(raw.trim())) flushCode();
      else code.lines.push(raw);
      continue;
    }
    const trimmed = raw.trim();
    const fence = /^```(\S*)\s*$/.exec(trimmed);
    if (fence) {
      flushParagraph();
      // Notion rejects unknown language tags; "plain text" is its catch-all.
      code = { lang: fence[1] || 'plain text', lines: [] };
      continue;
    }
    if (trimmed === '') {
      flushParagraph();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      const level = Math.min(heading[1]!.length, 3);
      push(textBlock(`heading_${level}`, parseInline(heading[2]!)));
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      flushParagraph();
      push({ object: 'block', type: 'divider', divider: {} });
      continue;
    }
    const todo = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed);
    if (todo) {
      flushParagraph();
      push(textBlock('to_do', parseInline(todo[2]!), { checked: todo[1] !== ' ' }));
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    if (bullet) {
      flushParagraph();
      push(textBlock('bulleted_list_item', parseInline(bullet[1]!)));
      continue;
    }
    const numbered = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (numbered) {
      flushParagraph();
      push(textBlock('numbered_list_item', parseInline(numbered[1]!)));
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(trimmed);
    if (quote) {
      flushParagraph();
      push(textBlock('quote', parseInline(quote[1]!)));
      continue;
    }
    paragraph.push(trimmed);
  }
  flushCode();
  flushParagraph();
  return blocks;
}
