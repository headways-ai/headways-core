import { describe, expect, it } from 'vitest';
import {
  eventTriggerActionSchema,
  eventTriggerSourceSchema,
  normalizeSourceFilter,
  sourceCompletionCriteriaSchema,
  sourceDispatchEventSchema,
  sourceFilterSchema,
  sourceWatchersSchema,
  sourceRunInputSchema,
  SOURCE_DEFAULT_THRESHOLD,
  SOURCE_INPUT_MAX_BYTES,
  sourceRunInputBytes,
} from './index.js';

const leaf = (expression: string, op: string, value?: unknown) => ({
  field: { expression: `payload.${expression}` },
  op,
  ...(value === undefined ? {} : { value }),
});

describe('source filter contract', () => {
  it('accepts all/any groups, expressions and every operator', () => {
    const parsed = sourceFilterSchema.parse({
      pipelineIds: ['p1'],
      structured: {
        all: [
          leaf('status', 'eq', 'ready'),
          { any: [leaf('n', 'gt', 3), leaf('n', 'lte', 9)] },
          leaf('tags', 'in', ['a', 'b']),
          leaf('maybe', 'exists'),
          leaf('gone', 'not_exists'),
          leaf('name', 'neq', 'x'),
          leaf('n', 'gte', 1),
          leaf('n', 'lt', 10),
        ],
      },
    });
    expect(parsed.structured).toBeTruthy();
    expect(parsed.semantic).toBeUndefined();
  });

  it('accepts a catch-all filter and rejects a malformed empty group', () => {
    expect(sourceFilterSchema.safeParse({ pipelineIds: ['p1', 'p2'] }).success).toBe(true);
    expect(
      sourceFilterSchema.safeParse({ pipelineIds: ['p1'], structured: { all: [] } }).success,
    ).toBe(false);
  });

  it('rejects more than 100 pipelines, more than 32 leaves and more than 3 levels', () => {
    expect(
      sourceFilterSchema.safeParse({
        pipelineIds: Array.from({ length: 101 }, (_, i) => `p${i}`),
        structured: { all: [leaf('a', 'exists')] },
      }).success,
    ).toBe(false);

    const wide = { all: Array.from({ length: 33 }, (_, i) => leaf(`f${i}`, 'exists')) };
    expect(sourceFilterSchema.safeParse({ pipelineIds: ['p1'], structured: wide }).success).toBe(
      false,
    );

    const deep = { all: [{ any: [{ all: [{ any: [leaf('a', 'exists')] }] }] }] };
    expect(sourceFilterSchema.safeParse({ pipelineIds: ['p1'], structured: deep }).success).toBe(
      false,
    );
  });

  it('requires bounded expressions and rejects the old path-based format', () => {
    expect(
      sourceFilterSchema.safeParse({
        pipelineIds: ['p1'],
        structured: { all: [{ field: { expression: '' }, op: 'exists' }] },
      }).success,
    ).toBe(false);
    expect(
      sourceFilterSchema.safeParse({
        pipelineIds: ['p1'],
        structured: { all: [leaf('a'.repeat(4097), 'exists')] },
      }).success,
    ).toBe(false);
    expect(
      sourceFilterSchema.safeParse({
        pipelineIds: ['p1'],
        structured: { all: [{ field: { scope: 'payload', pointer: 'kind' }, op: 'exists' }] },
      }).success,
    ).toBe(false);
  });

  it('enforces operand shapes per operator', () => {
    const bad = [
      leaf('a', 'eq'),
      leaf('a', 'in', 'not-an-array'),
      leaf('a', 'eq', ['array']),
      leaf('a', 'exists', true),
      leaf('a', 'gt', null),
    ];
    for (const value of bad) {
      expect(
        sourceFilterSchema.safeParse({ pipelineIds: ['p1'], structured: { all: [value] } }).success,
      ).toBe(false);
    }
  });

  it('defaults the semantic threshold and requires an expression', () => {
    const parsed = sourceFilterSchema.parse({
      pipelineIds: ['p1'],
      semantic: { instructions: 'Is this relevant?', expression: 'contentText ?? payload' },
    });
    expect(parsed.semantic?.threshold).toBe(SOURCE_DEFAULT_THRESHOLD);
    expect(parsed.semantic?.expression).toBe('contentText ?? payload');
    expect(
      sourceFilterSchema.safeParse({
        pipelineIds: ['p1'],
        semantic: { instructions: 'x', threshold: 1.2 },
      }).success,
    ).toBe(false);
    expect(
      sourceFilterSchema.safeParse({
        pipelineIds: ['p1'],
        semantic: { instructions: 'x', source: 'title' },
      }).success,
    ).toBe(false);
  });

  it('treats legacy absent fields as ordinary (null) configuration', () => {
    const legacy = sourceFilterSchema.nullish().parse(undefined);
    expect(legacy ?? null).toBeNull();
  });

  it('requires non-empty bounded completion criteria', () => {
    expect(sourceCompletionCriteriaSchema.safeParse('  ').success).toBe(false);
    expect(sourceCompletionCriteriaSchema.safeParse('x'.repeat(4097)).success).toBe(false);
    expect(sourceCompletionCriteriaSchema.parse(' Done when saved. ')).toBe('Done when saved.');
  });
});

describe('source trigger and run contracts', () => {
  it('accepts a synced_source source and routine-backed start_run without ids', () => {
    expect(eventTriggerSourceSchema.parse({ kind: 'synced_source', pipelineIds: ['p1'] })).toEqual({
      kind: 'synced_source',
      pipelineIds: ['p1'],
    });
    expect(eventTriggerActionSchema.parse({ kind: 'start_run' })).toEqual({ kind: 'start_run' });
  });

  it('validates a run-scoped completion event and dispatch event', () => {
    expect(
      sourceDispatchEventSchema.parse({
        v: 1,
        phase: 'ready',
        requestNumber: 2,
        kind: 'start',
        orgId: 'o',
        routineId: 'r',
        sourceDocumentId: 's',
        expectedRevision: '3',
        routineVersionId: 'rv',
        filterDigest: 'sha256:x',
        decisionId: 'm1',
        eligibleAfter: null,
        readyAt: new Date().toISOString(),
        waitReason: null,
        runId: null,
      }).phase,
    ).toBe('ready');
  });

  it('bounds the exact run input at 512 KiB without truncation', () => {
    const base = {
      v: 1 as const,
      sourceDocumentId: 's',
      revision: '1',
      routineVersionId: 'rv',
      filterDigest: 'd',
      metadata: {
        connectorKey: 'granola',
        externalId: 'e',
        kind: 'note',
        title: null,
        mimeType: 'application/json',
        sourceUrl: null,
        sourceCreatedAt: null,
        sourceUpdatedAt: null,
      },
      payload: null,
      contentText: 'x',
      contentHash: 'h',
      byteSize: 1,
      deletionFlag: 'none',
    };
    expect(sourceRunInputBytes(base)).toBeLessThan(SOURCE_INPUT_MAX_BYTES);
    const huge = { ...base, contentText: 'x'.repeat(SOURCE_INPUT_MAX_BYTES) };
    expect(sourceRunInputBytes(huge)).toBeGreaterThan(SOURCE_INPUT_MAX_BYTES);
    expect(sourceRunInputSchema.safeParse(huge).success).toBe(true);
  });
});

describe('multiple source watchers', () => {
  it('accepts watchers with different ids, pipelines and criteria', () => {
    const parsed = sourceWatchersSchema.parse([
      {
        id: 'ops',
        name: 'Ops — needs processing',
        pipelineIds: ['p1', 'p2'],
        structured: { all: [leaf('status', 'eq', 'to_process')] },
        semantic: null,
      },
      {
        id: 'semantic',
        name: 'Semantic briefs',
        pipelineIds: ['p2'],
        structured: null,
        semantic: {
          instructions: 'Is this a campaign brief?',
          threshold: 0.8,
          expression: 'contentText ?? payload',
        },
      },
    ]);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.pipelineIds).toEqual(['p1', 'p2']);
  });

  it('rejects duplicate watcher ids and accepts a catch-all watcher', () => {
    expect(
      sourceWatchersSchema.safeParse([
        { id: 'same', pipelineIds: ['p1'], structured: { all: [leaf('a', 'exists')] } },
        { id: 'same', pipelineIds: ['p2'], structured: { all: [leaf('b', 'exists')] } },
      ]).success,
    ).toBe(false);
    expect(sourceWatchersSchema.safeParse([{ id: 'empty', pipelineIds: ['p1'] }]).success).toBe(
      true,
    );
  });
});

describe('legacy filter normalization', () => {
  it('rewrites scope/pointer leaves into expressions at read time', () => {
    expect(
      normalizeSourceFilter({
        pipelineIds: ['p1'],
        structured: {
          all: [
            { field: { scope: 'metadata', pointer: 'kind' }, op: 'eq', value: 'note' },
            {
              any: [{ field: { scope: 'payload', pointer: 'items[0].name' }, op: 'exists' }],
            },
          ],
        },
        semantic: {
          instructions: 'Relevant?',
          threshold: 0.8,
          source: 'payload',
          pointer: 'summary',
        },
      }),
    ).toEqual({
      pipelineIds: ['p1'],
      structured: {
        all: [
          { field: { expression: 'metadata.kind' }, op: 'eq', value: 'note' },
          { any: [{ field: { expression: 'payload.items[0].name' }, op: 'exists' }] },
        ],
      },
      semantic: {
        instructions: 'Relevant?',
        threshold: 0.8,
        expression: 'payload.summary',
      },
    });
  });

  it('leaves expression filters untouched', () => {
    const filter = {
      pipelineIds: ['p1'],
      structured: { all: [{ field: { expression: 'metadata.kind' }, op: 'exists' }] },
      semantic: { instructions: 'Relevant?', threshold: 0.8, expression: 'contentText ?? payload' },
    };
    expect(normalizeSourceFilter(filter)).toEqual(filter);
  });
});
