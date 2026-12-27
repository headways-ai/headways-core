/** Additive wire contracts shared by the API, agent runner and web. */
import { z } from 'zod';

/** Combined three-way merge budget across base+mine+head (UTF-8 bytes). */
export const KB_MERGE_MAX_COMBINED_BYTES = 256 * 1024;
/** Combined newline-preserving line-token budget across base+mine+head. */
export const KB_MERGE_MAX_LINE_TOKENS = 4000;

export const revisionRefSchema = z.object({
  revisionId: z.string().min(1),
  version: z.number().int().nonnegative(),
  minorVersion: z.number().int().nonnegative(),
  blobSha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type RevisionRef = z.infer<typeof revisionRefSchema>;

/** True when both refs name the exact same revision (id, pair and hash). */
export function revisionRefsAgree(a: RevisionRef, b: RevisionRef): boolean {
  return (
    a.revisionId === b.revisionId &&
    a.version === b.version &&
    a.minorVersion === b.minorVersion &&
    a.blobSha256 === b.blobSha256
  );
}

export const textSnapshotSchema = z.object({
  revision: revisionRefSchema,
  content: z.string(),
});
export type TextSnapshot = z.infer<typeof textSnapshotSchema>;

export const cleanRegionSchema = z.object({ kind: z.literal('clean'), text: z.string() });
export const conflictRegionSchema = z.object({
  kind: z.literal('conflict'),
  id: z.string().min(1),
  baseText: z.string(),
  mineText: z.string(),
  theirsText: z.string(),
});
export const mergeRegionSchema = z.discriminatedUnion('kind', [
  cleanRegionSchema,
  conflictRegionSchema,
]);
export type MergeRegion = z.infer<typeof mergeRegionSchema>;

export const RESOLUTIONS = ['save', 'keep_mine', 'merge', 'resolved'] as const;
export const resolutionSchema = z.enum(RESOLUTIONS);
export type Resolution = z.infer<typeof resolutionSchema>;

export const CONFLICT_REASONS = [
  'overlap',
  'head_moved',
  'base_missing',
  'merge_limit',
  'unsupported',
] as const;
export const conflictReasonSchema = z.enum(CONFLICT_REASONS);
export type ConflictReason = z.infer<typeof conflictReasonSchema>;

export const EDIT_SUCCESS_OUTCOMES = [
  'saved',
  'merged',
  'already_applied',
  'awaiting_review',
] as const;
export const editSuccessSchema = z.object({
  outcome: z.enum(EDIT_SUCCESS_OUTCOMES),
  revision: revisionRefSchema.optional(),
  content: z.string().optional(),
  proposedChangeId: z.string().optional(),
});
export type EditSuccess = z.infer<typeof editSuccessSchema>;

export const editConflictSchema = z.object({
  error: z.object({ code: z.literal('CONFLICT'), message: z.string() }),
  currentVersion: z.number().int().nonnegative(),
  currentMinorVersion: z.number().int().nonnegative(),
  base: revisionRefSchema.nullable(),
  head: textSnapshotSchema,
  reason: conflictReasonSchema,
  regions: z.array(mergeRegionSchema).optional(),
});
export type EditConflict = z.infer<typeof editConflictSchema>;

export const KB_OUTCOME_OPERATIONS = ['upsert', 'delete', 'folder'] as const;
export type KbOutcomeOperation = (typeof KB_OUTCOME_OPERATIONS)[number];

export const KB_OUTCOME_RESULTS = [
  'saved',
  'merged',
  'deleted',
  'folder_synced',
  'already_applied',
  'awaiting_review',
  'conflict',
  'error',
] as const;
export type KbOutcomeResult = (typeof KB_OUTCOME_RESULTS)[number];

export const kbOutcomeSchema = z.object({
  operation: z.enum(KB_OUTCOME_OPERATIONS),
  fileId: z.string().optional(),
  path: z.string().min(1),
  outcome: z.enum(KB_OUTCOME_RESULTS),
  base: revisionRefSchema.optional(),
  head: revisionRefSchema.optional(),
  revision: revisionRefSchema.optional(),
  proposedChangeId: z.string().optional(),
  reason: z.string().optional(),
});
export type KbOutcome = z.infer<typeof kbOutcomeSchema>;

/** Content operations are text-merge candidates; delete/folder are structural. */
export function isContentOutcome(o: Pick<KbOutcome, 'operation'>): boolean {
  return o.operation === 'upsert';
}
export function isStructuralOperation(op: KbOutcomeOperation): boolean {
  return op === 'delete' || op === 'folder';
}

export const KB_SAVE_FAILURE_CODES = ['KB_VERSION_CONFLICT', 'KB_SAVE_FAILED'] as const;
export type KbSaveFailureCode = (typeof KB_SAVE_FAILURE_CODES)[number];

export const kbSaveFailureFeedbackSchema = z.object({
  code: z.enum(KB_SAVE_FAILURE_CODES),
  operation: z.enum(KB_OUTCOME_OPERATIONS),
  fileId: z.string().optional(),
  path: z.string().min(1),
  base: revisionRefSchema.nullable(),
  detectedHead: revisionRefSchema.nullable(),
  reason: z.string(),
  localFileRefreshed: z.boolean(),
  refreshedRevision: revisionRefSchema.optional(),
  refreshError: z.string().optional(),
});
export type KbSaveFailureFeedback = z.infer<typeof kbSaveFailureFeedbackSchema>;

/** Optional KB-only scope on the existing reconcile callback. Omitted = legacy. */
export const reconcileScopeSchema = z.enum(['kb']).optional();
export type ReconcileScope = z.infer<typeof reconcileScopeSchema>;

/** Collapse a wire scope to the two behaviors the API implements. */
export function normalizeReconcileScope(scope: unknown): 'kb' | 'all' {
  if (scope === undefined || scope === null || scope === 'all') return 'all';
  if (scope === 'kb') return 'kb';
  throw new Error(`invalid reconcile scope: ${String(scope)}`);
}
