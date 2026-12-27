import { z } from 'zod';

export const WEBHOOK_ORIGINS = [
  'api_triggered',
  'scheduled',
  'source_triggered',
  'user_initiated',
  'link_triggered',
] as const;
export type WebhookOrigin = (typeof WEBHOOK_ORIGINS)[number];
export const WebhookOriginSchema = z.enum(WEBHOOK_ORIGINS);

export const ApiTriggerSchema = z.object({
  apiKeyId: z.string().min(1),
  apiKeyPrefix: z.string().min(1).max(16),
  clientRequestId: z.string().min(1).max(128),
});
export type ApiTrigger = z.infer<typeof ApiTriggerSchema>;

export const MAX_TRIGGER_PAYLOAD_BYTES = 32 * 1024;

export const TriggerRunRequestSchema = z.object({
  payload: z.record(z.string(), z.unknown()).optional(),
});
export type TriggerRunRequest = z.infer<typeof TriggerRunRequestSchema>;

export const TriggerRunResponseSchema = z.object({
  runId: z.string(),
  status: z.string(),
});
export type TriggerRunResponse = z.infer<typeof TriggerRunResponseSchema>;

export const WebhookEventEnvelopeDataSchema = z.object({
  org_id: z.string(),
  run_id: z.string().optional(),
  routine_id: z.string().optional(),
  origin: WebhookOriginSchema.optional(),
  status: z.string().optional(),
  request_id: z.string().optional(),
  error_summary: z.string().max(500).optional(),
  message: z.string().optional(),
});
export type WebhookEventEnvelopeData = z.infer<typeof WebhookEventEnvelopeDataSchema>;

export const WebhookEventEnvelopeSchema = z.object({
  type: z.string(),
  timestamp: z.string(),
  data: WebhookEventEnvelopeDataSchema,
});
export type WebhookEventEnvelope = z.infer<typeof WebhookEventEnvelopeSchema>;