import { z } from 'zod';

// T339: validate the cron expression shape (5 or 6 whitespace-separated fields)
// instead of accepting any string.
const cronSchema = z.string().refine((s) => {
  const fields = s.trim().split(/\s+/);
  return fields.length === 5 || fields.length === 6;
}, 'cron must have 5 or 6 whitespace-separated fields');

export const eventTriggerSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('connector'), connectorKey: z.string(), connectionId: z.string() }),
  z.object({
    kind: z.literal('workspace'),
    refType: z.enum(['file', 'folder']),
    refId: z.string(),
  }),
  z.object({ kind: z.literal('schedule'), cron: cronSchema }),
  z.object({
    kind: z.literal('synced_source'),
    pipelineIds: z.array(z.string().min(1)).min(1).max(100),
  }),
]);
export type EventTriggerSource = z.infer<typeof eventTriggerSourceSchema>;

export const eventTriggerFilterSchema = z.record(z.string(), z.unknown());
export type EventTriggerFilter = z.infer<typeof eventTriggerFilterSchema>;

export const eventTriggerActionSchema = z.discriminatedUnion('kind', [
  // Routine-backed triggers materialize `start_run` without ids; their run is
  // created on fire. Legacy standalone triggers may still name a target.
  z.object({
    kind: z.literal('start_run'),
    workstreamId: z.string().optional(),
    threadId: z.string().optional(),
  }),
  z.object({ kind: z.literal('notify'), userId: z.string() }),
]);
export type EventTriggerAction = z.infer<typeof eventTriggerActionSchema>;

export const eventTriggerSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  ownerId: z.string(),
  source: eventTriggerSourceSchema,
  filter: eventTriggerFilterSchema,
  action: eventTriggerActionSchema,
  enabled: z.boolean(),
});
export type EventTrigger = z.infer<typeof eventTriggerSchema>;
