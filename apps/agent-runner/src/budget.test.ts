import { describe, expect, it } from 'vitest';
import { computeUsageUsd, createBudgetTracker, type ModelPricing } from './budget.js';

const PRICING: ModelPricing = {
  inputUsdPerMillion: 2,
  outputUsdPerMillion: 10,
  cacheReadUsdPerMillion: 0.2,
  cacheWriteUsdPerMillion: 2.5,
};

describe('BudgetTracker', () => {
  it('add() prices a token delta against the run pricing and bumps totals', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.add({ tokensInput: 1_000_000, tokensOutput: 500_000 });
    // 1M * 2 + 0.5M * 10 = 2 + 5 = 7
    expect(b.totalUsd()).toBe(7);
    expect(b.tokens()).toEqual({ input: 1_000_000, output: 500_000, cacheRead: 0, cacheWrite: 0 });
  });

  it('addUsd(n) with no tokens only bumps USD, leaving token counters untouched', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.add({ tokensInput: 100, tokensOutput: 100 });
    const before = b.tokens();
    b.addUsd(5);
    expect(b.totalUsd()).toBe(
      computeUsageUsd(PRICING, { tokensInput: 100, tokensOutput: 100 }) + 5,
    );
    expect(b.tokens()).toEqual(before);
  });

  it('addUsd(n, {input, output}) folds externally-priced tokens into the totals WITHOUT re-pricing', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.addUsd(0.012, { input: 8000, output: 1000 });
    // USD is taken as given (the caller already priced it); tokens recorded raw.
    expect(b.totalUsd()).toBe(0.012);
    expect(b.tokens()).toEqual({ input: 8000, output: 1000, cacheRead: 0, cacheWrite: 0 });
  });

  it('addUsd folds cacheRead/cacheWrite tokens when the caller reports them', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.addUsd(0.02, { input: 8000, output: 1000, cacheRead: 500, cacheWrite: 100 });
    expect(b.totalUsd()).toBe(0.02);
    expect(b.tokens()).toEqual({ input: 8000, output: 1000, cacheRead: 500, cacheWrite: 100 });
  });

  it('replaceLastLocalUsd swaps the last add()-priced delta for a provider-reported cost', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.add({ tokensInput: 1_000_000, tokensOutput: 0 });
    expect(b.totalUsd()).toBe(2);
    b.replaceLastLocalUsd(1.25);
    // Token totals survive; only the USD figure is swapped (2 → 1.25, not 3.25).
    expect(b.totalUsd()).toBe(1.25);
    expect(b.tokens()).toEqual({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it('replaceLastLocalUsd with no prior add() folds the reported cost in directly', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.replaceLastLocalUsd(3);
    expect(b.totalUsd()).toBe(3);
  });

  it('replaceLastLocalUsd accepts a provider-reported zero cost', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.add({ tokensInput: 1_000_000, tokensOutput: 0 });
    b.replaceLastLocalUsd(0);
    expect(b.totalUsd()).toBe(0);
    expect(b.tokens()).toEqual({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it('trips onExceeded when the running total passes the cap (covers addUsd fold-in)', () => {
    const b = createBudgetTracker({ budgetUsdMax: 1, pricing: PRICING });
    let tripped = 0;
    b.onExceeded(() => {
      tripped++;
    });
    b.addUsd(0.5, { input: 10, output: 10 });
    expect(tripped).toBe(0);
    b.addUsd(0.6, { input: 10, output: 10 });
    expect(tripped).toBe(1);
    expect(b.isExceeded()).toBe(true);
  });
});

// Additional extraction checks for semantics the pinned suite did not assert directly.
describe('BudgetTracker extracted semantics', () => {
  it('prices cache read and cache write tokens at their own rates', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    b.add({
      tokensInput: 0,
      tokensOutput: 0,
      tokensCacheRead: 1_000_000,
      tokensCacheWrite: 1_000_000,
    });
    // cacheRead 1M * 0.2 + cacheWrite 1M * 2.5 = 2.7
    expect(b.totalUsd()).toBe(2.7);
    expect(b.tokens()).toEqual({
      input: 0,
      output: 0,
      cacheRead: 1_000_000,
      cacheWrite: 1_000_000,
    });
  });

  it('treats missing cache rates as zero cost', () => {
    expect(
      computeUsageUsd(
        { inputUsdPerMillion: 1, outputUsdPerMillion: 2 },
        {
          tokensInput: 1_000_000,
          tokensOutput: 1_000_000,
          tokensCacheRead: 1_000_000,
          tokensCacheWrite: 1_000_000,
        },
      ),
    ).toBe(3);
  });

  it('tracks lastLocalUsd per add() and clears it on addUsd()', () => {
    const b = createBudgetTracker({ budgetUsdMax: 100, pricing: PRICING });
    expect(b.lastLocalUsd()).toBe(0);
    b.add({ tokensInput: 1_000_000, tokensOutput: 0 });
    expect(b.lastLocalUsd()).toBe(2);
    b.addUsd(1);
    expect(b.lastLocalUsd()).toBe(0);
    b.add({ tokensInput: 0, tokensOutput: 500_000 });
    expect(b.lastLocalUsd()).toBe(5);
  });

  it('reports remainingUsd as max minus total, including a negative value after crossing', () => {
    const b = createBudgetTracker({ budgetUsdMax: 5, pricing: PRICING, initialSpentUsd: 1 });
    expect(b.remainingUsd()).toBe(4);
    expect(b.isExceeded()).toBe(false);
    b.addUsd(6);
    expect(b.isExceeded()).toBe(true);
    expect(b.remainingUsd()).toBe(-2);
    expect(b.totalUsd()).toBe(7);
  });

  it('trips immediately when initialSpentUsd is already at or over the cap', () => {
    const atCap = createBudgetTracker({ budgetUsdMax: 2, pricing: PRICING, initialSpentUsd: 2 });
    expect(atCap.isExceeded()).toBe(true);
    const overCap = createBudgetTracker({
      budgetUsdMax: 2,
      pricing: PRICING,
      initialSpentUsd: 3,
    });
    expect(overCap.isExceeded()).toBe(true);
    expect(overCap.remainingUsd()).toBe(-1);
  });

  it('fires each onExceeded listener exactly once even after further spend or re-checks', () => {
    const b = createBudgetTracker({ budgetUsdMax: 1, pricing: PRICING });
    const calls: number[] = [];
    let other = 0;
    b.onExceeded((total) => calls.push(total));
    b.onExceeded(() => {
      other++;
    });
    b.addUsd(0.5);
    expect(calls).toEqual([]);
    expect(other).toBe(0);
    b.addUsd(0.6);
    b.addUsd(0.6);
    b.replaceLastLocalUsd(10);
    expect(b.isExceeded()).toBe(true);
    expect(calls).toEqual([1.1]);
    expect(other).toBe(1);
  });

  it('does not notify listeners subscribed after the cap was already crossed', () => {
    const b = createBudgetTracker({ budgetUsdMax: 1, pricing: PRICING, initialSpentUsd: 2 });
    let calls = 0;
    b.onExceeded(() => {
      calls++;
    });
    b.addUsd(1);
    expect(b.isExceeded()).toBe(true);
    expect(calls).toBe(0);
  });

  it('keeps pricing when add() usage is zero', () => {
    const b = createBudgetTracker({ budgetUsdMax: 1, pricing: PRICING });
    b.add({ tokensInput: 0, tokensOutput: 0 });
    expect(b.totalUsd()).toBe(0);
    expect(b.tokens()).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(b.isExceeded()).toBe(false);
  });
});
