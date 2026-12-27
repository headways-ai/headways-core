/**
 * Token → USD rate shape for a model, as resolved from packages/db's
 * point-in-time `ModelPricing` table (see `getEffectiveModelPricing` /
 * `listCurrentModelPricing`). This module is a DTO only — no lookup table or
 * selection logic lives here; that's DB-query logic and belongs in
 * `packages/db`.
 *
 * Units: USD per 1M tokens.
 */
export type ModelPricing = {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  cacheReadUsdPerMillion?: number;
  cacheWriteUsdPerMillion?: number;
};

/** Request modes a rate can be scoped to. A rate that does not state its mode is ambiguous. */
export type ModelRequestMode = 'sync' | 'batch';

export const MODEL_RATE_UNITS = 'usd_per_million_tokens' as const;
export type ModelRateUnits = typeof MODEL_RATE_UNITS;

/**
 * Immutable, non-secret evidence of the exact rate application used for one
 * attempt. It is retained independently of later catalog edits or deletion —
 * a surviving `modelPricingId` alone is not durable pricing authority.
 */
export type AppliedModelRateSnapshot = {
  pricingId: string;
  provider: string;
  model: string;
  requestMode: ModelRequestMode;
  accountTermsKey: string;
  currency: string;
  units: ModelRateUnits;
  effectiveFrom: string;
  resolvedAt: string;
  authority: 'model_pricing_dimensions_v1';
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  cacheReadUsdPerMillion: number | null;
  cacheWriteUsdPerMillion: number | null;
};

/** Non-cached input, cache read, cache write and output tokens. */
export type NormalizedTokenUsage = {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
};
