import { z } from 'zod';

export const SOURCE_PROTOCOL_VERSION = 1 as const;
export const SOURCE_FILTER_MAX_PIPELINES = 100;
export const SOURCE_FILTER_MAX_LEAVES = 32;
export const SOURCE_FILTER_MAX_DEPTH = 3;
export const SOURCE_SEMANTIC_MAX_INSTRUCTIONS = 4096;
export const SOURCE_SEMANTIC_MAX_INPUT_BYTES = 512 * 1024;
export const SOURCE_RAW_READ_MAX_BYTES = 1024 * 1024;
export const SOURCE_TRANSFORM_MAX_CHARS = 4096;
export const SOURCE_INPUT_MAX_BYTES = 512 * 1024;
export const SOURCE_CRITERIA_MAX_CHARS = 4096;
export const SOURCE_DEFAULT_THRESHOLD = 0.8;

export const SOURCE_FILTER_OPERATORS = [
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'exists',
  'not_exists',
] as const;
export type SourceFilterOperator = (typeof SOURCE_FILTER_OPERATORS)[number];

const scalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type SourceFilterScalar = z.infer<typeof scalarSchema>;

export const sourceExpressionSchema = z.string().trim().min(1).max(SOURCE_TRANSFORM_MAX_CHARS);
export const sourceFilterFieldSchema = z.object({ expression: sourceExpressionSchema }).strict();
export type SourceFilterField = z.infer<typeof sourceFilterFieldSchema>;

const leafValueSchema = z.union([scalarSchema, z.array(scalarSchema).min(1).max(64)]);

export const sourceFilterLeafSchema = z
  .object({
    field: sourceFilterFieldSchema,
    op: z.enum(SOURCE_FILTER_OPERATORS),
    value: leafValueSchema.optional(),
  })
  .superRefine((leaf, ctx) => {
    if (leaf.op === 'exists' || leaf.op === 'not_exists') {
      if (leaf.value !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${leaf.op} takes no value` });
      }
      return;
    }
    if (leaf.value === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${leaf.op} requires a value` });
      return;
    }
    if (leaf.op === 'in' && !Array.isArray(leaf.value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'in requires an array value' });
    }
    if (leaf.op !== 'in' && Array.isArray(leaf.value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${leaf.op} requires a scalar value` });
    }
    if (
      (leaf.op === 'gt' || leaf.op === 'gte' || leaf.op === 'lt' || leaf.op === 'lte') &&
      leaf.value === null
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${leaf.op} requires a non-null number`,
      });
    }
  });
export type SourceFilterLeaf = z.infer<typeof sourceFilterLeafSchema>;

export type SourceFilterGroup = { all: SourceFilterNode[] } | { any: SourceFilterNode[] };
export type SourceFilterNode = SourceFilterGroup | SourceFilterLeaf;

const sourceFilterNodeSchema: z.ZodType<SourceFilterNode> = z.lazy(() =>
  z.union([groupSchema, sourceFilterLeafSchema]),
);
const groupSchema: z.ZodType<SourceFilterGroup> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(sourceFilterNodeSchema).min(1) }).strict(),
    z.object({ any: z.array(sourceFilterNodeSchema).min(1) }).strict(),
  ]),
);

function walkGroup(
  node: SourceFilterNode,
  depth: number,
  leaves: { count: number },
  ctx: z.RefinementCtx,
) {
  if (!('field' in node)) {
    if (depth > SOURCE_FILTER_MAX_DEPTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `structured groups may nest at most ${SOURCE_FILTER_MAX_DEPTH} levels`,
      });
      return;
    }
    const children = 'all' in node ? node.all : node.any;
    for (const child of children) walkGroup(child, depth + 1, leaves, ctx);
    return;
  }
  leaves.count += 1;
  if (leaves.count > SOURCE_FILTER_MAX_LEAVES) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `structured filters allow at most ${SOURCE_FILTER_MAX_LEAVES} leaves`,
    });
  }
}

export const sourceFilterStructuredSchema = groupSchema.superRefine((group, ctx) => {
  walkGroup(group, 1, { count: 0 }, ctx);
});
export type SourceFilterStructured = SourceFilterGroup;

export const sourceSemanticFilterSchema = z
  .object({
    instructions: z.string().trim().min(1).max(SOURCE_SEMANTIC_MAX_INSTRUCTIONS),
    threshold: z.number().min(0).max(1).default(SOURCE_DEFAULT_THRESHOLD),
    expression: sourceExpressionSchema,
  })
  .strict();
export type SourceSemanticFilter = z.infer<typeof sourceSemanticFilterSchema>;

export const sourceFilterSchema = z
  .object({
    pipelineIds: z.array(z.string().min(1)).min(1).max(SOURCE_FILTER_MAX_PIPELINES),
    structured: sourceFilterStructuredSchema.nullish(),
    semantic: sourceSemanticFilterSchema.nullish(),
  })
  .superRefine((filter, ctx) => {
    const unique = new Set(filter.pipelineIds);
    if (unique.size !== filter.pipelineIds.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'pipelineIds must be unique' });
    }
  });
export type SourceFilter = z.infer<typeof sourceFilterSchema>;

type LegacyField = { expression?: unknown; scope?: unknown; pointer?: unknown };

function legacyPointerExpression(scope: 'metadata' | 'payload', pointer: string): string {
  if (!pointer) return scope;
  if (pointer.startsWith('/')) {
    const segments = pointer
      .slice(1)
      .split('/')
      .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
    return (
      scope +
      segments
        .map((segment) =>
          /^(0|[1-9]\d*)$/.test(segment) ? `[${segment}]` : `[${JSON.stringify(segment)}]`,
        )
        .join('')
    );
  }
  return `${scope}.${pointer}`;
}

function normalizeField(field: unknown): unknown {
  if (!field || typeof field !== 'object') return field;
  const raw = field as LegacyField;
  if ('expression' in raw) return field;
  const pointer = typeof raw.pointer === 'string' ? raw.pointer.trim() : '';
  return {
    expression: legacyPointerExpression(raw.scope === 'metadata' ? 'metadata' : 'payload', pointer),
  };
}

function normalizeNode(node: unknown): unknown {
  if (!node || typeof node !== 'object') return node;
  if ('field' in node)
    return { ...node, field: normalizeField((node as { field: unknown }).field) };
  const group = node as { all?: unknown[]; any?: unknown[] };
  if (Array.isArray(group.all)) return { all: group.all.map(normalizeNode) };
  if (Array.isArray(group.any)) return { any: group.any.map(normalizeNode) };
  return node;
}

function normalizeSemantic(semantic: unknown): unknown {
  if (!semantic || typeof semantic !== 'object') return semantic;
  const raw = semantic as LegacyField & { source?: unknown };
  if ('expression' in raw) return semantic;
  const pointer = typeof raw.pointer === 'string' ? raw.pointer.trim() : '';
  const expression =
    raw.source === 'payload'
      ? legacyPointerExpression('payload', pointer)
      : raw.source === 'all'
        ? 'contentText ?? payload'
        : 'contentText';
  const { source: _source, pointer: _pointer, ...rest } = semantic as Record<string, unknown>;
  return { ...rest, expression };
}

/**
 * Read-time bridge for filters persisted before the expression-only contract.
 * Leaves stored as `{ scope, pointer }` become `{ expression }`, and a semantic
 * filter stored as `{ source, pointer }` gains the equivalent expression.
 */
export function normalizeSourceFilter(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const filter = raw as { structured?: unknown; semantic?: unknown };
  return {
    ...filter,
    ...(filter.structured !== undefined && filter.structured !== null
      ? { structured: normalizeNode(filter.structured) }
      : {}),
    ...(filter.semantic !== undefined && filter.semantic !== null
      ? { semantic: normalizeSemantic(filter.semantic) }
      : {}),
  };
}

export const SOURCE_FILTER_MAX_WATCHERS = 10;

/**
 * One watcher: a stable id, optional label, selected pipelines and its own
 * criteria. A routine may publish several watchers; each materializes one
 * synced_source EventTrigger, so different pipelines can use different filters.
 */
export const sourceWatcherSchema = sourceFilterSchema.and(
  z.object({
    id: z.string().min(1).max(100),
    name: z.string().trim().max(120).optional(),
  }),
);
export type SourceWatcher = z.infer<typeof sourceWatcherSchema>;

export const sourceWatchersSchema = z
  .array(sourceWatcherSchema)
  .min(1)
  .max(SOURCE_FILTER_MAX_WATCHERS)
  .superRefine((watchers, ctx) => {
    const ids = new Set<string>();
    for (const watcher of watchers) {
      if (ids.has(watcher.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'watcher ids must be unique' });
      }
      ids.add(watcher.id);
    }
  });

export const sourceCompletionCriteriaSchema = z
  .string()
  .trim()
  .min(1, 'completion criteria are required')
  .max(SOURCE_CRITERIA_MAX_CHARS);

export const syncedSourceTriggerSourceSchema = z.object({
  kind: z.literal('synced_source'),
  pipelineIds: z.array(z.string().min(1)).min(1).max(SOURCE_FILTER_MAX_PIPELINES),
});
export type SyncedSourceTriggerSource = z.infer<typeof syncedSourceTriggerSourceSchema>;

export const syncedSourceTriggerFilterSchema = z.object({
  watcherId: z.string().min(1).max(100).optional(),
  watcherName: z.string().max(120).optional(),
  routineVersionId: z.string().min(1),
  filterDigest: z.string().min(1),
  structured: sourceFilterStructuredSchema.nullish(),
  semantic: sourceSemanticFilterSchema.nullish(),
});
export type SyncedSourceTriggerFilter = z.infer<typeof syncedSourceTriggerFilterSchema>;

export const sourceDocumentMetadataSchema = z.object({
  connectorKey: z.string(),
  externalId: z.string(),
  kind: z.string(),
  title: z.string().nullable(),
  mimeType: z.string(),
  sourceUrl: z.string().nullable(),
  sourceCreatedAt: z.string().datetime().nullable(),
  sourceUpdatedAt: z.string().datetime().nullable(),
});
export type SourceDocumentMetadata = z.infer<typeof sourceDocumentMetadataSchema>;

export const sourceRunInputSchema = z.object({
  v: z.literal(1),
  sourceDocumentId: z.string().min(1),
  revision: z.string().regex(/^\d+$/),
  routineVersionId: z.string().min(1),
  filterDigest: z.string().min(1),
  metadata: sourceDocumentMetadataSchema,
  payload: z.unknown().nullable(),
  contentText: z.string().nullable(),
  contentHash: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  deletionFlag: z.string(),
});
export type SourceRunInput = z.infer<typeof sourceRunInputSchema>;

export function sourceRunInputBytes(input: SourceRunInput): number {
  return Buffer.byteLength(JSON.stringify(input), 'utf8');
}

export function sourceRunInputWithinLimit(input: SourceRunInput): boolean {
  return sourceRunInputBytes(input) <= SOURCE_INPUT_MAX_BYTES;
}

export const sourceCompletionEvidenceSchema = z.object({
  kind: z.enum(['file_version', 'review', 'proposal', 'outbound_action', 'message', 'other']),
  id: z.string().min(1),
  label: z.string().max(200).optional(),
});
export type SourceCompletionEvidence = z.infer<typeof sourceCompletionEvidenceSchema>;

/**
 * What the agent reports about a source run. It reports on every turn, so the
 * run's state is updated until the done criteria hold — or it says it failed.
 */
export const sourceRunStatusSchema = z.enum(['in_progress', 'needs_input', 'completed', 'failed']);
export type SourceRunStatus = z.infer<typeof sourceRunStatusSchema>;

export const sourceStatusReportSchema = z.object({
  v: z.literal(1),
  /** Execution generation the report belongs to; a stale one cannot complete. */
  generation: z.number().int().nonnegative(),
  status: sourceRunStatusSchema,
  requestId: z.string().min(1).max(200),
  summary: z.string().trim().min(1).max(4000),
  evidence: z.array(sourceCompletionEvidenceSchema).max(20).default([]),
  /** Why the run failed or is blocked. Required for `failed`. */
  reason: z.string().trim().min(1).max(4000).optional(),
  reportedAt: z.string().datetime(),
});
export type SourceStatusReport = z.infer<typeof sourceStatusReportSchema>;

/** What a report means before the platform checks the work it claims is done. */
export type SourceRunVerdict =
  | { kind: 'completed' }
  | { kind: 'failed'; reason: string }
  | { kind: 'park' };

/**
 * The one reading of a status report, shared by the pod and the API: only a
 * report for the live generation can complete or fail a run; everything
 * unfinished parks, because work left over is not a failure.
 */
export function sourceRunVerdict(
  report: { status: SourceRunStatus; reason?: string | null; generation?: number | null } | null,
  runGeneration?: number | null,
): SourceRunVerdict {
  if (!report) return { kind: 'park' };
  const reportGeneration = report.generation;
  if (reportGeneration != null && reportGeneration !== (runGeneration ?? 0)) {
    return { kind: 'park' };
  }
  if (report.status === 'failed') {
    return { kind: 'failed', reason: report.reason ?? 'source_routine_failed' };
  }
  if (report.status === 'completed') return { kind: 'completed' };
  return { kind: 'park' };
}

/** The one-shot report `report_routine_completion` used to send. Kept so an
 *  in-flight pod on the previous image still completes its run. */
export const sourceCompletionIntentSchema = z.object({
  v: z.literal(1),
  requestId: z.string().min(1).max(200),
  summary: z.string().trim().min(1).max(4000),
  evidence: z.array(sourceCompletionEvidenceSchema).max(20).default([]),
  reportedAt: z.string().datetime(),
});
export type SourceCompletionIntent = z.infer<typeof sourceCompletionIntentSchema>;

export const sourceDecisionOutcomeSchema = z.enum([
  'match',
  'non_match',
  'error',
  'unsupported',
  'superseded',
]);
export type SourceDecisionOutcome = z.infer<typeof sourceDecisionOutcomeSchema>;

export const sourceDecisionSchema = z.object({
  outcome: sourceDecisionOutcomeSchema,
  decisionId: z.string().optional(),
  probability: z.number().min(0).max(1).optional(),
  threshold: z.number().min(0).max(1).optional(),
  model: z.string().optional(),
  usage: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().optional(),
  errorCode: z.string().optional(),
  nextEligibleAt: z.string().datetime().optional(),
});
export type SourceDecision = z.infer<typeof sourceDecisionSchema>;

export const sourceDispatchPhaseSchema = z.enum([
  'waiting_trigger',
  'waiting_run',
  'waiting_runner',
  'evaluating',
  'ready',
  'blocked',
  'finished',
]);
export type SourceDispatchPhase = z.infer<typeof sourceDispatchPhaseSchema>;

export const sourceDispatchEventSchema = z.object({
  v: z.literal(1),
  phase: sourceDispatchPhaseSchema,
  requestNumber: z.number().int().nonnegative(),
  kind: z.enum(['start', 'resume']),
  orgId: z.string().min(1),
  routineId: z.string().min(1),
  sourceDocumentId: z.string().min(1),
  expectedRevision: z.string().regex(/^\d+$/),
  routineVersionId: z.string().min(1),
  filterDigest: z.string().min(1),
  /** The specific watcher (EventTrigger) that produced this request. */
  triggerId: z.string().nullable().optional(),
  decisionId: z.string().nullable(),
  eligibleAfter: z.string().datetime().nullable(),
  readyAt: z.string().datetime().nullable(),
  waitReason: z.string().nullable(),
  runId: z.string().nullable(),
  /** Resume only: pinned execution generation carried in workflow metadata. */
  generation: z.number().int().nonnegative().nullable().optional(),
});
export type SourceDispatchEvent = z.infer<typeof sourceDispatchEventSchema>;

export const sourceAdmissionResultSchema = z.object({
  requestNumber: z.number().int().nonnegative(),
  outcome: z.enum(['created', 'existing', 'deferred', 'superseded', 'not_eligible', 'blocked']),
  runId: z.string().nullable().optional(),
  reason: z.string().optional(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
});
export type SourceAdmissionResult = z.infer<typeof sourceAdmissionResultSchema>;

export const SOURCE_DISPATCH_EVENT = 'sourceDispatch';
export const SOURCE_WAKEUP_EVENT = 'source-wakeup';
export const SOURCE_ADMISSION_RESULT = 'source-admission-result';
export const SOURCE_INPUT_VERSION = 1;
