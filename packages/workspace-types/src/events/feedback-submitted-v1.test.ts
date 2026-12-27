import { describe, expect, it } from 'vitest';
import {
  FEEDBACK_SUBMITTED_FORBIDDEN_FIELDS,
  FEEDBACK_SUBMITTED_V1_API_VERSION,
  FEEDBACK_SUBMITTED_V1_KIND,
  feedbackSubmittedV1Schema,
} from './feedback-submitted-v1.js';

const event = {
  apiVersion: FEEDBACK_SUBMITTED_V1_API_VERSION,
  kind: FEEDBACK_SUBMITTED_V1_KIND,
  eventId: 'event-1',
  feedbackId: 'feedback-1',
  organizationId: 'org-1',
  category: 'bug',
  priority: 'normal',
  subject: 'The export button does nothing',
  submittedAt: '2026-12-26T00:00:00.000Z',
  occurredAt: '2026-12-26T00:00:01.000Z',
};

describe('FeedbackSubmittedV1 metadata event', () => {
  it('accepts only the versioned metadata envelope', () => {
    expect(feedbackSubmittedV1Schema.parse(event)).toEqual(event);
    expect(
      feedbackSubmittedV1Schema.safeParse({ ...event, apiVersion: 'events.headways.dev/v2' })
        .success,
    ).toBe(false);
    expect(feedbackSubmittedV1Schema.safeParse({ ...event, priority: 'critical' }).success).toBe(
      false,
    );
  });

  it('rejects all customer content, attribution, attachment, and triage-note fields', () => {
    for (const field of FEEDBACK_SUBMITTED_FORBIDDEN_FIELDS) {
      const result = feedbackSubmittedV1Schema.safeParse({
        ...event,
        [field]: 'must not be copied',
      });
      expect(result.success, field).toBe(false);
    }
    expect(feedbackSubmittedV1Schema.safeParse({ ...event, message: 'private text' }).success).toBe(
      false,
    );
  });

  it('bounds the subject and requires a stable event identity', () => {
    expect(
      feedbackSubmittedV1Schema.safeParse({ ...event, subject: 'x'.repeat(161) }).success,
    ).toBe(false);
    expect(feedbackSubmittedV1Schema.safeParse({ ...event, eventId: '' }).success).toBe(false);
  });
});
