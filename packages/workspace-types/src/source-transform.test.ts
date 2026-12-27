import { describe, expect, it } from 'vitest';
import { prepareSourceSemanticPrompt } from './source-transform.js';
import { sourceSemanticFilterSchema, SOURCE_SEMANTIC_MAX_INPUT_BYTES } from './source-routing.js';
import { buildSemanticPrompt } from './source-filter-evaluation.js';

const input = {
  metadata: { kind: 'note', title: 'Client meeting' },
  payload: {
    summary: '',
    transcript: [
      {
        text: 'Hey Kevin, sorry I’m late.',
        start_time: '2026-10-26',
        speaker: { attribution: 'them' },
      },
      { text: 'Okay, hey, no worries.', start_time: '2026-10-26', speaker: { attribution: 'me' } },
    ],
  },
  payloadIsJson: true,
  contentText: null,
};
const semantic = { instructions: 'Client request?', threshold: 0.8 };

describe('source JavaScript transform', () => {
  it('joins the complete Granola transcript without timestamps or speaker objects', async () => {
    const result = await prepareSourceSemanticPrompt(
      { ...semantic, expression: 'payload.transcript.map(segment => segment.text).join("\\n")' },
      input,
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.prompt.input).toContain('Hey Kevin, sorry I’m late.\nOkay, hey, no worries.');
    expect(result.prompt.input).toContain('"kind":"note"');
    expect(result.prompt.input).not.toContain('start_time');
    expect(result.prompt.input).not.toContain('speaker');
  });

  it('supports arbitrary JSON shaping and all three source variables', async () => {
    const result = await prepareSourceSemanticPrompt(
      {
        ...semantic,
        expression: '({ title: metadata.title, summary: payload.summary, text: contentText })',
      },
      input,
    );
    expect(result.ok && result.prompt.input).toContain(
      '{"title":"Client meeting","summary":"","text":null}',
    );
    const plain = await prepareSourceSemanticPrompt(
      { ...semantic, expression: 'contentText ?? payload' },
      {
        ...input,
        payload: null,
        payloadIsJson: false,
        contentText: 'Plain document',
      },
    );
    expect(plain.ok && plain.prompt.input).toContain('Plain document');
  });

  it('applies the 512 KiB UTF-8 budget after transforming and including prompt framing', async () => {
    const blank = buildSemanticPrompt({
      instructions: 'x',
      metadata: input.metadata,
      content: 'x',
    });
    if (!blank.ok) throw new Error('missing test framing');
    const overhead = Buffer.byteLength(blank.prompt.input) - 1;
    const body = 'x'.repeat(SOURCE_SEMANTIC_MAX_INPUT_BYTES - overhead);
    const atLimit = { ...input, payload: { summary: body } };
    const result = await prepareSourceSemanticPrompt(
      { ...semantic, expression: 'payload.summary' },
      atLimit,
    );
    expect(result.ok && Buffer.byteLength(result.prompt.input)).toBe(
      SOURCE_SEMANTIC_MAX_INPUT_BYTES,
    );
    const truncated = await prepareSourceSemanticPrompt(
      { ...semantic, expression: 'payload.summary + "é"' },
      atLimit,
    );
    expect(truncated.ok && truncated.prompt.truncation?.originalInputBytes).toBe(
      SOURCE_SEMANTIC_MAX_INPUT_BYTES + 2,
    );
    expect(truncated.ok && Buffer.byteLength(truncated.prompt.input)).toBeLessThanOrEqual(
      SOURCE_SEMANTIC_MAX_INPUT_BYTES,
    );
    expect(truncated.ok && truncated.prompt.input).toContain('[Source content truncated');
    const reduced = await prepareSourceSemanticPrompt(
      { ...semantic, expression: 'payload.summary.slice(0, 64 * 1024)' },
      atLimit,
    );
    expect(reduced.ok).toBe(true);
  });

  it.each([
    'payload.missing.text',
    'payload.',
    '() => 1',
    'Promise.resolve("x")',
    '1n',
    'NaN',
    'Infinity',
    '(JSON.stringify = () => "not JSON", "value")',
    '(() => { const x = {}; x.x = x; return x; })()',
  ])('rejects invalid output or expressions: %s', async (expression) => {
    expect(await prepareSourceSemanticPrompt({ ...semantic, expression }, input)).toEqual({
      ok: false,
      reason: 'transform_error',
    });
  });

  it.each(['payload.summary', 'undefined', 'null'])(
    'reports an empty transform without falling back to the raw payload: %s',
    async (expression) => {
      expect(await prepareSourceSemanticPrompt({ ...semantic, expression }, input)).toEqual({
        ok: false,
        reason: 'empty_input',
      });
    },
  );

  it('interrupts infinite loops and memory exhaustion, then can evaluate the next source', async () => {
    for (const expression of ['(() => { while (true) {} })()', '"x".repeat(100 * 1024 * 1024)']) {
      expect(await prepareSourceSemanticPrompt({ ...semantic, expression }, input)).toEqual({
        ok: false,
        reason: 'transform_error',
      });
    }
    expect(
      (await prepareSourceSemanticPrompt({ ...semantic, expression: 'metadata.title' }, input)).ok,
    ).toBe(true);
  });

  it('has no host globals and does not share mutations between invocations', async () => {
    const result = await prepareSourceSemanticPrompt(
      {
        ...semantic,
        expression: '[typeof process, typeof require, typeof fetch, typeof window].join(",")',
      },
      input,
    );
    expect(result.ok && result.prompt.input).toContain('undefined,undefined,undefined,undefined');
    await prepareSourceSemanticPrompt(
      {
        ...semantic,
        expression: '(Object.prototype.leaked = "secret", payload.summary = "changed")',
      },
      input,
    );
    const isolated = await prepareSourceSemanticPrompt(
      { ...semantic, expression: 'typeof ({}).leaked + ":" + payload.summary' },
      input,
    );
    expect(isolated.ok && isolated.prompt.input).toContain('undefined:');
    expect(input.payload.summary).toBe('');
  });

  it('requires a bounded expression and rejects input selectors', () => {
    expect(sourceSemanticFilterSchema.safeParse(semantic).success).toBe(false);
    expect(
      sourceSemanticFilterSchema.safeParse({ ...semantic, expression: 'x'.repeat(4097) }).success,
    ).toBe(false);
    expect(
      sourceSemanticFilterSchema.safeParse({ ...semantic, expression: 'payload.summary' }).success,
    ).toBe(true);
    expect(
      sourceSemanticFilterSchema.safeParse({
        ...semantic,
        expression: 'payload',
        source: 'payload',
      }).success,
    ).toBe(false);
  });
});
