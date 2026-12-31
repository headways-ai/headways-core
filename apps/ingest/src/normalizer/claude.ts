import { EventType, type NormalizedEvent, SourceSystem } from '@headways/otel-schema';

/**
 * Extracts a string value from an OTEL key-value attribute array.
 * OTEL attributes are shaped as: [{ key: string, value: { stringValue?: string, ... } }]
 */
function getAttr(attributes: unknown[], key: string): string | undefined {
  if (!Array.isArray(attributes)) return undefined;
  for (const attr of attributes) {
    if (attr && typeof attr === 'object' && (attr as Record<string, unknown>).key === key) {
      const value = (attr as Record<string, unknown>).value;
      if (value && typeof value === 'object') {
        const v = value as Record<string, unknown>;
        if (typeof v.stringValue === 'string') return v.stringValue;
        if (typeof v.intValue !== 'undefined') return String(v.intValue);
        if (typeof v.doubleValue !== 'undefined') return String(v.doubleValue);
        if (typeof v.boolValue !== 'undefined') return String(v.boolValue);
      }
    }
  }
  return undefined;
}

/**
 * Normalizes a Claude Code / Claude Cowork OTEL log record into a NormalizedEvent.
 * Returns null if required fields (orgId, eventType, timestampMs) cannot be determined.
 */
export function normalizeClaude(
  orgId: string,
  sourceSystem: SourceSystem,
  logRecord: unknown,
): NormalizedEvent | null {
  if (!logRecord || typeof logRecord !== 'object') return null;

  const rec = logRecord as Record<string, unknown>;
  const attributes: unknown[] = Array.isArray(rec.attributes) ? rec.attributes : [];

  // --- Timestamp ---
  // timeUnixNano is a string (proto3 int64) or number
  const timeUnixNanoRaw = rec.timeUnixNano ?? rec.time_unix_nano;
  if (timeUnixNanoRaw == null) return null;

  let timestampMs: bigint;
  try {
    timestampMs = BigInt(String(timeUnixNanoRaw)) / BigInt(1_000_000);
  } catch {
    return null;
  }

  // --- Event type ---
  const eventName = getAttr(attributes, 'event.name') ?? (rec.name as string | undefined);

  let eventType: EventType;
  if (eventName === 'gen_ai.user.message' || getAttr(attributes, 'gen_ai.prompt') != null) {
    eventType = EventType.USER_PROMPT;
  } else if (
    eventName === 'gen_ai.assistant.message' ||
    getAttr(attributes, 'gen_ai.completion') != null
  ) {
    eventType = EventType.AI_RESPONSE;
  } else if (eventName === 'gen_ai.tool.call') {
    eventType = EventType.TOOL_CALL;
  } else if (eventName === 'gen_ai.tool.result') {
    eventType = EventType.TOOL_RESULT;
  } else {
    eventType = EventType.API_REQUEST_METADATA;
  }

  // --- Optional fields ---
  const userId = getAttr(attributes, 'user.email') ?? null;
  const sessionId =
    getAttr(attributes, 'session.id') ?? getAttr(attributes, 'gen_ai.conversation.id') ?? null;
  const promptId =
    getAttr(attributes, 'gen_ai.request.id') ?? getAttr(attributes, 'prompt.id') ?? null;
  const promptText = getAttr(attributes, 'gen_ai.prompt') ?? null;
  const responseText = getAttr(attributes, 'gen_ai.completion') ?? null;
  const toolName = getAttr(attributes, 'gen_ai.tool.name') ?? null;
  const modelId =
    getAttr(attributes, 'gen_ai.request.model') ??
    getAttr(attributes, 'gen_ai.response.model') ??
    null;

  const inputTokensRaw = getAttr(attributes, 'gen_ai.usage.input_tokens');
  const outputTokensRaw = getAttr(attributes, 'gen_ai.usage.output_tokens');
  const cacheReadTokensRaw = getAttr(attributes, 'gen_ai.usage.cache_read_input_tokens');
  const cacheCreationTokensRaw = getAttr(attributes, 'gen_ai.usage.cache_creation_input_tokens');
  const costUsdRaw = getAttr(attributes, 'cost_usd');
  const toolParamsRaw = getAttr(attributes, 'gen_ai.tool.parameters');

  let toolParameters: Record<string, unknown> | null = null;
  if (toolParamsRaw != null) {
    try {
      toolParameters = JSON.parse(toolParamsRaw) as Record<string, unknown>;
    } catch {
      toolParameters = null;
    }
  }

  return {
    orgId,
    sourceSystem,
    userId,
    sessionId,
    promptId,
    eventType,
    timestampMs,
    promptText,
    responseText,
    toolName,
    toolParameters,
    toolSuccess: null,
    inputTokens: inputTokensRaw != null ? Number(inputTokensRaw) : null,
    outputTokens: outputTokensRaw != null ? Number(outputTokensRaw) : null,
    cacheReadTokens: cacheReadTokensRaw != null ? Number(cacheReadTokensRaw) : null,
    cacheCreationTokens: cacheCreationTokensRaw != null ? Number(cacheCreationTokensRaw) : null,
    modelId,
    costUsd: costUsdRaw != null ? Number(costUsdRaw) : null,
  };
}
