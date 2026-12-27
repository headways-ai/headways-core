export type MetricAggregate = {
  conversationCount: number;
  runDurationMs: number[];
  runErrors: Record<string, number>;
};

export function aggregateMetrics(
  events: Array<{
    kind: 'conversation' | 'run' | 'error';
    durationMs?: number;
    errorCode?: string;
  }>,
): MetricAggregate {
  const result: MetricAggregate = { conversationCount: 0, runDurationMs: [], runErrors: {} };
  for (const event of events) {
    if (event.kind === 'conversation') result.conversationCount += 1;
    if (event.kind === 'run' && event.durationMs !== undefined)
      result.runDurationMs.push(event.durationMs);
    if (event.kind === 'error') {
      const code = event.errorCode ?? 'unknown';
      result.runErrors[code] = (result.runErrors[code] ?? 0) + 1;
    }
  }
  return result;
}

export function metricsPayload(orgId: string, aggregate: MetricAggregate) {
  return [
    {
      name: 'headways.conversation.count',
      type: 'counter',
      value: aggregate.conversationCount,
      attributes: { 'headways.org.id': orgId },
    },
    {
      name: 'headways.run.duration',
      type: 'histogram',
      values: aggregate.runDurationMs,
      unit: 'ms',
      attributes: { 'headways.org.id': orgId, status: 'completed' },
    },
    ...Object.entries(aggregate.runErrors).map(([errorCode, value]) => ({
      name: 'headways.run.errors',
      type: 'counter',
      value,
      attributes: { 'headways.org.id': orgId, error_code: errorCode },
    })),
  ];
}
