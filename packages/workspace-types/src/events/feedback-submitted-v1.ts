import { z } from 'zod';

export const FEEDBACK_SUBMITTED_V1_API_VERSION = 'events.headways.dev/v1' as const;
export const FEEDBACK_SUBMITTED_V1_KIND = 'FeedbackSubmittedV1' as const;
export const FEEDBACK_SUBMITTED_SUBJECT_MAX_LENGTH = 160;

export const feedbackSubmittedV1Schema = z
  .object({
    apiVersion: z.literal(FEEDBACK_SUBMITTED_V1_API_VERSION),
    kind: z.literal(FEEDBACK_SUBMITTED_V1_KIND),
    eventId: z.string().min(1).max(200),
    feedbackId: z.string().min(1).max(200),
    organizationId: z.string().min(1).max(200),
    category: z.enum(['bug', 'idea', 'other']),
    priority: z.enum(['low', 'normal', 'urgent']),
    subject: z.string().trim().min(1).max(FEEDBACK_SUBMITTED_SUBJECT_MAX_LENGTH),
    submittedAt: z.string().datetime(),
    occurredAt: z.string().datetime(),
  })
  .strict();

export type FeedbackSubmittedV1 = z.infer<typeof feedbackSubmittedV1Schema>;

export const FEEDBACK_SUBMITTED_FORBIDDEN_FIELDS = [
  'message',
  'pageUrl',
  'userAgent',
  'userId',
  'userEmail',
  'imageCount',
  'videoCount',
  'attachments',
  'internalNotes',
  'claimedBy',
  'claimedById',
] as const;
