import { describe, expect, it } from 'vitest';
import {
  EgressLimiter,
  egressLimiterConfig,
  sharedEgressLimiter,
  type EgressLimiterConfig,
} from './agent-run-limits.js';

const DEFAULTS: EgressLimiterConfig = {
  assignmentConcurrent: 4,
  tenantConcurrent: 8,
  fleetConcurrent: 80,
  assignmentPerMinute: 60,
  tenantPerMinute: 120,
};

const CFG: EgressLimiterConfig = {
  assignmentConcurrent: 2,
  tenantConcurrent: 3,
  fleetConcurrent: 4,
  assignmentPerMinute: 100,
  tenantPerMinute: 100,
};

function denied(result: ReturnType<EgressLimiter['acquire']>) {
  if (result.ok) throw new Error('expected a limiter denial');
  return result;
}

function granted(result: ReturnType<EgressLimiter['acquire']>) {
  if (!result.ok) throw new Error(`expected a limiter grant, got ${result.code}`);
  return result;
}

describe('egressLimiterConfig', () => {
  it('uses the pinned defaults when overrides are absent', () => {
    expect(egressLimiterConfig({})).toEqual(DEFAULTS);
  });

  it('applies valid positive integer overrides and floors fractions', () => {
    expect(
      egressLimiterConfig({
        EGRESS_ASSIGNMENT_CONCURRENCY: '6',
        EGRESS_TENANT_CONCURRENCY: ' 12 ',
        EGRESS_FLEET_CONCURRENCY: '1.9',
        EGRESS_ASSIGNMENT_RATE_PER_MINUTE: '45',
        EGRESS_TENANT_RATE_PER_MINUTE: '90',
      }),
    ).toEqual({
      assignmentConcurrent: 6,
      tenantConcurrent: 12,
      fleetConcurrent: 1,
      assignmentPerMinute: 45,
      tenantPerMinute: 90,
    });
  });

  it('falls back to defaults for blank, zero, negative, non-finite and non-numeric values', () => {
    for (const raw of ['', '   ', '0', '-5', 'abc', 'NaN', 'Infinity', '-Infinity', 'true']) {
      expect(egressLimiterConfig({ EGRESS_ASSIGNMENT_CONCURRENCY: raw }), raw).toEqual(DEFAULTS);
    }
  });

  it('reads overrides from process.env when no env argument is passed', () => {
    const original = process.env.EGRESS_TENANT_RATE_PER_MINUTE;
    process.env.EGRESS_TENANT_RATE_PER_MINUTE = '7';
    try {
      expect(egressLimiterConfig().tenantPerMinute).toBe(7);
    } finally {
      if (original === undefined) delete process.env.EGRESS_TENANT_RATE_PER_MINUTE;
      else process.env.EGRESS_TENANT_RATE_PER_MINUTE = original;
    }
  });
});

describe('EgressLimiter concurrency bounds', () => {
  it('bounds per-assignment concurrency and restores capacity on release', () => {
    const limiter = new EgressLimiter(CFG);
    const first = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    const second = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    expect(denied(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }))).toMatchObject({
      ok: false,
      code: 'ASSIGNMENT_CONCURRENCY',
      reason: 'assignment concurrency limit reached',
    });
    first.release();
    const third = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    expect(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' })).toMatchObject({
      ok: false,
      code: 'ASSIGNMENT_CONCURRENCY',
    });
    second.release();
    third.release();
    const fourth = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    fourth.release();
  });

  it('bounds per-tenant concurrency across distinct assignments', () => {
    const limiter = new EgressLimiter(CFG);
    const grants = ['a1', 'a2', 'a3'].map((assignmentKey) =>
      granted(limiter.acquire({ assignmentKey, tenantKey: 't1' })),
    );
    expect(denied(limiter.acquire({ assignmentKey: 'a4', tenantKey: 't1' }))).toMatchObject({
      ok: false,
      code: 'TENANT_CONCURRENCY',
      reason: 'tenant concurrency limit reached',
    });
    grants[0].release();
    const replacement = granted(limiter.acquire({ assignmentKey: 'a4', tenantKey: 't1' }));
    expect(denied(limiter.acquire({ assignmentKey: 'a5', tenantKey: 't1' }))).toMatchObject({
      ok: false,
      code: 'TENANT_CONCURRENCY',
    });
    replacement.release();
    for (const grant of grants.slice(1)) grant.release();
  });

  it('bounds fleet concurrency across tenants and releases fleet capacity', () => {
    const limiter = new EgressLimiter({ ...CFG, tenantConcurrent: 10, fleetConcurrent: 2 });
    const g1 = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    const g2 = granted(limiter.acquire({ assignmentKey: 'a2', tenantKey: 't2' }));
    expect(denied(limiter.acquire({ assignmentKey: 'a3', tenantKey: 't3' }))).toMatchObject({
      ok: false,
      code: 'FLEET_CONCURRENCY',
      reason: 'fleet concurrency limit reached',
    });
    g1.release();
    const g3 = granted(limiter.acquire({ assignmentKey: 'a3', tenantKey: 't3' }));
    expect(denied(limiter.acquire({ assignmentKey: 'a4', tenantKey: 't4' }))).toMatchObject({
      ok: false,
      code: 'FLEET_CONCURRENCY',
    });
    g2.release();
    g3.release();
  });

  it('makes release idempotent so a repeated release cannot free another grant', () => {
    const limiter = new EgressLimiter({
      assignmentConcurrent: 2,
      tenantConcurrent: 2,
      fleetConcurrent: 2,
      assignmentPerMinute: 100,
      tenantPerMinute: 100,
    });
    const g1 = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    const g2 = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    g1.release();
    g1.release();
    const g3 = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    expect(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' })).toMatchObject({
      ok: false,
      code: 'ASSIGNMENT_CONCURRENCY',
    });
    g2.release();
    g3.release();
  });

  it('keeps fleet accounting safe when a stale grant is released after reset', () => {
    const limiter = new EgressLimiter(
      {
        assignmentConcurrent: 10,
        tenantConcurrent: 10,
        fleetConcurrent: 1,
        assignmentPerMinute: 100,
        tenantPerMinute: 100,
      },
      () => 1_900_000,
    );
    const stale = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    limiter.reset();
    stale.release();
    const next = granted(limiter.acquire({ assignmentKey: 'a2', tenantKey: 't2' }));
    expect(limiter.acquire({ assignmentKey: 'a3', tenantKey: 't3' })).toMatchObject({
      ok: false,
      code: 'FLEET_CONCURRENCY',
    });
    next.release();
  });

  it('checks assignment, tenant and fleet concurrency in that order', () => {
    const limiter = new EgressLimiter({
      assignmentConcurrent: 1,
      tenantConcurrent: 1,
      fleetConcurrent: 1,
      assignmentPerMinute: 10,
      tenantPerMinute: 10,
    });
    const held = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    expect(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' })).toMatchObject({
      code: 'ASSIGNMENT_CONCURRENCY',
    });
    expect(limiter.acquire({ assignmentKey: 'a2', tenantKey: 't1' })).toMatchObject({
      code: 'TENANT_CONCURRENCY',
    });
    expect(limiter.acquire({ assignmentKey: 'a2', tenantKey: 't2' })).toMatchObject({
      code: 'FLEET_CONCURRENCY',
    });
    held.release();
    const next = granted(limiter.acquire({ assignmentKey: 'a2', tenantKey: 't2' }));
    next.release();
  });

  it('builds a limiter from current environment defaults', () => {
    const keys = [
      'EGRESS_ASSIGNMENT_CONCURRENCY',
      'EGRESS_TENANT_CONCURRENCY',
      'EGRESS_FLEET_CONCURRENCY',
      'EGRESS_ASSIGNMENT_RATE_PER_MINUTE',
      'EGRESS_TENANT_RATE_PER_MINUTE',
    ] as const;
    const original = keys.map((key) => [key, process.env[key]] as const);
    for (const key of keys) delete process.env[key];
    process.env.EGRESS_ASSIGNMENT_CONCURRENCY = '1';
    try {
      const limiter = new EgressLimiter();
      const held = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
      expect(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' })).toMatchObject({
        ok: false,
        code: 'ASSIGNMENT_CONCURRENCY',
      });
      held.release();
    } finally {
      for (const [key, value] of original) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

describe('EgressLimiter rate bounds', () => {
  it('enforces per-assignment rate limits and reports retryAfterSeconds', () => {
    let now = 1_000_000;
    const limiter = new EgressLimiter(
      {
        assignmentConcurrent: 10,
        tenantConcurrent: 10,
        fleetConcurrent: 10,
        assignmentPerMinute: 2,
        tenantPerMinute: 10,
      },
      () => now,
    );
    const first = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    const second = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    first.release();
    second.release();
    expect(denied(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }))).toMatchObject({
      ok: false,
      code: 'ASSIGNMENT_RATE',
      reason: 'rate limit exceeded (2/min)',
      retryAfterSeconds: 20,
    });
    now = 1_019_999;
    expect(denied(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }))).toMatchObject({
      retryAfterSeconds: 1,
    });
    now = 1_020_000;
    const next = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    next.release();
  });

  it('enforces per-tenant rate limits across assignments and resets at the next minute', () => {
    let now = 3_000_000;
    const limiter = new EgressLimiter(
      {
        assignmentConcurrent: 10,
        tenantConcurrent: 10,
        fleetConcurrent: 10,
        assignmentPerMinute: 10,
        tenantPerMinute: 2,
      },
      () => now,
    );
    const g1 = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    const g2 = granted(limiter.acquire({ assignmentKey: 'a2', tenantKey: 't1' }));
    g1.release();
    g2.release();
    expect(denied(limiter.acquire({ assignmentKey: 'a3', tenantKey: 't1' }))).toMatchObject({
      ok: false,
      code: 'TENANT_RATE',
      reason: 'rate limit exceeded (2/min)',
    });
    const otherTenant = granted(limiter.acquire({ assignmentKey: 'a3', tenantKey: 't2' }));
    otherTenant.release();
    now = 3_060_000;
    const next = granted(limiter.acquire({ assignmentKey: 'a3', tenantKey: 't1' }));
    next.release();
  });

  it('keys rate windows by assignment and tenant independently', () => {
    let now = 600_000;
    const limiter = new EgressLimiter(
      {
        assignmentConcurrent: 10,
        tenantConcurrent: 10,
        fleetConcurrent: 10,
        assignmentPerMinute: 1,
        tenantPerMinute: 10,
      },
      () => now,
    );
    const g1 = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    g1.release();
    expect(denied(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }))).toMatchObject({
      code: 'ASSIGNMENT_RATE',
    });
    const g2 = granted(limiter.acquire({ assignmentKey: 'a2', tenantKey: 't1' }));
    g2.release();
    now += 60_000;
    const g3 = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't2' }));
    g3.release();
  });

  it('keeps assignment and tenant rate windows separate when raw keys collide', () => {
    const tenantBound = new EgressLimiter(
      {
        assignmentConcurrent: 10,
        tenantConcurrent: 10,
        fleetConcurrent: 10,
        assignmentPerMinute: 5,
        tenantPerMinute: 2,
      },
      () => 2_400_000,
    );
    const t1 = granted(tenantBound.acquire({ assignmentKey: 'same', tenantKey: 'same' }));
    const t2 = granted(tenantBound.acquire({ assignmentKey: 'same', tenantKey: 'same' }));
    t1.release();
    t2.release();
    expect(denied(tenantBound.acquire({ assignmentKey: 'same', tenantKey: 'same' }))).toMatchObject(
      {
        ok: false,
        code: 'TENANT_RATE',
        reason: 'rate limit exceeded (2/min)',
      },
    );

    const assignmentBound = new EgressLimiter(
      {
        assignmentConcurrent: 10,
        tenantConcurrent: 10,
        fleetConcurrent: 10,
        assignmentPerMinute: 2,
        tenantPerMinute: 5,
      },
      () => 2_400_000,
    );
    const a1 = granted(assignmentBound.acquire({ assignmentKey: 'same', tenantKey: 'same' }));
    const a2 = granted(assignmentBound.acquire({ assignmentKey: 'same', tenantKey: 'same' }));
    a1.release();
    a2.release();
    expect(
      denied(assignmentBound.acquire({ assignmentKey: 'same', tenantKey: 'same' })),
    ).toMatchObject({
      ok: false,
      code: 'ASSIGNMENT_RATE',
      reason: 'rate limit exceeded (2/min)',
    });
  });

  it('does not consume rate budget when a concurrency check denies', () => {
    const limiter = new EgressLimiter(
      {
        assignmentConcurrent: 1,
        tenantConcurrent: 10,
        fleetConcurrent: 10,
        assignmentPerMinute: 2,
        tenantPerMinute: 10,
      },
      () => 1_200_000,
    );
    const held = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    expect(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' })).toMatchObject({
      code: 'ASSIGNMENT_CONCURRENCY',
    });
    held.release();
    const next = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    next.release();
  });

  it('clears active counters, fleet usage and rate windows while a grant is still held', () => {
    const limiter = new EgressLimiter(
      {
        assignmentConcurrent: 1,
        tenantConcurrent: 1,
        fleetConcurrent: 1,
        assignmentPerMinute: 1,
        tenantPerMinute: 1,
      },
      () => 1_800_000,
    );
    const held = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    expect(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' })).toMatchObject({
      code: 'ASSIGNMENT_CONCURRENCY',
    });
    limiter.reset();
    const fresh = granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' }));
    fresh.release();
    held.release();
    limiter.reset();
    expect(granted(limiter.acquire({ assignmentKey: 'a1', tenantKey: 't1' })).ok).toBe(true);
  });
});

describe('sharedEgressLimiter', () => {
  it('clears exhausted default assignment concurrency state on reset', () => {
    sharedEgressLimiter.reset();
    const held = Array.from({ length: 4 }, () =>
      granted(sharedEgressLimiter.acquire({ assignmentKey: 'shared-a', tenantKey: 'shared-t' })),
    );
    expect(
      sharedEgressLimiter.acquire({ assignmentKey: 'shared-a', tenantKey: 'shared-t' }),
    ).toMatchObject({ ok: false, code: 'ASSIGNMENT_CONCURRENCY' });
    sharedEgressLimiter.reset();
    const afterReset = granted(
      sharedEgressLimiter.acquire({ assignmentKey: 'shared-a', tenantKey: 'shared-t' }),
    );
    for (const grant of held) grant.release();
    afterReset.release();
    sharedEgressLimiter.reset();
  });
});
