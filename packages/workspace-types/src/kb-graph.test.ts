import { describe, expect, it } from 'vitest';
import {
  KB_GRAPH_EDGE_LIMIT,
  KB_GRAPH_NODE_LIMIT,
  kbGraphResponseSchema,
  kbGraphSourceHeadsEqual,
  kbGraphWorkflowId,
  parseKbGraphInput,
  parseKbGraphWorkflowId,
  safeKbGraphError,
  sortKbGraphSourceHeads,
} from './kb-graph.js';

describe('kb graph contract', () => {
  it('normalizes the source-head snapshot order', () => {
    const input = parseKbGraphInput({
      orgId: 'o',
      kbId: 'k',
      mode: 'full',
      sourceHeads: [
        { fileId: 'b', headVersionId: null },
        { fileId: 'a', headVersionId: 'v1' },
      ],
    });
    expect(input.sourceHeads).toEqual([
      { fileId: 'a', headVersionId: 'v1' },
      { fileId: 'b', headVersionId: null },
    ]);
  });

  it('rejects unknown internal fields', () => {
    expect(() =>
      parseKbGraphInput({ orgId: 'o', kbId: 'k', mode: 'full', sourceHeads: [], workflowId: 'x' }),
    ).toThrow();
  });

  it('compares exact pairs including null heads', () => {
    const a = [{ fileId: 'a', headVersionId: null }];
    expect(kbGraphSourceHeadsEqual(a, [...a])).toBe(true);
    expect(kbGraphSourceHeadsEqual(a, [{ fileId: 'a', headVersionId: 'v' }])).toBe(false);
    expect(sortKbGraphSourceHeads(a)[0]!.headVersionId).toBeNull();
  });

  it('round-trips workflow IDs and validates scope', () => {
    const id = kbGraphWorkflowId({
      orgId: 'org',
      kbId: 'kb',
      mode: 'update',
      requestId: 'req',
    });
    expect(id).toBe('kb-graph/org/kb/update/req');
    expect(parseKbGraphWorkflowId(id)).toEqual({
      orgId: 'org',
      kbId: 'kb',
      mode: 'update',
      requestId: 'req',
    });
    expect(parseKbGraphWorkflowId('kb-graph/org/kb/bogus/req')).toBeNull();
    expect(parseKbGraphWorkflowId('other/org/kb/full/req')).toBeNull();
  });

  it('validates response bodies and excludes internal fields', () => {
    const body = {
      knowledgeBaseId: 'kb',
      status: {
        state: 'ready',
        canBuild: true,
        operation: null,
        freshness: 'current',
        progress: null,
        lastBuiltAt: '2026-01-01T00:00:00.000Z',
        error: null,
      },
      graph: {
        mode: 'local',
        focusId: 'p',
        depth: 1,
        nodes: [{ id: 'p', name: 'P.md', path: 'P.md' }],
        edges: [],
        partial: false,
        limits: { nodes: KB_GRAPH_NODE_LIMIT, edges: KB_GRAPH_EDGE_LIMIT },
      },
    };
    expect(kbGraphResponseSchema.parse(body).graph?.focusId).toBe('p');
    expect(() =>
      kbGraphResponseSchema.parse({ ...body, workflowId: 'kb-graph/secret' }),
    ).toThrow();
  });

  it('projects safe errors without raw exception text', () => {
    expect(safeKbGraphError(new Error('secret destination /hidden.md'))).toEqual({
      code: 'GRAPH_INDEX_FAILED',
      message: 'The graph index could not be built. Try again.',
      retryable: true,
    });
  });
});
