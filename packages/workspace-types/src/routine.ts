import { z } from 'zod';
import {
  sourceCompletionCriteriaSchema,
  sourceWatchersSchema,
  type SourceFilter,
  type SourceWatcher,
} from './source-routing.js';

/**
 * Routine: a saved, recurring agent workstream. Richer than the underlying
 * EventTrigger — it carries the instruction the agent follows each run, the
 * skills it may invoke, the connectors it may use (with a per-connector
 * permission level), and an execution/approval mode. These schemas are the
 * shared contract between apps/api (CRUD), apps/web (forms), and apps/worker
 * (dispatch).
 */

export const routineExecutionModeSchema = z.enum([
  'ask_per_change',
  'autonomous',
  'read_only',
  'per_connector',
]);
export type RoutineExecutionMode = z.infer<typeof routineExecutionModeSchema>;

export const routineConnectorPermissionSchema = z.enum([
  'read_only',
  'requires_approval',
  'always_allowed',
]);
export type RoutineConnectorPermission = z.infer<typeof routineConnectorPermissionSchema>;

export const routineApprovalChannelSchema = z.enum(['slack_dm', 'workstream_workspace']);
export type RoutineApprovalChannel = z.infer<typeof routineApprovalChannelSchema>;

/**
 * A routine version's stored config — the shape a review diffs and a publish
 * materializes. Empty `cron` means "no schedule".
 */
export type RoutineSnapshot = {
  name: string;
  description: string;
  instruction: string;
  systemInstruction: string;
  waitForUserIntro: string;
  fireMode: 'autonomous' | 'waitForUser';
  executionMode: RoutineExecutionMode;
  approvalChannel: string;
  cron: string;
  timezone: string;
  skills: { skillId: string; isPrimary: boolean; versionPin: string | null }[];
  connectors: { connectorKey: string; permission: RoutineConnectorPermission }[];
  /**
   * Exact connection IDs this routine's runs may use (feature 025).
   *
   * The connector list above says *which connector types* are allowed; this says
   * *which specific connection* may be exercised — a person can hold several
   * connections to the same provider, and an Organization run must not choose
   * between them.
   *
   * Three states, and the difference matters:
   *   - absent  → legacy routine; fall back to the connector-key policy above
   *   - `[]`    → explicitly no connector access
   *   - `[id…]` → exactly these connections, as a ceiling
   *
   * Editing this affects newly admitted runs only; an in-flight run keeps the
   * selection it started with.
   */
  connectionIds?: string[];
  knowledgeBases: { knowledgeBaseId: string; scopeFolderId: string | null }[];
  /** @deprecated read-only compatibility for pre-multi-watcher snapshots. */
  sourceFilter?: SourceFilter | null;
  sourceFilters?: SourceWatcher[] | null;
  completionCriteria?: string;
};

const cronSchema = z.string().refine((s) => {
  const fields = s.trim().split(/\s+/);
  return fields.length === 5 || fields.length === 6;
}, 'cron must have 5 or 6 whitespace-separated fields');

/** A schedule trigger on a routine (the only trigger kind buildable via the UI today). */
export const routineScheduleTriggerSchema = z.object({
  id: z.string().optional(),
  // Optional on input: writers send `{ cron, timezone }` and `kind` is the
  // discriminator this schema adds, not something a caller has to restate.
  kind: z.literal('schedule').default('schedule'),
  cron: cronSchema,
  timezone: z.string().default('UTC'),
  enabled: z.boolean().default(true),
});
export type RoutineScheduleTrigger = z.infer<typeof routineScheduleTriggerSchema>;

export const routineSkillInputSchema = z.object({
  skillId: z.string(),
  versionPin: z.string().nullable().optional(),
  isPrimary: z.boolean().default(false),
  position: z.number().int().min(0).default(0),
});
export type RoutineSkillInput = z.infer<typeof routineSkillInputSchema>;

export const routineConnectorInputSchema = z.object({
  connectorKey: z.string(),
  permission: routineConnectorPermissionSchema.default('requires_approval'),
});
export type RoutineConnectorInput = z.infer<typeof routineConnectorInputSchema>;

export const routineKnowledgeBaseInputSchema = z.object({
  knowledgeBaseId: z.string(),
  scopeFolderId: z.string().nullable().optional(),
});
export type RoutineKnowledgeBaseInput = z.infer<typeof routineKnowledgeBaseInputSchema>;

export const routineFireModeSchema = z.enum(['autonomous', 'waitForUser']);
export type RoutineFireMode = z.infer<typeof routineFireModeSchema>;

// Base object schema (no refine) — used by both create and update.
const routineBaseSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  instruction: z.string().optional(),
  systemInstruction: z.string().optional(),
  waitForUserIntro: z.string().optional(),
  fireMode: routineFireModeSchema.optional(),
  executionMode: routineExecutionModeSchema.optional(),
  approvalChannel: routineApprovalChannelSchema.optional(),
  schedule: routineScheduleTriggerSchema.optional(),
  skills: z.array(routineSkillInputSchema).optional(),
  connectors: z.array(routineConnectorInputSchema).optional(),
  knowledgeBases: z.array(routineKnowledgeBaseInputSchema).optional(),
  sourceFilters: sourceWatchersSchema.optional(),
  completionCriteria: sourceCompletionCriteriaSchema.optional(),
  clientRequestId: z.string().optional(),
  /** Absent means publish; "save as draft" sends false. */
  publish: z.boolean().optional(),
});

export const ROUTINE_FIRE_MODE_INVARIANT_MESSAGE =
  'autonomous mode requires a non-empty instruction; waitForUser mode requires an empty instruction and a non-empty waitForUserIntro';

/** Shared by the create schema's refine and by the update route, which must
 *  re-check this against the merged (existing + patch) state — a `.partial()`
 *  update body alone doesn't carry enough fields to judge it. */
export function routineFireModeInvariantHolds(data: {
  fireMode?: RoutineFireMode;
  instruction?: string;
  waitForUserIntro?: string;
}): boolean {
  const mode = data.fireMode ?? 'autonomous';
  if (mode === 'autonomous') {
    return !data.instruction || data.instruction.trim().length > 0;
  }
  // waitForUser: instruction must be empty, waitForUserIntro required
  const instrEmpty = !data.instruction || data.instruction.trim().length === 0;
  const introPresent = !!data.waitForUserIntro && data.waitForUserIntro.trim().length > 0;
  return instrEmpty && introPresent;
}

export const routineCreateSchema = routineBaseSchema.refine(routineFireModeInvariantHolds, {
  message: ROUTINE_FIRE_MODE_INVARIANT_MESSAGE,
});
export type RoutineCreate = z.infer<typeof routineCreateSchema>;

export const routineUpdateSchema = routineBaseSchema.partial().omit({ clientRequestId: true });
export type RoutineUpdate = z.infer<typeof routineUpdateSchema>;
