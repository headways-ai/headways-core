import { describe, expect, it } from 'vitest';
import { buildSemanticPrompt, sourceFilterNeedsSourceContent } from './source-filter-evaluation.js';
import { evaluateSourceStructuredFilter } from './source-transform.js';
import type { SourceFilterGroup, SourceFilterLeaf } from './source-routing.js';

const input = {
  metadata: { kind: 'note', connectorKey: 'granola' },
  payload: { n: 5, s: 'alpha', nil: null, transcript: [{ text: 'Hello' }, { text: 'World' }] },
  contentText: null,
  payloadIsJson: true,
};
const leaf = (
  expression: string,
  op: SourceFilterLeaf['op'],
  value?: SourceFilterLeaf['value'],
): SourceFilterLeaf => ({
  field: { expression },
  op,
  ...(value === undefined ? {} : { value }),
});
const evaluate = (group: SourceFilterGroup) => evaluateSourceStructuredFilter(group, input);

describe('structured expression evaluation', () => {
  it.each([
    leaf('payload.n', 'eq', 5),
    leaf('payload.n', 'neq', 6),
    leaf('payload.n', 'gt', 4),
    leaf('payload.n', 'gte', 5),
    leaf('payload.n', 'lt', 6),
    leaf('payload.n', 'lte', 5),
    leaf('payload.s', 'in', ['alpha', 'beta']),
    leaf('payload.nil', 'exists'),
    leaf('payload.missing', 'not_exists'),
    leaf('payload.nil', 'eq', null),
    leaf('payload.transcript.map(s => s.text).join(" ")', 'eq', 'Hello World'),
    leaf('payload.transcript.length > 1', 'eq', true),
  ])('evaluates $field.expression $op', async (condition) => {
    expect((await evaluate({ all: [condition] })).outcome).toBe('match');
  });

  it('does not coerce numbers, strings, or null in comparisons', async () => {
    for (const condition of [
      leaf('payload.n', 'eq', '5'),
      leaf('payload.nil', 'neq', 0),
      leaf('payload.s', 'gt', 1),
    ]) {
      expect((await evaluate({ all: [condition] })).outcome).toBe('non_match');
    }
  });

  it('combines expression conditions in nested all/any groups', async () => {
    expect(
      (
        await evaluate({
          all: [
            leaf('metadata.kind', 'eq', 'note'),
            { any: [leaf('payload.n', 'gt', 10), leaf('payload.s', 'eq', 'alpha')] },
          ],
        })
      ).outcome,
    ).toBe('match');
  });

  it('reports expression errors as unsupported even when another branch matches', async () => {
    expect(
      (
        await evaluate({
          any: [leaf('payload.n', 'eq', 5), leaf('payload.missing.text', 'eq', 'x')],
        })
      ).outcome,
    ).toBe('unsupported');
  });

  it('supports text expressions without a JSON payload', async () => {
    expect(
      (
        await evaluateSourceStructuredFilter(
          { all: [leaf('contentText.includes("brief")', 'eq', true)] },
          {
            ...input,
            payload: null,
            payloadIsJson: false,
            contentText: 'Client brief',
          },
        )
      ).outcome,
    ).toBe('match');
  });

  it('reports the expression and its actual typed result in evaluation details', async () => {
    expect(await evaluate({ all: [leaf('payload.transcript.length', 'eq', 2)] })).toMatchObject({
      leaves: [
        { path: 'payload.transcript.length', op: 'eq', actual: 2, expected: 2, matched: true },
      ],
    });
  });

  it('echoes only small scalar actuals, never whole documents', async () => {
    const structured = await evaluate({ all: [leaf('payload.transcript', 'exists')] });
    expect(structured.leaves[0]).not.toHaveProperty('actual');

    const longText = await evaluateSourceStructuredFilter(
      { all: [leaf('contentText', 'eq', 'x')] },
      { ...input, payload: null, payloadIsJson: false, contentText: 'x'.repeat(400) },
    );
    expect(longText.leaves[0]?.actual).toBe(`${'x'.repeat(256)}…`);
  });

  it('needs a blob for arbitrary expressions but not direct metadata expressions', () => {
    expect(sourceFilterNeedsSourceContent({ all: [leaf('metadata.kind', 'eq', 'note')] })).toBe(
      false,
    );
    expect(sourceFilterNeedsSourceContent({ all: [leaf('contentText.length', 'gt', 1)] })).toBe(
      true,
    );
    expect(sourceFilterNeedsSourceContent({ all: [leaf('payload.n', 'eq', 5)] })).toBe(true);
  });
});

describe('prepared relevance input', () => {
  it('preserves content, metadata, and instructions below the limit', () => {
    const result = buildSemanticPrompt({
      instructions: 'Client request?',
      metadata: input.metadata,
      content: 'Please prepare a proposal.',
    });
    expect(result).toMatchObject({ ok: true, prompt: { instructions: 'Client request?' } });
    expect(result.ok && result.prompt.input).toContain('Please prepare a proposal.');
    expect(result.ok && result.prompt.input).toContain('granola');
  });

  it.each(['x', 'é', '€', '🙂'])(
    'truncates oversized %s content at a complete UTF-8 character',
    (character) => {
      const content = character.repeat(513 * 1024);
      const result = buildSemanticPrompt({ instructions: 'x', metadata: input.metadata, content });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(Buffer.byteLength(result.prompt.input)).toBeLessThanOrEqual(512 * 1024);
      expect(result.prompt.input.endsWith('</source_item>')).toBe(true);
      expect(result.prompt.truncation?.originalInputBytes).toBeGreaterThan(512 * 1024);
      const prefix = result.prompt.input
        .split('Source content:\n')[1]!
        .split('\n[Source content truncated')[0]!;
      expect(prefix.length).toBeGreaterThan(0);
      expect(content.startsWith(prefix)).toBe(true);
      expect(prefix.replaceAll(character, '')).toBe('');
      expect(result.prompt.input).not.toContain('\uFFFD');
    },
  );

  it('rejects empty output and metadata that leaves no space for content', () => {
    expect(buildSemanticPrompt({ instructions: 'x', metadata: {}, content: '' })).toEqual({
      ok: false,
      reason: 'empty_input',
    });
    expect(
      buildSemanticPrompt({
        instructions: 'x',
        metadata: { title: 'x'.repeat(512 * 1024) },
        content: 'x',
      }),
    ).toEqual({ ok: false, reason: 'input_too_large' });
  });
});
