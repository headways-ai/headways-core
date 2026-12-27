/** Provider usage preservation and normalization shared by API, web and worker.
 *  No I/O: absent provider fields stay undefined, never implicit zero. */

/** Split a provider input-token total into fresh/read/write buckets. OpenAI and
 *  Gemini report the cache fields as slices of the total; Anthropic-protocol
 *  endpoints report `input_tokens` as the exclusive remainder — the
 *  slices-exceed-total branch normalizes the latter without emitting a negative
 *  input. Never throws: a silent usage-shape change must not fail a live run. */
export function partitionInputTokens(args: {
  total: number;
  cacheRead?: number;
  cacheWrite?: number;
  provider: string;
}): { inputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } {
  const total = Math.max(0, args.total);
  const cacheReadTokens = Math.max(0, args.cacheRead ?? 0);
  const cacheWriteTokens = Math.max(0, args.cacheWrite ?? 0);

  // Slice reading: cache buckets are carved out of the total (OpenAI/Gemini).
  if (cacheReadTokens + cacheWriteTokens <= total) {
    return {
      inputTokens: total - cacheReadTokens - cacheWriteTokens,
      cacheReadTokens,
      cacheWriteTokens,
    };
  }

  // Remainder reading: the slices exceed the total, so `input_tokens` is
  // already exclusive (Anthropic-protocol semantics) — do not subtract again.
  console.warn(
    `[usage-partition] ${args.provider}: cache tokens (read=${cacheReadTokens} write=${cacheWriteTokens}) ` +
      `exceed input total (${total}); treating input_tokens as the exclusive remainder`,
  );
  return { inputTokens: total, cacheReadTokens, cacheWriteTokens };
}

// ── Feature 020: provider usage preservation and normalization ─────────────

export type ExtractedUsage = {
  /** True when the provider returned a usage object, even with missing fields. */
  usageReported: boolean;
  usage: {
    inputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    outputTokens?: number;
  } | null;
};

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined;
}

function pick(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = nonNegativeInteger(record[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * Read the Anthropic-shaped `usage` object that every gateway response carries
 * (native Anthropic, or translated OpenAI Responses / Gemini). Absent fields stay
 * undefined — never implicit zero.
 */
export function extractAnthropicUsage(payload: unknown): ExtractedUsage {
  if (typeof payload !== 'object' || payload === null) return { usageReported: false, usage: null };
  const usage = (payload as Record<string, unknown>).usage;
  if (typeof usage !== 'object' || usage === null || Array.isArray(usage)) {
    return { usageReported: false, usage: null };
  }
  const record = usage as Record<string, unknown>;
  const extracted = {
    inputTokens: pick(record, ['input_tokens']),
    cacheReadTokens: pick(record, ['cache_read_input_tokens']),
    cacheWriteTokens: pick(record, ['cache_creation_input_tokens']),
    outputTokens: pick(record, ['output_tokens']),
  };
  return { usageReported: true, usage: extracted };
}

/**
 * Normalize a provider-native usage object. Cache fields are slices of the input
 * total for OpenAI/Gemini; Anthropic reports `input_tokens` as the exclusive
 * remainder. Reasoning/thinking tokens are part of `output_tokens` for both
 * OpenAI Responses and Gemini, so they are not added twice.
 */
export function extractProviderUsage(provider: string, payload: unknown): ExtractedUsage {
  if (typeof payload !== 'object' || payload === null) return { usageReported: false, usage: null };
  const record = payload as Record<string, unknown>;

  if (provider === 'gemini') {
    const usage = record.usageMetadata;
    if (typeof usage !== 'object' || usage === null) return { usageReported: false, usage: null };
    const meta = usage as Record<string, unknown>;
    const total = nonNegativeInteger(meta.promptTokenCount);
    const cached = nonNegativeInteger(meta.cachedContentTokenCount);
    const output = nonNegativeInteger(meta.candidatesTokenCount);
    const thoughts = nonNegativeInteger(meta.thoughtsTokenCount);
    if (total === undefined && cached === undefined && output === undefined) {
      return { usageReported: true, usage: {} };
    }
    if (total === undefined) {
      return { usageReported: true, usage: { cacheReadTokens: cached, outputTokens: output } };
    }
    const partitioned = partitionInputTokens({
      total,
      cacheRead: cached,
      provider: 'gemini',
    });
    return {
      usageReported: true,
      usage: {
        inputTokens: partitioned.inputTokens,
        cacheReadTokens: partitioned.cacheReadTokens,
        cacheWriteTokens: 0,
        outputTokens:
          output === undefined && thoughts === undefined
            ? undefined
            : (output ?? 0) + (thoughts ?? 0),
      },
    };
  }

  if (provider === 'openai') {
    const usage = record.usage;
    if (typeof usage !== 'object' || usage === null) return { usageReported: false, usage: null };
    const recordUsage = usage as Record<string, unknown>;
    // Responses uses input_tokens/output_tokens; Chat Completions uses
    // prompt_tokens/completion_tokens. Keep both, never invent a zero.
    const total = pick(recordUsage, ['input_tokens', 'prompt_tokens']);
    const details = (
      typeof recordUsage.input_tokens_details === 'object' && recordUsage.input_tokens_details
        ? recordUsage.input_tokens_details
        : recordUsage.prompt_tokens_details
    ) as Record<string, unknown> | null | undefined;
    const detailRecord = details ?? {};
    const cached = nonNegativeInteger(detailRecord.cached_tokens);
    const cacheWrite = nonNegativeInteger(detailRecord.cache_write_tokens);
    const output = pick(recordUsage, ['output_tokens', 'completion_tokens']);
    if (total === undefined) {
      return {
        usageReported: true,
        usage: { cacheReadTokens: cached, cacheWriteTokens: cacheWrite, outputTokens: output },
      };
    }
    const partitioned = partitionInputTokens({
      total,
      cacheRead: cached,
      cacheWrite,
      provider: 'openai',
    });
    return {
      usageReported: true,
      usage: {
        inputTokens: partitioned.inputTokens,
        cacheReadTokens: partitioned.cacheReadTokens,
        cacheWriteTokens: partitioned.cacheWriteTokens,
        outputTokens: output,
      },
    };
  }

  return extractAnthropicUsage(payload);
}
