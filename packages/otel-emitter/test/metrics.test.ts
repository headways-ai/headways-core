import { expect, it } from 'vitest';
import { aggregateMetrics, metricsPayload } from '../src/index.js';

it('aggregates counters, durations, and errors per interval', () => {
  const payload = metricsPayload(
    'org',
    aggregateMetrics([
      { kind: 'conversation' },
      { kind: 'conversation' },
      { kind: 'run', durationMs: 10 },
      { kind: 'run', durationMs: 20 },
      { kind: 'error', errorCode: 'run.failed' },
    ]),
  );
  expect(payload).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'headways.conversation.count', value: 2 }),
      expect.objectContaining({ name: 'headways.run.duration', values: [10, 20] }),
      expect.objectContaining({ name: 'headways.run.errors', value: 1 }),
    ]),
  );
});
