import { describe, expect, it } from 'vitest';
import {
  OTEL_EVENT_KEYS,
  applyContentInclusion,
  classifyDeliveryError,
  mapChangeAudit,
  mapConversationAudit,
  mapConversationSpan,
  aggregateMetrics,
  metricsPayload,
  nextAttemptAt,
  resourceAttributes,
  shouldDrop,
} from '../src/index.js';

describe('OTEL registry and mappings', () => {
  it('contains the selectable v1 categories and defaults', () => {
    expect(OTEL_EVENT_KEYS.has('run.started')).toBe(true);
    expect(OTEL_EVENT_KEYS.has('metrics')).toBe(true);
    expect(OTEL_EVENT_KEYS.has('content_logs')).toBe(true);
  });

  it('strips content at the mapping boundary', () => {
    expect(
      applyContentInclusion({ content: 'secret', toolInput: 'secret', id: '1' }, 'METADATA_ONLY'),
    ).toEqual({ id: '1' });
  });

  it('maps conversation and change events with org and audit identity', () => {
    const audit = {
      id: 'evt',
      action: 'run.completed',
      orgId: 'org',
      createdAt: '2026-01-01T00:00:00Z',
      targetRef: { runId: 'run', threadId: 'thread' },
      actorUserId: 'user',
    };
    expect(mapConversationAudit(audit).attributes['headways.org.id']).toBe('org');
    expect(
      mapChangeAudit({ ...audit, action: 'kb.updated', targetRef: { type: 'kb', id: 'kb1' } })
        .attributes['headways.target.id'],
    ).toBe('kb1');
  });

  it('emits one terminal run span using the recorded start time', () => {
    expect(
      mapConversationSpan({
        id: 'evt',
        action: 'run.started',
        orgId: 'org',
        createdAt: '2026-01-01T00:00:00Z',
        targetRef: { runId: 'run' },
      }),
    ).toBeNull();
    expect(
      mapConversationSpan({
        id: 'evt',
        action: 'run.completed',
        orgId: 'org',
        createdAt: '2026-01-01T00:00:10Z',
        targetRef: { runId: 'run' },
        metadata: { startedAt: '2026-01-01T00:00:00Z' },
      }),
    ).toMatchObject({ startTime: '2026-01-01T00:00:00.000Z', endTime: '2026-01-01T00:00:10.000Z' });
  });
});

describe('delivery policy', () => {
  it('separates outage from payload retries', () => {
    expect(classifyDeliveryError(new Error('connect ECONNREFUSED'))).toBe('OUTAGE');
    expect(classifyDeliveryError(Object.assign(new Error('server'), { status: 500 }))).toBe(
      'RETRYABLE',
    );
    expect(classifyDeliveryError(Object.assign(new Error('unauthorized'), { status: 401 }))).toBe(
      'CONFIG',
    );
    expect(shouldDrop(5, 'RETRYABLE')).toBe(true);
    expect(shouldDrop(5, 'OUTAGE')).toBe(false);
    expect(nextAttemptAt(new Date(0), 1, 'OUTAGE').getTime()).toBe(60_000);
  });
});

it('builds unambiguous resource identity for shared endpoints', () => {
  expect(
    resourceAttributes({ organizationId: 'org-a', environment: 'test', version: 'v1' }),
  ).toEqual({
    'service.name': 'headways',
    'service.namespace': 'test',
    'service.version': 'v1',
    'headways.org.id': 'org-a',
  });
});

it('aggregates subscribed operational metrics with delta values', () => {
  const metrics = metricsPayload(
    'org-a',
    aggregateMetrics([
      { kind: 'conversation' },
      { kind: 'run', durationMs: 12 },
      { kind: 'error', errorCode: 'run.failed' },
    ]),
  );
  expect(metrics[0]).toMatchObject({ name: 'headways.conversation.count', value: 1 });
  expect(metrics[1]).toMatchObject({ name: 'headways.run.duration', values: [12] });
  expect(metrics[2]).toMatchObject({ name: 'headways.run.errors', value: 1 });
});
