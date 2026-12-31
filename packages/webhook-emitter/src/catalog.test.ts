import { describe, expect, it } from 'vitest';
import { mapAuditToEvent, deriveOrigin, endpointMatches } from './catalog.js';

const base = {
  orgId: 'org_1',
  runId: 'run_1',
  routineId: 'routine_1',
  kind: 'user_initiated',
  eventTriggerId: null,
  apiTrigger: null,
};

describe('audit-action → webhook event catalog', () => {
  it('maps the run lifecycle + budget_exceeded fold + awaiting_input', () => {
    expect(mapAuditToEvent('run.started', base)).toMatchObject({
      type: 'run.started',
      status: 'running',
    });
    expect(mapAuditToEvent('run.awaiting_input', base)).toMatchObject({
      type: 'run.awaiting_input',
      status: 'awaiting_input',
    });
    expect(mapAuditToEvent('run.completed', base)).toMatchObject({
      type: 'run.completed',
      status: 'completed',
    });
    expect(mapAuditToEvent('run.failed', base)).toMatchObject({
      type: 'run.failed',
      status: 'failed',
    });
    expect(mapAuditToEvent('run.budget_exceeded', base)).toMatchObject({
      type: 'run.failed',
      status: 'budget_exceeded',
    });
    expect(mapAuditToEvent('run.cancelled', base)).toMatchObject({
      type: 'run.cancelled',
      status: 'cancelled',
    });
    expect(mapAuditToEvent('run.queued', base)).toBeNull();
  });
});

describe('origin derivation', () => {
  it('kind api_triggered → api_triggered', () => {
    expect(deriveOrigin({ ...base, kind: 'api_triggered' })).toBe('api_triggered');
  });
  it('event_initiated + eventTriggerId → scheduled', () => {
    expect(deriveOrigin({ ...base, kind: 'event_initiated', eventTriggerId: 'et_1' })).toBe(
      'scheduled',
    );
  });
  it('event_initiated + sourceDocumentId → source_triggered', () => {
    expect(
      deriveOrigin({
        ...base,
        kind: 'event_initiated',
        eventTriggerId: 'et_1',
        sourceDocumentId: 'src_1',
      }),
    ).toBe('source_triggered');
  });
  it('event_initiated without eventTriggerId → user_initiated', () => {
    expect(deriveOrigin({ ...base, kind: 'event_initiated', eventTriggerId: null })).toBe(
      'user_initiated',
    );
  });
  it('user_initiated → user_initiated', () => {
    expect(deriveOrigin({ ...base, kind: 'user_initiated' })).toBe('user_initiated');
  });
  it('link_triggered → link_triggered', () => {
    expect(deriveOrigin({ ...base, kind: 'link_triggered' })).toBe('link_triggered');
  });
});

describe('endpoint filter match', () => {
  const endpoint = (eventTypes: string[], originFilters: string[]) => ({
    eventTypes,
    originFilters,
  });

  it('matches on event type AND origin', () => {
    const ep = endpoint(['run.completed'], ['api_triggered']);
    expect(endpointMatches(ep, 'run.completed', 'api_triggered')).toBe(true);
    expect(endpointMatches(ep, 'run.completed', 'scheduled')).toBe(false);
    expect(endpointMatches(ep, 'run.failed', 'api_triggered')).toBe(false);
  });

  it('empty originFilters means all origins', () => {
    const ep = endpoint(['run.completed'], []);
    expect(endpointMatches(ep, 'run.completed', 'link_triggered')).toBe(true);
    expect(endpointMatches(ep, 'run.completed', 'user_initiated')).toBe(true);
  });
});
