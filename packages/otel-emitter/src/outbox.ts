export const MAX_ATTEMPTS = 5;
export const RETENTION_MS = 24 * 60 * 60 * 1000;

export type DeliveryFailureKind = 'RETRYABLE' | 'OUTAGE' | 'CONFIG';

export function classifyDeliveryError(error: unknown): DeliveryFailureKind {
  const message = error instanceof Error ? error.message : String(error);
  const status = (error as { status?: number }).status;
  if (status === 401 || status === 403 || /certificate|tls|auth/i.test(message)) return 'CONFIG';
  if (
    status === 429 ||
    (typeof status === 'number' && status >= 500) ||
    /timeout|reset/i.test(message)
  )
    return 'RETRYABLE';
  if (/refused|dns|ENOTFOUND|unreachable|ECONN/i.test(message)) return 'OUTAGE';
  return 'RETRYABLE';
}

export function nextAttemptAt(now: Date, attempts: number, kind: DeliveryFailureKind): Date {
  const delay = kind === 'OUTAGE' ? 60_000 : 30_000 * 2 ** Math.max(0, attempts - 1);
  return new Date(now.getTime() + delay);
}

export function shouldDrop(attempts: number, kind: DeliveryFailureKind): boolean {
  return kind === 'RETRYABLE' && attempts >= MAX_ATTEMPTS;
}

export function isRetentionExpired(createdAt: Date, now = new Date()): boolean {
  return now.getTime() - createdAt.getTime() >= RETENTION_MS;
}
