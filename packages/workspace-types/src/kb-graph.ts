import { z } from 'zod';

/**
 * Contract types and validation for the KB graph subresource. These are shared
 * by the API (request validation and response construction), the worker (DBOS
 * input), and the web proxy tests. No internal DBOS fields may cross this
 * boundary.
 */

export const KB_GRAPH_WORKFLOW = 'indexKbLinks';
export const KB_GRAPH_QUEUE = 'kb-graph';
export const KB_GRAPH_PROGRESS_EVENT = 'progress';
export const KB_GRAPH_NODE_LIMIT = 300;
export const KB_GRAPH_EDGE_LIMIT = 1_500;
export const KB_GRAPH_SCAN_BUDGET = 100_000;

export const kbGraphModeSchema = z.enum(['full', 'update']);
export type KbGraphWorkflowMode = z.infer<typeof kbGraphModeSchema>;

export const kbGraphSourceHeadSchema = z
  .object({
    fileId: z.string().min(1),
    headVersionId: z.string().min(1).nullable(),
  })
  .strict();
export type KbGraphSourceHead = z.infer<typeof kbGraphSourceHeadSchema>;

export const kbGraphInputSchema = z
  .object({
    orgId: z.string().min(1),
    kbId: z.string().min(1),
    mode: kbGraphModeSchema,
    sourceHeads: z.array(kbGraphSourceHeadSchema),
  })
  .strict();
export type KbGraphInput = z.infer<typeof kbGraphInputSchema>;

export const kbGraphStatusStateSchema = z.enum(['unbuilt', 'building', 'ready', 'failed']);
export const kbGraphOperationSchema = z.enum(['build', 'rebuild', 'update']);
export const kbGraphFreshnessSchema = z.enum(['current', 'updating', 'error']);
export const kbGraphErrorSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
  })
  .strict();

export const kbGraphStatusSchema = z
  .object({
    state: kbGraphStatusStateSchema,
    canBuild: z.boolean(),
    operation: kbGraphOperationSchema.nullable(),
    freshness: kbGraphFreshnessSchema.nullable(),
    progress: z
      .object({ completed: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
      .strict()
      .nullable(),
    lastBuiltAt: z.string().nullable(),
    error: kbGraphErrorSchema.nullable(),
  })
  .strict();
export type KbGraphStatus = z.infer<typeof kbGraphStatusSchema>;

export const kbGraphNodeSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    path: z.string(),
  })
  .strict();
export const kbGraphEdgeSchema = z
  .object({
    source: z.string(),
    target: z.string(),
  })
  .strict();
/** A same-KB link on a visible source page that resolves to no page the caller can see. */
export const kbGraphBrokenLinkSchema = z
  .object({
    source: z.string(),
    href: z.string(),
  })
  .strict();
export type KbGraphNode = z.infer<typeof kbGraphNodeSchema>;
export type KbGraphEdge = z.infer<typeof kbGraphEdgeSchema>;
export type KbGraphBrokenLink = z.infer<typeof kbGraphBrokenLinkSchema>;
export const KB_GRAPH_BROKEN_LINK_LIMIT = 500;

export const kbGraphSchema = z
  .object({
    mode: z.enum(['local', 'overview']),
    focusId: z.string().nullable(),
    depth: z.number().int().min(1).max(2).nullable(),
    nodes: z.array(kbGraphNodeSchema),
    edges: z.array(kbGraphEdgeSchema),
    partial: z.boolean(),
    limits: z.object({ nodes: z.number().int(), edges: z.number().int() }).strict(),
    ineligibleFocus: z.boolean().optional(),
    /** Owners and editors only: broken links on returned source pages. */
    brokenLinks: z.array(kbGraphBrokenLinkSchema).optional(),
  })
  .strict();
export type KbGraph = z.infer<typeof kbGraphSchema>;

export const kbGraphResponseSchema = z
  .object({
    knowledgeBaseId: z.string(),
    status: kbGraphStatusSchema,
    graph: kbGraphSchema.nullable(),
  })
  .strict();
export type KbGraphResponse = z.infer<typeof kbGraphResponseSchema>;

/** Sort by file ID; a stable snapshot is part of the contract. */
export function sortKbGraphSourceHeads(heads: readonly KbGraphSourceHead[]): KbGraphSourceHead[] {
  return [...heads].sort((a, b) => a.fileId.localeCompare(b.fileId));
}

export function parseKbGraphInput(input: unknown): KbGraphInput {
  const parsed = kbGraphInputSchema.parse(input);
  return { ...parsed, sourceHeads: sortKbGraphSourceHeads(parsed.sourceHeads) };
}

/** Exact pair comparison, including null heads. Order-insensitive after sort. */
export function kbGraphSourceHeadsEqual(
  a: readonly KbGraphSourceHead[],
  b: readonly KbGraphSourceHead[],
): boolean {
  if (a.length !== b.length) return false;
  const left = sortKbGraphSourceHeads(a);
  const right = sortKbGraphSourceHeads(b);
  return left.every(
    (head, i) => head.fileId === right[i]!.fileId && head.headVersionId === right[i]!.headVersionId,
  );
}

export function kbGraphWorkflowId(args: {
  orgId: string;
  kbId: string;
  mode: KbGraphWorkflowMode;
  requestId: string;
}): string {
  return `kb-graph/${args.orgId}/${args.kbId}/${args.mode}/${args.requestId}`;
}

/**
 * Parse and validate a workflow reference. The org/KB scope in the ID is the
 * authority recovery uses; callers cannot inject an arbitrary workflow.
 */
export function parseKbGraphWorkflowId(
  workflowId: string,
): { orgId: string; kbId: string; mode: KbGraphWorkflowMode; requestId: string } | null {
  const parts = workflowId.split('/');
  if (parts.length !== 5 || parts[0] !== 'kb-graph') return null;
  const [, orgId, kbId, mode, requestId] = parts;
  if (!orgId || !kbId || !requestId) return null;
  const parsedMode = kbGraphModeSchema.safeParse(mode);
  if (!parsedMode.success) return null;
  return { orgId, kbId, mode: parsedMode.data, requestId };
}

/** The workflow reference's mode, without trusting any other field. */
export function kbGraphModeFromWorkflowId(workflowId: string): KbGraphWorkflowMode | null {
  return parseKbGraphWorkflowId(workflowId)?.mode ?? null;
}

/** DBOS progress payload: internal IDs only, never shown to a client raw. */
export const kbGraphProgressSchema = z
  .object({
    completedFileIds: z.array(z.string()),
  })
  .strict();
export type KbGraphProgress = z.infer<typeof kbGraphProgressSchema>;

/** Safe error projection. Never include raw exception text or destinations. */
export function safeKbGraphError(error: unknown): {
  code: string;
  message: string;
  retryable: boolean;
} {
  const message = typeof error === 'string' ? error : '';
  if (/archive/i.test(message)) {
    return { code: 'KB_ARCHIVED', message: 'This knowledge base is archived.', retryable: false };
  }
  if (/permission|forbidden|denied/i.test(message)) {
    return {
      code: 'FORBIDDEN',
      message: 'You no longer have permission to build this graph.',
      retryable: false,
    };
  }
  return {
    code: 'GRAPH_INDEX_FAILED',
    message: 'The graph index could not be built. Try again.',
    retryable: true,
  };
}
