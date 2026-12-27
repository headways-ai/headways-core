import { createHash } from 'node:crypto';
import protobuf from 'protobufjs';

export type OtelResource = Record<string, string>;

export type OtlpLog = {
  timeUnixNano: string;
  severityText: string;
  body: string;
  attributes: Record<string, string>;
  traceId?: string;
  spanId?: string;
};

const SEVERITY_NUMBERS: Record<string, number> = {
  TRACE: 1,
  DEBUG: 5,
  INFO: 9,
  WARN: 13,
  ERROR: 17,
  FATAL: 21,
};

function severityNumber(severityText: string): number {
  const base = severityText.toUpperCase().split(/[^A-Z]/)[0] ?? '';
  return SEVERITY_NUMBERS[base] ?? SEVERITY_NUMBERS.INFO!;
}

export type OtlpEnvelope = {
  resourceLogs?: Array<{
    resource: ResourceJson;
    scopeLogs: Array<{ scope: ScopeJson; logRecords: LogJson[] }>;
  }>;
  resourceSpans?: Array<{
    resource: ResourceJson;
    scopeSpans: Array<{ scope: ScopeJson; spans: SpanJson[] }>;
  }>;
  resourceMetrics?: Array<{
    resource: ResourceJson;
    scopeMetrics: Array<{ scope: ScopeJson; metrics: MetricJson[] }>;
  }>;
};

type ScopeJson = { name: string; version: string };
type ResourceJson = { attributes: Array<{ key: string; value: { stringValue: string } }> };
type LogJson = Omit<OtlpLog, 'body' | 'attributes'> & {
  body: { stringValue: string };
  attributes: Array<{ key: string; value: { stringValue: string } }>;
};
type SpanJson = Record<string, unknown>;
type MetricJson = Record<string, unknown>;

const scope: ScopeJson = { name: 'headways.otel', version: '1.0.0' };

function hexId(value: unknown, bytes: number): string {
  const text = String(value ?? '');
  if (new RegExp(`^[0-9a-f]{${bytes * 2}}$`, 'i').test(text)) return text.toLowerCase();
  return createHash('sha256')
    .update(text)
    .digest('hex')
    .slice(0, bytes * 2);
}

function nano(value: unknown): string {
  const date = new Date(String(value));
  return String(Number.isNaN(date.getTime()) ? Date.now() * 1_000_000 : date.getTime() * 1_000_000);
}

function resourceJson(resource: OtelResource): ResourceJson {
  return {
    attributes: Object.entries(resource).map(([key, value]) => ({
      key,
      value: { stringValue: value },
    })),
  };
}

function attributesJson(attributes: Record<string, string>) {
  return Object.entries(attributes).map(([key, value]) => ({ key, value: { stringValue: value } }));
}

export function traceEnvelope(resource: OtelResource, spans: unknown[]): OtlpEnvelope {
  return {
    resourceSpans: [
      {
        resource: resourceJson(resource),
        scopeSpans: [
          {
            scope,
            spans: (spans as Array<Record<string, unknown>>).map((span) => ({
              traceId: hexId(span.traceId, 16),
              spanId: hexId(span.spanId, 8),
              parentSpanId: span.parentSpanId ? hexId(span.parentSpanId, 8) : undefined,
              name: String(span.name ?? 'headways'),
              kind: 'SPAN_KIND_INTERNAL',
              startTimeUnixNano: nano(span.startTime),
              endTimeUnixNano: nano(span.endTime),
              attributes: attributesJson((span.attributes ?? {}) as Record<string, string>),
              status: { code: span.status === 'ERROR' ? 'STATUS_CODE_ERROR' : 'STATUS_CODE_OK' },
            })),
          },
        ],
      },
    ],
  };
}

export function metricEnvelope(resource: OtelResource, metrics: unknown[]): OtlpEnvelope {
  const timeUnixNano = String(Date.now() * 1_000_000);
  return {
    resourceMetrics: [
      {
        resource: resourceJson(resource),
        scopeMetrics: [
          {
            scope,
            metrics: (metrics as Array<Record<string, unknown>>).map((metric) => {
              const attributes = attributesJson(
                (metric.attributes ?? {}) as Record<string, string>,
              );
              if (metric.type === 'histogram') {
                const values = (metric.values as number[] | undefined) ?? [];
                return {
                  name: String(metric.name),
                  unit: String(metric.unit ?? ''),
                  histogram: {
                    aggregationTemporality: 'AGGREGATION_TEMPORALITY_DELTA',
                    dataPoints: [
                      {
                        startTimeUnixNano: timeUnixNano,
                        timeUnixNano,
                        attributes,
                        count: String(values.length),
                        sum: values.reduce((a, b) => a + b, 0),
                      },
                    ],
                  },
                };
              }
              return {
                name: String(metric.name),
                sum: {
                  aggregationTemporality: 'AGGREGATION_TEMPORALITY_DELTA',
                  isMonotonic: true,
                  dataPoints: [
                    {
                      startTimeUnixNano: timeUnixNano,
                      timeUnixNano,
                      attributes,
                      asInt: Number(metric.value ?? 0),
                    },
                  ],
                },
              };
            }),
          },
        ],
      },
    ],
  };
}

export function resourceAttributes(input: {
  organizationId: string;
  environment?: string;
  version?: string;
}): OtelResource {
  return {
    'service.name': 'headways',
    'service.namespace': input.environment ?? process.env.NODE_ENV ?? 'development',
    'service.version': input.version ?? process.env.APP_VERSION ?? 'unknown',
    'headways.org.id': input.organizationId,
  };
}

export function encodeJson(envelope: OtlpEnvelope): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(envelope));
}

const proto = protobuf.Root.fromJSON({
  nested: {
    AnyValue: { fields: { stringValue: { type: 'string', id: 1 } } },
    KeyValue: {
      fields: {
        key: { type: 'string', id: 1 },
        value: { type: 'AnyValue', id: 2 },
      },
    },
    Resource: { fields: { attributes: { rule: 'repeated', type: 'KeyValue', id: 1 } } },
    InstrumentationScope: {
      fields: {
        name: { type: 'string', id: 1 },
        version: { type: 'string', id: 2 },
      },
    },
    Status: { fields: { code: { type: 'int32', id: 1 } } },
    LogRecord: {
      fields: {
        timeUnixNano: { type: 'fixed64', id: 1 },
        severityNumber: { type: 'int32', id: 2 },
        severityText: { type: 'string', id: 3 },
        body: { type: 'AnyValue', id: 5 },
        attributes: { rule: 'repeated', type: 'KeyValue', id: 6 },
        traceId: { type: 'bytes', id: 9 },
        spanId: { type: 'bytes', id: 10 },
        observedTimeUnixNano: { type: 'fixed64', id: 11 },
      },
    },
    ScopeLogs: {
      fields: {
        scope: { type: 'InstrumentationScope', id: 1 },
        logRecords: { rule: 'repeated', type: 'LogRecord', id: 2 },
      },
    },
    ResourceLogs: {
      fields: {
        resource: { type: 'Resource', id: 1 },
        scopeLogs: { rule: 'repeated', type: 'ScopeLogs', id: 2 },
      },
    },
    ExportLogsServiceRequest: {
      fields: { resourceLogs: { rule: 'repeated', type: 'ResourceLogs', id: 1 } },
    },
    Span: {
      fields: {
        traceId: { type: 'bytes', id: 1 },
        spanId: { type: 'bytes', id: 2 },
        parentSpanId: { type: 'bytes', id: 4 },
        name: { type: 'string', id: 5 },
        startTimeUnixNano: { type: 'fixed64', id: 7 },
        endTimeUnixNano: { type: 'fixed64', id: 8 },
        attributes: { rule: 'repeated', type: 'KeyValue', id: 9 },
        status: { type: 'Status', id: 15 },
      },
    },
    ScopeSpans: {
      fields: {
        scope: { type: 'InstrumentationScope', id: 1 },
        spans: { rule: 'repeated', type: 'Span', id: 2 },
      },
    },
    ResourceSpans: {
      fields: {
        resource: { type: 'Resource', id: 1 },
        scopeSpans: { rule: 'repeated', type: 'ScopeSpans', id: 2 },
      },
    },
    ExportTraceServiceRequest: {
      fields: { resourceSpans: { rule: 'repeated', type: 'ResourceSpans', id: 1 } },
    },
    NumberDataPoint: {
      fields: {
        startTimeUnixNano: { type: 'fixed64', id: 2 },
        timeUnixNano: { type: 'fixed64', id: 3 },
        asInt: { type: 'sfixed64', id: 6 },
        attributes: { rule: 'repeated', type: 'KeyValue', id: 7 },
      },
    },
    HistogramDataPoint: {
      fields: {
        startTimeUnixNano: { type: 'fixed64', id: 2 },
        timeUnixNano: { type: 'fixed64', id: 3 },
        count: { type: 'fixed64', id: 4 },
        sum: { type: 'double', id: 5 },
        attributes: { rule: 'repeated', type: 'KeyValue', id: 9 },
      },
    },
    Sum: {
      fields: {
        dataPoints: { rule: 'repeated', type: 'NumberDataPoint', id: 1 },
        aggregationTemporality: { type: 'int32', id: 2 },
        isMonotonic: { type: 'bool', id: 3 },
      },
    },
    Histogram: {
      fields: {
        dataPoints: { rule: 'repeated', type: 'HistogramDataPoint', id: 1 },
        aggregationTemporality: { type: 'int32', id: 2 },
      },
    },
    Metric: {
      fields: {
        name: { type: 'string', id: 1 },
        unit: { type: 'string', id: 3 },
        sum: { type: 'Sum', id: 7 },
        histogram: { type: 'Histogram', id: 9 },
      },
    },
    ScopeMetrics: {
      fields: {
        scope: { type: 'InstrumentationScope', id: 1 },
        metrics: { rule: 'repeated', type: 'Metric', id: 2 },
      },
    },
    ResourceMetrics: {
      fields: {
        resource: { type: 'Resource', id: 1 },
        scopeMetrics: { rule: 'repeated', type: 'ScopeMetrics', id: 2 },
      },
    },
    ExportMetricsServiceRequest: {
      fields: { resourceMetrics: { rule: 'repeated', type: 'ResourceMetrics', id: 1 } },
    },
  },
});

const bytes = (value?: string) => (value ? Buffer.from(value, 'hex') : undefined);

export function encodeProtobuf(envelope: OtlpEnvelope): Uint8Array {
  if (envelope.resourceLogs) {
    const Type = proto.lookupType('ExportLogsServiceRequest');
    return Type.encode(
      Type.create({
        resourceLogs: envelope.resourceLogs.map((group) => ({
          resource: group.resource,
          scopeLogs: group.scopeLogs.map((scopeGroup) => ({
            scope: scopeGroup.scope,
            logRecords: scopeGroup.logRecords.map((record) => ({
              ...record,
              traceId: bytes(record.traceId),
              spanId: bytes(record.spanId),
            })),
          })),
        })),
      }),
    ).finish();
  }
  if (envelope.resourceSpans) {
    const Type = proto.lookupType('ExportTraceServiceRequest');
    return Type.encode(
      Type.create({
        resourceSpans: envelope.resourceSpans.map((group) => ({
          resource: group.resource,
          scopeSpans: group.scopeSpans.map((scopeGroup) => ({
            scope: scopeGroup.scope,
            spans: scopeGroup.spans.map((span) => ({
              ...span,
              traceId: bytes(String(span.traceId)),
              spanId: bytes(String(span.spanId)),
              parentSpanId: bytes(span.parentSpanId ? String(span.parentSpanId) : undefined),
              status: {
                code:
                  (span.status as { code?: string } | undefined)?.code === 'STATUS_CODE_ERROR'
                    ? 2
                    : 1,
              },
            })),
          })),
        })),
      }),
    ).finish();
  }
  const Type = proto.lookupType('ExportMetricsServiceRequest');
  return Type.encode(
    Type.create({
      resourceMetrics: (envelope.resourceMetrics ?? []).map((group) => ({
        resource: group.resource,
        scopeMetrics: group.scopeMetrics.map((scopeGroup) => ({
          scope: scopeGroup.scope,
          metrics: scopeGroup.metrics.map((metric) => {
            const metricRecord = metric as {
              name: string;
              unit?: string;
              histogram?: { dataPoints: unknown[] };
              sum?: { dataPoints: unknown[] };
            };
            if (metricRecord.histogram) {
              return {
                name: metricRecord.name,
                unit: metricRecord.unit,
                histogram: {
                  aggregationTemporality: 1,
                  dataPoints: metricRecord.histogram.dataPoints,
                },
              };
            }
            return {
              name: metricRecord.name,
              unit: metricRecord.unit,
              sum: {
                aggregationTemporality: 1,
                isMonotonic: true,
                dataPoints: metricRecord.sum?.dataPoints ?? [],
              },
            };
          }),
        })),
      })),
    }),
  ).finish();
}

export function logEnvelope(resource: OtelResource, logs: OtlpLog[]): OtlpEnvelope {
  return {
    resourceLogs: [
      {
        resource: resourceJson(resource),
        scopeLogs: [
          {
            scope,
            logRecords: logs.map(({ body, attributes, traceId, spanId, severityText, ...log }) => ({
              ...log,
              severityText,
              severityNumber: severityNumber(severityText),
              observedTimeUnixNano: log.timeUnixNano,
              body: { stringValue: body },
              attributes: attributesJson(attributes),
              traceId: traceId ? hexId(traceId, 16) : undefined,
              spanId: spanId ? hexId(spanId, 8) : undefined,
            })),
          },
        ],
      },
    ],
  };
}
