import { z } from 'zod';

// Why a workstream currently needs the user's attention. Empty => nothing needed.
// Derived from live runtime signals and cached on the row (see packages/db
// recomputeWorkstreamActionState). Mirrors the WorkstreamActionType db enum.
export const workstreamActionTypeSchema = z.enum([
  'review_required',
  'open_question',
  'run_failed',
]);
export type WorkstreamActionType = z.infer<typeof workstreamActionTypeSchema>;

// D3: what a workstream acts on (skill/routine/connector/org_setting), or null
// for a plain output/conversation workstream. Orthogonal to `kind`.
export const workstreamSubjectKindSchema = z.enum([
  'skill',
  'routine',
  'connector',
  'org_setting',
]);
export type WorkstreamSubjectKind = z.infer<typeof workstreamSubjectKindSchema>;

// A Workstream has no `status` enum in the canonical model — completion/archival
// is a nullable timestamp (`archivedAt`). `goal` (not `title`) +
// `ownerUserId` (not `ownerId`) match `packages/db` + the web mirror.
// NOTE (D1): `actionTypes`/`actionNeededAt` will become the CALLER's own action
// state (from WorkstreamActionState) rather than a workstream-global value —
// same field names, per-caller semantics — when the per-user recompute lands.
export const workstreamSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  ownerUserId: z.string(),
  goal: z.string(),
  archivedAt: z.string().datetime().nullable(),
  actionTypes: z.array(workstreamActionTypeSchema).default([]),
  actionNeededAt: z.string().datetime().nullable().default(null),
  subjectKind: workstreamSubjectKindSchema.nullable().default(null),
  subjectId: z.string().nullable().default(null),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Workstream = z.infer<typeof workstreamSchema>;

export const workstreamScopeSchema = z.object({
  id: z.string(),
  workstreamId: z.string(),
  refKind: z.enum(['file', 'folder']),
  refId: z.string(),
});
export type WorkstreamScope = z.infer<typeof workstreamScopeSchema>;

// Canonical `CollaboratorRole` — matches `packages/db` (`owner|contributor|
// reviewer`). The prior `editor|viewer` values were a divergence trap.
export const collaboratorRoleSchema = z.enum(['owner', 'contributor', 'reviewer']);
export type CollaboratorRole = z.infer<typeof collaboratorRoleSchema>;

export const workstreamCollaboratorSchema = z.object({
  id: z.string(),
  workstreamId: z.string(),
  userId: z.string(),
  role: collaboratorRoleSchema,
});
export type WorkstreamCollaborator = z.infer<typeof workstreamCollaboratorSchema>;
