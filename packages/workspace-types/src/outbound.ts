import { z } from 'zod';

// Canonical `OutboundActionStatus` — matches `packages/db` `OutboundActionStatus`
// (T339; the prior `pending|drift_detected` values diverged from the DB enum).
export const outboundActionStatusSchema = z.enum([
  'drafted',
  'confirmed',
  'sent',
  'cancelled',
  'blocked',
  'failed',
]);
export type OutboundActionStatus = z.infer<typeof outboundActionStatusSchema>;

// Matches `packages/db` `OutboundActionKind` (incl. the T338 `generic` kind).
export const outboundActionKindSchema = z.enum([
  'gmail_send',
  'outlook_send',
  'slack_post',
  'notion_create',
  'notion_update',
  'confluence_create',
  'confluence_update',
  'google_drive_create',
  'google_drive_update',
  'generic',
]);
export type OutboundActionKind = z.infer<typeof outboundActionKindSchema>;

export const outboundActionSchema = z.object({
  id: z.string(),
  workstreamId: z.string(),
  threadId: z.string(),
  agentRunId: z.string().nullable(),
  connectionId: z.string(),
  kind: outboundActionKindSchema,
  status: outboundActionStatusSchema,
  payload: z.unknown(),
  lastKnownExternalEtag: z.string().nullable(),
  driftDetected: z.boolean(),
  sendError: z.string().nullable(),
  gatewayRequestId: z.string().nullable(),
  createdAt: z.string().datetime(),
  sentAt: z.string().datetime().nullable(),
});
export type OutboundAction = z.infer<typeof outboundActionSchema>;
