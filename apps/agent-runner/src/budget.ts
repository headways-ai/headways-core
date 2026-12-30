/**
 * Per-run budget tracker (FR-047 / contracts/agent-runner-ipc.md
 * § permission-check). Each AgentRun carries an immutable `budgetUsdMax`
 * from dispatch. The tracker accumulates token cost using the active
 * model's `ModelPricing` entry and signals when the threshold is crossed so
 * the session manager can call `/teardown` with
 * `status: "budget_exceeded"`.
 *
 * USD computation is local to keep the permission-check hot path off the
 * network; the API verifies the final totals on `end-turn`.
 */
import type { ModelPricing } from '../../../packages/workspace-types/src/model-pricing.js';

export type { ModelPricing };

export type UsageDelta = {
  tokensInput: number;
  tokensOutput: number;
  tokensCacheRead?: number;
  tokensCacheWrite?: number;
};

export type BudgetTracker = {
  /** Add an observed usage delta. Returns the new running total in USD. */
  add(delta: UsageDelta): number;
  /** Add a precomputed USD delta (e.g., model returned a cost). When `tokens`
   *  is present, also fold the underlying token counts into the running totals
   *  WITHOUT re-pricing them (the USD was already computed by the caller) —
   *  used for the WebGroundedAnswers leg, which prices itself against Gemini rates. */
  addUsd(
    usd: number,
    tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number },
  ): number;
  /** Cumulative tokens in / out across the run. */
  tokens(): { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** Cumulative USD spend across the run. */
  totalUsd(): number;
  /** USD contributed by the most recent `add()` call — subtract it before
   *  `replaceUsd()` when the caller also has a provider-reported cost for the
   *  same usage, so the two never double-count. */
  lastLocalUsd(): number;
  /** Replace the most recent locally-priced delta's USD with a provider-reported
   *  cost (token totals are kept as-is; only the USD figure is swapped). */
  replaceLastLocalUsd(reportedUsd: number): number;
  /** Returns true iff total >= max (matches the gateway's pre-dispatch gate). */
  isExceeded(): boolean;
  /** Remaining USD before exceeded. May be negative. */
  remainingUsd(): number;
  /** Subscribe to the exceeded event. Fires exactly once. */
  onExceeded(cb: (totalUsd: number) => void): void;
};

export function computeUsageUsd(pricing: ModelPricing, delta: UsageDelta): number {
  const per = (n: number, rate?: number): number => (!rate ? 0 : (n / 1_000_000) * rate);
  return (
    per(delta.tokensInput, pricing.inputUsdPerMillion) +
    per(delta.tokensOutput, pricing.outputUsdPerMillion) +
    per(delta.tokensCacheRead ?? 0, pricing.cacheReadUsdPerMillion) +
    per(delta.tokensCacheWrite ?? 0, pricing.cacheWriteUsdPerMillion)
  );
}

export function createBudgetTracker(opts: {
  budgetUsdMax: number;
  pricing: ModelPricing;
  initialSpentUsd?: number;
}): BudgetTracker {
  let usd = opts.initialSpentUsd ?? 0;
  let exceeded = false;
  let lastLocal = 0;
  const tk = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const listeners: Array<(t: number) => void> = [];

  function check(): void {
    if (!exceeded && usd >= opts.budgetUsdMax) {
      exceeded = true;
      for (const cb of listeners) {
        try {
          cb(usd);
        } catch (e) {
          // eslint-disable-next-line no-console
          console.error('[budget] onExceeded listener threw', e);
        }
      }
    }
  }

  // If starting with initial spend, check immediately
  check();

  return {
    add(delta) {
      tk.input += delta.tokensInput;
      tk.output += delta.tokensOutput;
      tk.cacheRead += delta.tokensCacheRead ?? 0;
      tk.cacheWrite += delta.tokensCacheWrite ?? 0;
      lastLocal = computeUsageUsd(opts.pricing, delta);
      usd += lastLocal;
      check();
      return usd;
    },
    addUsd(n, tokens) {
      usd += n;
      lastLocal = 0;
      if (tokens) {
        tk.input += tokens.input ?? 0;
        tk.output += tokens.output ?? 0;
        tk.cacheRead += tokens.cacheRead ?? 0;
        tk.cacheWrite += tokens.cacheWrite ?? 0;
      }
      check();
      return usd;
    },
    tokens() {
      return { ...tk };
    },
    totalUsd() {
      return usd;
    },
    lastLocalUsd() {
      return lastLocal;
    },
    replaceLastLocalUsd(reportedUsd) {
      usd += reportedUsd - lastLocal;
      lastLocal = 0;
      check();
      return usd;
    },
    isExceeded() {
      return exceeded;
    },
    remainingUsd() {
      return opts.budgetUsdMax - usd;
    },
    onExceeded(cb) {
      listeners.push(cb);
    },
  };
}
