export const ARCHIVE_AUDIT_EVENT_TYPES = [
  'archive.extraction.frozen',
  'archive.extraction.unfrozen',
  'archive.export.started',
  'archive.export.completed',
  'archive.export.failed',
  'archive.verify.started',
  'archive.verify.completed',
  'archive.verify.failed',
  'archive.import.dry_run',
  'archive.import.started',
  'archive.import.committed',
  'archive.import.rolled_back',
  'archive.import.failed',
  'archive.rearm.completed',
] as const;

export type ArchiveAuditEventType = (typeof ARCHIVE_AUDIT_EVENT_TYPES)[number];

export type ArchiveAuditEvent = {
  readonly type: ArchiveAuditEventType;
  readonly timestamp: string;
  readonly organizationId: string;
  readonly archiveId?: string;
  readonly actorId?: string;
  readonly outcome: 'ok' | 'error' | 'rolled_back' | 'dry_run';
  readonly details: Readonly<Record<string, unknown>>;
};

export type ArchiveLogEntry = {
  readonly level: 'info' | 'warn' | 'error';
  readonly timestamp: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, unknown>>;
};

export type ArchiveMetricPoint = {
  readonly name: string;
  readonly value: number;
  readonly timestamp: string;
  readonly labels: Readonly<Record<string, string>>;
};

export type ArchiveAlert = {
  readonly severity: 'warning' | 'critical';
  readonly code: string;
  readonly message: string;
  readonly timestamp: string;
  readonly labels: Readonly<Record<string, string>>;
};

const REDACTED_KEYS = new Set([
  'password',
  'secret',
  'secretvalue',
  'secretencrypted',
  'headersencrypted',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'apikey',
  'privatekey',
  'clientsecret',
  'token',
  'tokenhash',
  'authorization',
  'bearer',
  'content',
  'body',
  'rawpayload',
]);

export function redactSensitiveData(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string') {
      if (
        /\b(?:sk_(?:live|test)_[0-9A-Za-z]{8,}|gh[pousr]_[0-9A-Za-z]{12,}|xox[baprs]-[0-9A-Za-z-]{12,}|AKIA[0-9A-Z]{16})\b/.test(
          value,
        ) ||
        /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(value)
      ) {
        return '[REDACTED]';
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item));
  }
  const result: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.toLowerCase().replace(/[^a-z]/g, '');
    if (REDACTED_KEYS.has(normalized)) {
      result[key] = '[REDACTED]';
    } else {
      result[key] = redactSensitiveData(entryValue);
    }
  }
  return result;
}

export class ArchiveObservabilityRecorder {
  private readonly auditEvents: ArchiveAuditEvent[] = [];
  private readonly logs: ArchiveLogEntry[] = [];
  private readonly metrics: ArchiveMetricPoint[] = [];
  private readonly alerts: ArchiveAlert[] = [];
  private readonly now: () => string;

  constructor(now: () => string = () => new Date().toISOString()) {
    this.now = now;
  }

  emitAudit(event: Omit<ArchiveAuditEvent, 'timestamp'> & { timestamp?: string }): void {
    this.auditEvents.push({
      type: event.type,
      timestamp: event.timestamp ?? this.now(),
      organizationId: event.organizationId,
      ...(event.archiveId ? { archiveId: event.archiveId } : {}),
      ...(event.actorId ? { actorId: event.actorId } : {}),
      outcome: event.outcome,
      details: redactSensitiveData(event.details) as Record<string, unknown>,
    });
  }

  log(level: ArchiveLogEntry['level'], message: string, fields: Record<string, unknown> = {}): void {
    this.logs.push({
      level,
      timestamp: this.now(),
      message,
      fields: redactSensitiveData(fields) as Record<string, unknown>,
    });
  }

  recordMetric(name: string, value: number, labels: Record<string, string> = {}): void {
    this.metrics.push({
      name,
      value,
      timestamp: this.now(),
      labels: { ...labels },
    });
  }

  raiseAlert(
    severity: ArchiveAlert['severity'],
    code: string,
    message: string,
    labels: Record<string, string> = {},
  ): void {
    this.alerts.push({
      severity,
      code,
      message,
      timestamp: this.now(),
      labels: { ...labels },
    });
  }

  getAuditEvents(): readonly ArchiveAuditEvent[] {
    return [...this.auditEvents];
  }

  getLogs(): readonly ArchiveLogEntry[] {
    return [...this.logs];
  }

  getMetrics(): readonly ArchiveMetricPoint[] {
    return [...this.metrics];
  }

  getAlerts(): readonly ArchiveAlert[] {
    return [...this.alerts];
  }
}
