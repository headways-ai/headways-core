import { describe, it, expect } from 'vitest';
import { markdownToNotionBlocks, parseInline } from './notion-markdown.js';

describe('markdownToNotionBlocks — block types', () => {
  it('converts the common block types', () => {
    const blocks = markdownToNotionBlocks(
      [
        '# Investors',
        '## Seed round',
        '### Tier 1',
        '',
        'Met at the NYC dinner.',
        '',
        '- warm intro via MK',
        '* second bullet',
        '1. rank first',
        '2) rank second',
        '- [ ] send deck',
        '- [x] intro email',
        '> strong signal',
        '---',
        '```ts',
        'const x = 1;',
        '```',
      ].join('\n'),
    );
    expect(blocks.map((b) => b.type)).toEqual([
      'heading_1',
      'heading_2',
      'heading_3',
      'paragraph',
      'bulleted_list_item',
      'bulleted_list_item',
      'numbered_list_item',
      'numbered_list_item',
      'to_do',
      'to_do',
      'quote',
      'divider',
      'code',
    ]);
    expect(blocks[0]).toMatchObject({
      heading_1: { rich_text: [{ text: { content: 'Investors' } }] },
    });
    expect(blocks[8]).toMatchObject({ to_do: { checked: false } });
    expect(blocks[9]).toMatchObject({ to_do: { checked: true } });
    expect(blocks[12]).toMatchObject({
      code: { language: 'ts', rich_text: [{ text: { content: 'const x = 1;' } }] },
    });
  });

  it('joins consecutive lines into one paragraph and splits on blank lines', () => {
    const blocks = markdownToNotionBlocks('line one\nline two\n\nline three');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      paragraph: { rich_text: [{ text: { content: 'line one\nline two' } }] },
    });
  });

  it('deep headings clamp to heading_3', () => {
    expect(markdownToNotionBlocks('##### deep')[0]!.type).toBe('heading_3');
  });

  it('defaults code fences without a language to plain text', () => {
    expect(markdownToNotionBlocks('```\nplain\n```')[0]).toMatchObject({
      code: { language: 'plain text' },
    });
  });

  it('closes an unterminated code fence at end of input', () => {
    const blocks = markdownToNotionBlocks('```py\nx = 1');
    expect(blocks[0]).toMatchObject({ code: { rich_text: [{ text: { content: 'x = 1' } }] } });
  });

  it('keeps a fence-opening line inside a code block (only a bare ``` closes)', () => {
    const blocks = markdownToNotionBlocks('```md\ndocs about fences:\n```bash\necho hi\n```');
    expect(blocks.map((b) => b.type)).toEqual(['code']);
    expect(blocks[0]).toMatchObject({
      code: { rich_text: [{ text: { content: 'docs about fences:\n```bash\necho hi' } }] },
    });
  });

  it('throws past the 100-block cap with a split hint', () => {
    const md = Array.from({ length: 500 }, (_, i) => `- item ${i}`).join('\n');
    expect(() => markdownToNotionBlocks(md)).toThrow(/more than 100 blocks.*append_content/);
  });

  it('rejects content past the per-call char limit', () => {
    expect(() => markdownToNotionBlocks('y'.repeat(100_001))).toThrow(/100000.*append_content/);
  });

  it('chunks paragraph text past the 2000-char rich text cap', () => {
    const blocks = markdownToNotionBlocks('y'.repeat(4100));
    expect(blocks[0]).toMatchObject({
      paragraph: {
        rich_text: [
          { text: { content: 'y'.repeat(2000) } },
          { text: { content: 'y'.repeat(2000) } },
          { text: { content: 'y'.repeat(100) } },
        ],
      },
    });
  });
});

describe('parseInline', () => {
  it('parses bold, italic, code, and links', () => {
    const rt = parseInline('a **b** *c* `d` [e](https://x.com) f');
    expect(rt.map((r) => r.text.content)).toEqual(['a ', 'b', ' ', 'c', ' ', 'd', ' ', 'e', ' f']);
    expect(rt[1]!.annotations).toEqual({ bold: true });
    expect(rt[3]!.annotations).toEqual({ italic: true });
    expect(rt[5]!.annotations).toEqual({ code: true });
    expect(rt[7]!.text.link).toEqual({ url: 'https://x.com' });
  });

  it('leaves plain text untouched', () => {
    const rt = parseInline('no markup here');
    expect(rt).toHaveLength(1);
    expect(rt[0]!.annotations).toBeUndefined();
  });

  it('keeps literal asterisks in prose (no space-adjacent emphasis)', () => {
    const rt = parseInline('2 * 3 = 6 and 4 * 5');
    expect(rt).toHaveLength(1);
    expect(rt[0]!.text.content).toBe('2 * 3 = 6 and 4 * 5');
    expect(rt[0]!.annotations).toBeUndefined();
    expect(parseInline('** not bold **')[0]!.text.content).toBe('** not bold **');
  });

  it('keeps parenthesized URL segments in links', () => {
    const rt = parseInline('[Foo](https://en.wikipedia.org/wiki/Foo_(bar))');
    expect(rt).toHaveLength(1);
    expect(rt[0]!.text.content).toBe('Foo');
    expect(rt[0]!.text.link).toEqual({ url: 'https://en.wikipedia.org/wiki/Foo_(bar)' });
  });

  it('stays fast on adversarial unclosed-token runs', () => {
    const start = performance.now();
    parseInline('['.repeat(30_000));
    parseInline('a*b* '.repeat(6_000));
    expect(performance.now() - start).toBeLessThan(500);
  });
});
