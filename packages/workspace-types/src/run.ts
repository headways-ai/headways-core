import { z } from 'zod';

export const agentRunStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_input',
  'completed',
  'cancelled',
  'failed',
  'budget_exceeded',
]);
export type AgentRunStatus = z.infer<typeof agentRunStatusSchema>;

export const agentRunSchema = z.object({
  id: z.string(),
  workstreamId: z.string(),
  threadId: z.string(),
  status: agentRunStatusSchema,
  triggeringMessageId: z.string().nullable(),
  sandboxId: z.string().nullable(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  sourceDocumentId: z.string().nullable().optional(),
  sourceRevision: z.string().nullable().optional(),
  sourceRoutineVersionId: z.string().nullable().optional(),
  sourceProtocolVersion: z.number().int().nullable().optional(),
  sourceExecutionGeneration: z.number().int().nonnegative().optional(),
  sourceCapacityState: z.enum(['reserved', 'active', 'parked', 'stopping']).nullable().optional(),
  /** The latest status report the agent made for this source run. */
  sourceStatusReport: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type AgentRun = z.infer<typeof agentRunSchema>;
