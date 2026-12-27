import { z } from 'zod';
import { agentRunStatusSchema } from './run.js';

export const ROUTINE_DEBUG_RUN_LIST_ROUTE = 'GET /runs/:id/routine-debug/routines/:routineId/runs';
export const ROUTINE_DEBUG_RUN_DETAIL_ROUTE = 'GET /runs/:id/routine-debug/runs/:runId';
export const ROUTINE_DEBUG_RUN_CONVERSATION_ROUTE =
  'GET /runs/:id/routine-debug/runs/:runId/conversation';

export const ROUTINE_DEBUG_RUN_LIST_LIMIT_MAX = 20;
export const ROUTINE_DEBUG_RUN_LIST_LIMIT_DEFAULT = 20;
export const ROUTINE_DEBUG_DETAIL_PAGE_LIMIT = 20;
export const ROUTINE_DEBUG_CONVERSATION_PAGE_LIMIT = 20;
export const ROUTINE_DEBUG_CONVERSATION_CHAR_BUDGET = 24_000;

export const routineDebugRunListQuerySchema = z.object({
  status: agentRunStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(ROUTINE_DEBUG_RUN_LIST_LIMIT_MAX).optional(),
  before: z.string().min(1).max(2048).optional(),
});
export type RoutineDebugRunListQuery = z.infer<typeof routineDebugRunListQuerySchema>;

/**
 * Saved text is returned as saved. Absent and shortened text keep distinct
 * states so a caller never mistakes one for another.
 */
export const routineDebugTextEvidenceSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_recorded') }),
  z.object({ status: z.literal('withheld') }),
  z.object({ status: z.literal('available'), text: z.string() }),
  z.object({ status: z.literal('truncated'), text: z.string() }),
]);
export type RoutineDebugTextEvidence = z.infer<typeof routineDebugTextEvidenceSchema>;

export const routineDebugRunSummarySchema = z.object({
  id: z.string(),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  status: agentRunStatusSchema,
  startMethod: z.string().nullable(),
  costUsd: z.number(),
  routineVersionId: z.string().nullable(),
  summary: routineDebugTextEvidenceSchema,
  failureReason: routineDebugTextEvidenceSchema,
  replayOfRunId: z.string().nullable(),
  replayWriteMode: z.enum(['read_only', 'ask_per_change']).nullable(),
});
export type RoutineDebugRunSummary = z.infer<typeof routineDebugRunSummarySchema>;

export const routineDebugRunListResponseSchema = z.object({
  routineId: z.string().optional(),
  runs: z.array(routineDebugRunSummarySchema),
  nextCursor: z.string().nullable(),
});
export type RoutineDebugRunListResponse = z.infer<typeof routineDebugRunListResponseSchema>;

export const routineDebugRunListCursorSchema = z.object({
  v: z.literal(1),
  route: z.literal(ROUTINE_DEBUG_RUN_LIST_ROUTE),
  orgId: z.string().min(1),
  callerRunId: z.string().min(1),
  routineId: z.string().min(1),
  status: agentRunStatusSchema.nullable(),
  createdAt: z.string().datetime(),
  id: z.string().min(1),
});
export type RoutineDebugRunListCursor = z.infer<typeof routineDebugRunListCursorSchema>;

export const ROUTINE_DEBUG_RUN_DETAIL_GROUP_NAMES = [
  'provenance',
  'approvals',
  'requests',
  'skills',
  'feedback',
  'ai_calls',
  'outputs',
] as const;
export const routineDebugRunDetailGroupSchema = z.enum(ROUTINE_DEBUG_RUN_DETAIL_GROUP_NAMES);
export type RoutineDebugRunDetailGroup = z.infer<typeof routineDebugRunDetailGroupSchema>;

export const routineDebugDetailQuerySchema = z.object({
  group: routineDebugRunDetailGroupSchema.optional(),
  cursor: z.string().min(1).max(2048).optional(),
});
export type RoutineDebugDetailQuery = z.infer<typeof routineDebugDetailQuerySchema>;

export const routineDebugConversationQuerySchema = z.object({
  cursor: z.string().min(1).max(2048).optional(),
});
export type RoutineDebugConversationQuery = z.infer<typeof routineDebugConversationQuerySchema>;

export const routineDebugRunPolicySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_recorded') }),
  z.object({ status: z.literal('unreadable') }),
  z.object({
    status: z.literal('recorded'),
    executionMode: z.enum(['ask_per_change', 'autonomous', 'read_only', 'per_connector']),
    connectors: z.array(
      z.object({
        connectorKey: z.string(),
        permission: z.enum(['read_only', 'requires_approval', 'always_allowed']),
      }),
    ),
    instruction: routineDebugTextEvidenceSchema,
  }),
]);
export type RoutineDebugRunPolicy = z.infer<typeof routineDebugRunPolicySchema>;

export const routineDebugVersionReferenceSchema = z.object({
  status: z.enum(['recorded', 'not_recorded', 'withheld']),
  routineVersionId: z.string().nullable(),
  referenceSource: z.enum(['run_policy', 'source_run']).nullable(),
});
export type RoutineDebugVersionReference = z.infer<typeof routineDebugVersionReferenceSchema>;

export const routineDebugRunRecordSchema = z.object({
  id: z.string(),
  routineId: z.string(),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  lastProgressAt: z.string().datetime().nullable(),
  status: agentRunStatusSchema,
  model: z.string(),
  costUsd: z.number(),
  budgetUsdMax: z.number(),
  startMethod: z.string().nullable(),
  summary: routineDebugTextEvidenceSchema,
  failureReason: routineDebugTextEvidenceSchema,
  cancellationReason: routineDebugTextEvidenceSchema,
  policy: routineDebugRunPolicySchema,
  version: routineDebugVersionReferenceSchema,
  replayOfRunId: z.string().nullable(),
  replayWriteMode: z.enum(['read_only', 'ask_per_change']).nullable(),
});
export type RoutineDebugRunRecord = z.infer<typeof routineDebugRunRecordSchema>;

export const routineDebugStartingMessageSchema = z.object({
  status: z.enum(['recorded', 'not_recorded', 'withheld']),
  messageId: z.string().nullable(),
  createdAt: z.string().datetime().nullable(),
  authorKind: z.string().nullable(),
  authorUserId: z.string().nullable(),
  body: routineDebugTextEvidenceSchema,
});
export type RoutineDebugStartingMessage = z.infer<typeof routineDebugStartingMessageSchema>;

export const routineDebugStartingSourceSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_recorded') }),
  z.object({ status: z.literal('withheld') }),
  z.object({
    status: z.literal('recorded'),
    sourceDocumentId: z.string(),
    sourceRevision: z.string().nullable(),
    sourceRoutineVersionId: z.string().nullable(),
    sourceInput: routineDebugTextEvidenceSchema,
    sourceInputBlobSha256: z.string().nullable(),
    sourceInputBytes: z.number().int().nullable(),
  }),
]);
export type RoutineDebugStartingSource = z.infer<typeof routineDebugStartingSourceSchema>;

export const routineDebugStartingReferencesSchema = z.object({
  files: z.array(z.object({ id: z.string() })),
  people: z.array(z.object({ userId: z.string() })),
  connectors: z.array(z.object({ key: z.string() })),
  withheld: z.object({
    files: z.number().int(),
    people: z.number().int(),
    connectors: z.number().int(),
  }),
});
export type RoutineDebugStartingReferences = z.infer<typeof routineDebugStartingReferencesSchema>;

export const routineDebugStartingInputSchema = z.object({
  status: z.enum(['recorded', 'not_recorded']),
  triggeringMessage: routineDebugStartingMessageSchema,
  source: routineDebugStartingSourceSchema,
  references: routineDebugStartingReferencesSchema,
});
export type RoutineDebugStartingInput = z.infer<typeof routineDebugStartingInputSchema>;

export const routineDebugProvenanceItemSchema = z.object({
  id: z.string(),
  startMethod: z.string(),
  starterUserId: z.string().nullable(),
  fundingPool: z.string(),
  admittedCeilingUsd: z.number().nullable(),
  createdAt: z.string().datetime(),
  selectedConnectionIds: z.array(z.string()),
});
export type RoutineDebugProvenanceItem = z.infer<typeof routineDebugProvenanceItemSchema>;

export const routineDebugApprovalItemSchema = z.object({
  id: z.string(),
  kind: z.string(),
  audienceUserId: z.string().nullable(),
  toolCallSeq: z.number().int().nullable(),
  createdAt: z.string().datetime(),
  resolvedAt: z.string().datetime().nullable(),
  resolution: z.string().nullable(),
  payload: routineDebugTextEvidenceSchema,
  answer: routineDebugTextEvidenceSchema,
});
export type RoutineDebugApprovalItem = z.infer<typeof routineDebugApprovalItemSchema>;

export const routineDebugRequestItemSchema = z.object({
  id: z.string(),
  requestId: z.string(),
  mentionedUserId: z.string().nullable(),
  createdAt: z.string().datetime(),
  closedAt: z.string().datetime().nullable(),
});
export type RoutineDebugRequestItem = z.infer<typeof routineDebugRequestItemSchema>;

export const routineDebugSkillEventSchema = z.object({
  id: z.string(),
  hookName: z.string(),
  emittedAt: z.string().datetime(),
});
export type RoutineDebugSkillEvent = z.infer<typeof routineDebugSkillEventSchema>;

export const routineDebugSkillItemSchema = z.object({
  id: z.string(),
  skillId: z.string().nullable(),
  versionId: z.string().nullable(),
  userId: z.string().nullable(),
  status: z.string(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
  durationMs: z.number().int().nullable(),
  events: z.array(routineDebugSkillEventSchema),
  eventsTruncated: z.boolean(),
});
export type RoutineDebugSkillItem = z.infer<typeof routineDebugSkillItemSchema>;

export const routineDebugFeedbackItemSchema = z.object({
  id: z.string(),
  versionId: z.string().nullable(),
  userId: z.string().nullable(),
  reaction: routineDebugTextEvidenceSchema,
  note: routineDebugTextEvidenceSchema,
  source: z.string(),
  status: z.string(),
  createdAt: z.string().datetime(),
});
export type RoutineDebugFeedbackItem = z.infer<typeof routineDebugFeedbackItemSchema>;

const routineDebugAiCallSchema = z.object({
  id: z.string(),
  model: z.string(),
  occurredAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  outcome: z.string(),
  costUsd: z.number().nullable(),
});

export const routineDebugTimingSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_recorded') }),
  z.object({
    status: z.literal('available'),
    totalMs: z.number().int().nonnegative(),
    waitingToStartMs: z.number().int().nonnegative(),
    aiWorkMs: z.number().int().nonnegative(),
    approvalPendingOutsideAiMs: z.number().int().nonnegative(),
    otherUnmeasuredMs: z.number().int().nonnegative(),
    approvalPendingMs: z.number().int().nonnegative(),
    incompleteAiIntervals: z.number().int().nonnegative(),
  }),
]);
export type RoutineDebugTiming = z.infer<typeof routineDebugTimingSchema>;

const outputType = z.enum([
  'file_version',
  'kb_proposal',
  'outbound_action',
  'message_delivery',
  'reply',
  'source_status',
]);
const outputBase = { id: z.string().nullable(), recordedAt: z.string().datetime() };
const outputItem = z.discriminatedUnion('type', [
  z.object({
    ...outputBase,
    type: z.literal('file_version'),
    status: z.enum(['available', 'withheld']),
    fileId: z.string().nullable(),
    name: z.string().nullable(),
    mimeType: z.string().nullable(),
    version: z.number().int().nullable(),
    minorVersion: z.number().int().nullable(),
  }),
  z.object({
    ...outputBase,
    type: z.literal('kb_proposal'),
    status: z.string(),
    changeKind: z.string().nullable(),
    targetFileId: z.string().nullable(),
    proposedName: z.string().nullable(),
    decisionAt: z.string().datetime().nullable(),
  }),
  z.object({
    ...outputBase,
    type: z.literal('outbound_action'),
    kind: z.string(),
    status: z.string(),
    connectorKey: z.string(),
    confirmedAt: z.string().datetime().nullable(),
    sentAt: z.string().datetime().nullable(),
  }),
  z.object({
    ...outputBase,
    type: z.literal('message_delivery'),
    messageId: z.string().nullable(),
    provider: z.string(),
    status: z.string(),
    sentAt: z.string().datetime().nullable(),
  }),
  z.object({
    ...outputBase,
    type: z.literal('reply'),
    seq: z.number().int(),
    text: routineDebugTextEvidenceSchema,
  }),
  z.object({
    ...outputBase,
    type: z.literal('source_status'),
    status: z.string(),
    reportedAt: z.string().datetime(),
    summary: routineDebugTextEvidenceSchema,
    reason: routineDebugTextEvidenceSchema,
  }),
]);
export type RoutineDebugOutput = z.infer<typeof outputItem>;

const detailPageBase = {
  nextCursor: z.string().nullable(),
};
export const routineDebugRunDetailGroupPageSchema = z.discriminatedUnion('name', [
  z.object({
    name: z.literal('provenance'),
    items: z.array(routineDebugProvenanceItemSchema),
    ...detailPageBase,
  }),
  z.object({
    name: z.literal('approvals'),
    items: z.array(routineDebugApprovalItemSchema),
    ...detailPageBase,
  }),
  z.object({
    name: z.literal('requests'),
    items: z.array(routineDebugRequestItemSchema),
    ...detailPageBase,
  }),
  z.object({
    name: z.literal('skills'),
    items: z.array(routineDebugSkillItemSchema),
    ...detailPageBase,
  }),
  z.object({
    name: z.literal('feedback'),
    items: z.array(routineDebugFeedbackItemSchema),
    ...detailPageBase,
  }),
  z.object({
    name: z.literal('ai_calls'),
    items: z.array(routineDebugAiCallSchema),
    ...detailPageBase,
  }),
  z.object({ name: z.literal('outputs'), items: z.array(outputItem), ...detailPageBase }),
]);
export type RoutineDebugRunDetailGroupPage = z.infer<typeof routineDebugRunDetailGroupPageSchema>;

export const routineDebugRunDetailResponseSchema = z.object({
  routineId: z.string(),
  run: routineDebugRunRecordSchema,
  startingInput: routineDebugStartingInputSchema,
  timing: routineDebugTimingSchema.optional(),
  groups: z.array(routineDebugRunDetailGroupSchema),
  group: routineDebugRunDetailGroupPageSchema.nullable(),
});
export type RoutineDebugRunDetailResponse = z.infer<typeof routineDebugRunDetailResponseSchema>;

export const routineDebugRunDetailCursorSchema = z.object({
  v: z.literal(1),
  route: z.literal(ROUTINE_DEBUG_RUN_DETAIL_ROUTE),
  orgId: z.string().min(1),
  callerRunId: z.string().min(1),
  targetRunId: z.string().min(1),
  group: routineDebugRunDetailGroupSchema,
  at: z.string().datetime(),
  id: z.string().min(1),
  type: outputType.optional(),
});
export type RoutineDebugRunDetailCursor = z.infer<typeof routineDebugRunDetailCursorSchema>;

export const routineDebugToolCallSchema = z.object({
  name: z.string(),
  status: z.enum(['ok', 'denied', 'error', 'memory']),
  input: routineDebugTextEvidenceSchema,
  output: routineDebugTextEvidenceSchema,
});
export type RoutineDebugToolCall = z.infer<typeof routineDebugToolCallSchema>;

export const routineDebugConversationItemSchema = z.object({
  id: z.string(),
  seq: z.number().int(),
  createdAt: z.string().datetime(),
  authorKind: z.string(),
  authorUserId: z.string().nullable(),
  agentRunId: z.string().nullable(),
  isStartingMessage: z.boolean(),
  agentKind: z.enum(['READ', 'WROTE', 'ASK', 'INFO']).nullable(),
  text: routineDebugTextEvidenceSchema,
  toolCalls: z.array(routineDebugToolCallSchema),
  toolCallsTruncated: z.boolean(),
});
export type RoutineDebugConversationItem = z.infer<typeof routineDebugConversationItemSchema>;

export const routineDebugRunConversationResponseSchema = z.object({
  routineId: z.string(),
  runId: z.string(),
  items: z.array(routineDebugConversationItemSchema),
  nextCursor: z.string().nullable(),
});
export type RoutineDebugRunConversationResponse = z.infer<
  typeof routineDebugRunConversationResponseSchema
>;

export const routineDebugRunConversationCursorSchema = z.object({
  v: z.literal(1),
  route: z.literal(ROUTINE_DEBUG_RUN_CONVERSATION_ROUTE),
  orgId: z.string().min(1),
  callerRunId: z.string().min(1),
  targetRunId: z.string().min(1),
  seq: z.number().int().min(0),
  id: z.string().min(1),
});
export type RoutineDebugRunConversationCursor = z.infer<
  typeof routineDebugRunConversationCursorSchema
>;

function encodeCursor(cursor: object): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeCursor<T>(raw: string, schema: z.ZodType<T>): T | null {
  try {
    const padded = raw.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const parsed = schema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function encodeRoutineDebugRunListCursor(cursor: RoutineDebugRunListCursor): string {
  return encodeCursor(cursor);
}

export function decodeRoutineDebugRunListCursor(raw: string): RoutineDebugRunListCursor | null {
  return decodeCursor(raw, routineDebugRunListCursorSchema);
}

export function encodeRoutineDebugRunDetailCursor(cursor: RoutineDebugRunDetailCursor): string {
  return encodeCursor(cursor);
}

export function decodeRoutineDebugRunDetailCursor(raw: string): RoutineDebugRunDetailCursor | null {
  return decodeCursor(raw, routineDebugRunDetailCursorSchema);
}

export function encodeRoutineDebugRunConversationCursor(
  cursor: RoutineDebugRunConversationCursor,
): string {
  return encodeCursor(cursor);
}

export function decodeRoutineDebugRunConversationCursor(
  raw: string,
): RoutineDebugRunConversationCursor | null {
  return decodeCursor(raw, routineDebugRunConversationCursorSchema);
}

export const ROUTINE_DEBUG_CHECKS_ROUTE = 'GET /runs/:id/routine-debug/routines/:routineId/checks';
const sourceEvaluationOutcome = z.enum([
  'match',
  'non_match',
  'error',
  'unsupported',
  'superseded',
]);
const checkKind = z.enum(['source_evaluation', 'scheduled_occurrence']);
const checkOutcome = z.enum([...sourceEvaluationOutcome.options, 'started']);
export type RoutineDebugCheckKind = z.infer<typeof checkKind>;
export type RoutineDebugCheckOutcome = z.infer<typeof checkOutcome>;

const checkEvidence = {
  id: z.string(),
  triggerId: z.string(),
  recordedAt: z.string().datetime(),
  runLink: z.enum(['linked', 'not_linked', 'pruned', 'withheld']),
  runId: z.string().nullable(),
};

export const routineDebugCheckSchema = z.discriminatedUnion('kind', [
  z.object({
    ...checkEvidence,
    kind: z.literal('source_evaluation'),
    outcome: sourceEvaluationOutcome.nullable(),
    matched: z.boolean(),
    sourceDocumentId: z.string().nullable(),
    sourceRevision: z.string().nullable(),
    routineVersionId: z.string().nullable(),
    probability: z.number().nullable(),
    threshold: z.number().nullable(),
    model: z.string().nullable(),
    errorCode: z.string().nullable(),
    reason: routineDebugTextEvidenceSchema,
  }),
  z.object({
    ...checkEvidence,
    kind: z.literal('scheduled_occurrence'),
    outcome: z.literal('started'),
    occurrence: z.string().datetime(),
  }),
]);
export type RoutineDebugCheck = z.infer<typeof routineDebugCheckSchema>;

export const routineDebugChecksQuerySchema = routineDebugRunListQuerySchema
  .omit({ status: true })
  .extend({
    outcome: checkOutcome.optional(),
  });
export type RoutineDebugChecksQuery = z.infer<typeof routineDebugChecksQuerySchema>;

export const routineDebugChecksResponseSchema = z.object({
  routineId: z.string(),
  checks: z.array(routineDebugCheckSchema),
  nextCursor: z.string().nullable(),
});
export type RoutineDebugChecksResponse = z.infer<typeof routineDebugChecksResponseSchema>;

export const routineDebugChecksCursorSchema = z.object({
  v: z.literal(1),
  route: z.literal(ROUTINE_DEBUG_CHECKS_ROUTE),
  orgId: z.string().min(1),
  callerRunId: z.string().min(1),
  routineId: z.string().min(1),
  outcome: checkOutcome.nullable(),
  recordedAt: z.string().datetime(),
  id: z.string().min(1),
  kind: checkKind,
});
export type RoutineDebugChecksCursor = z.infer<typeof routineDebugChecksCursorSchema>;

export function encodeRoutineDebugChecksCursor(cursor: RoutineDebugChecksCursor): string {
  return encodeCursor(cursor);
}

export function decodeRoutineDebugChecksCursor(raw: string): RoutineDebugChecksCursor | null {
  return decodeCursor(raw, routineDebugChecksCursorSchema);
}

export const ROUTINE_DEBUG_FILE_TEXT_PAGE_LIMIT = 24_000;

export const routineDebugFileQuerySchema = z.object({
  offset: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()).optional(),
});

export const routineDebugFileResponseSchema = z.object({
  status: z.enum(['available', 'binary', 'withheld', 'not_recorded']),
  fileVersionId: z.string(),
  fileId: z.string().nullable(),
  name: z.string().nullable(),
  mimeType: z.string().nullable(),
  version: z.number().int().nullable(),
  minorVersion: z.number().int().nullable(),
  createdAt: z.string().datetime().nullable(),
  offset: z.number().int().nonnegative(),
  text: z.string().nullable(),
  nextOffset: z.number().int().nonnegative().nullable(),
});
export type RoutineDebugFileResponse = z.infer<typeof routineDebugFileResponseSchema>;

export const routineReplayModeSchema = z.enum(['read_only', 'ask_per_change']);
export type RoutineReplayMode = z.infer<typeof routineReplayModeSchema>;

export const routineReplayRequestSchema = z
  .strictObject({
    clientRequestId: z.string().trim().min(1).max(200),
    mode: routineReplayModeSchema.default('read_only'),
    reviewDestinationId: z
      .string()
      .min(1)
      .max(200)
      .describe('Knowledge-base id designated as the ask-approval destination.')
      .optional(),
  })
  .refine(
    (request) => request.reviewDestinationId === undefined || request.mode === 'ask_per_change',
  );

export const routineReplayConfirmationDecisionSchema = z.strictObject({
  confirmationId: z.string().min(1).max(200),
  decision: z.enum(['approve', 'reject']),
});
