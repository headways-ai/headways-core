import { positiveInt } from '../../../packages/db/src/positive-int.js';

// Shared-intermediary concurrency and per-minute rate limits, denied without implicit retry.
export type EgressLimiterConfig = {
  assignmentConcurrent: number;
  tenantConcurrent: number;
  fleetConcurrent: number;
  assignmentPerMinute: number;
  tenantPerMinute: number;
};

export function egressLimiterConfig(env: NodeJS.ProcessEnv = process.env): EgressLimiterConfig {
  return {
    assignmentConcurrent: positiveInt(env.EGRESS_ASSIGNMENT_CONCURRENCY, 4),
    tenantConcurrent: positiveInt(env.EGRESS_TENANT_CONCURRENCY, 8),
    fleetConcurrent: positiveInt(env.EGRESS_FLEET_CONCURRENCY, 80),
    assignmentPerMinute: positiveInt(env.EGRESS_ASSIGNMENT_RATE_PER_MINUTE, 60),
    tenantPerMinute: positiveInt(env.EGRESS_TENANT_RATE_PER_MINUTE, 120),
  };
}

export type LimiterDenial = {
  ok: false;
  code:
    | 'ASSIGNMENT_CONCURRENCY'
    | 'TENANT_CONCURRENCY'
    | 'FLEET_CONCURRENCY'
    | 'ASSIGNMENT_RATE'
    | 'TENANT_RATE';
  reason: string;
  retryAfterSeconds?: number;
};

export type LimiterGrant = { ok: true; release: () => void };

export class EgressLimiter {
  private readonly assignmentActive = new Map<string, number>();
  private readonly tenantActive = new Map<string, number>();
  private fleetActive = 0;
  private readonly windows = new Map<string, { bucket: number; count: number }>();

  constructor(
    private readonly cfg: EgressLimiterConfig = egressLimiterConfig(),
    private readonly now: () => number = () => Date.now(),
  ) {}

  private rate(
    key: string,
    limit: number,
    code: 'ASSIGNMENT_RATE' | 'TENANT_RATE',
  ): LimiterDenial | null {
    const bucket = Math.floor(this.now() / 60_000);
    const current = this.windows.get(key);
    const count = current && current.bucket === bucket ? current.count : 0;
    if (count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil(((bucket + 1) * 60_000 - this.now()) / 1000));
      return { ok: false, code, reason: `rate limit exceeded (${limit}/min)`, retryAfterSeconds };
    }
    this.windows.set(key, { bucket, count: count + 1 });
    return null;
  }

  acquire(input: { assignmentKey: string; tenantKey: string }): LimiterGrant | LimiterDenial {
    const assignmentActive = this.assignmentActive.get(input.assignmentKey) ?? 0;
    const tenantActive = this.tenantActive.get(input.tenantKey) ?? 0;
    if (assignmentActive >= this.cfg.assignmentConcurrent) {
      return {
        ok: false,
        code: 'ASSIGNMENT_CONCURRENCY',
        reason: 'assignment concurrency limit reached',
      };
    }
    if (tenantActive >= this.cfg.tenantConcurrent) {
      return { ok: false, code: 'TENANT_CONCURRENCY', reason: 'tenant concurrency limit reached' };
    }
    if (this.fleetActive >= this.cfg.fleetConcurrent) {
      return { ok: false, code: 'FLEET_CONCURRENCY', reason: 'fleet concurrency limit reached' };
    }
    const assignmentRate = this.rate(
      `a:${input.assignmentKey}`,
      this.cfg.assignmentPerMinute,
      'ASSIGNMENT_RATE',
    );
    if (assignmentRate) return assignmentRate;
    const tenantRate = this.rate(`t:${input.tenantKey}`, this.cfg.tenantPerMinute, 'TENANT_RATE');
    if (tenantRate) return tenantRate;

    this.assignmentActive.set(input.assignmentKey, assignmentActive + 1);
    this.tenantActive.set(input.tenantKey, tenantActive + 1);
    this.fleetActive += 1;

    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        const a = (this.assignmentActive.get(input.assignmentKey) ?? 1) - 1;
        if (a <= 0) this.assignmentActive.delete(input.assignmentKey);
        else this.assignmentActive.set(input.assignmentKey, a);
        const t = (this.tenantActive.get(input.tenantKey) ?? 1) - 1;
        if (t <= 0) this.tenantActive.delete(input.tenantKey);
        else this.tenantActive.set(input.tenantKey, t);
        this.fleetActive = Math.max(0, this.fleetActive - 1);
      },
    };
  }

  reset(): void {
    this.assignmentActive.clear();
    this.tenantActive.clear();
    this.windows.clear();
    this.fleetActive = 0;
  }
}

export const sharedEgressLimiter = new EgressLimiter();
