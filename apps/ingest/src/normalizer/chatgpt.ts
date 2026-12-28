import { EventType, type NormalizedEvent, SourceSystem } from '@headways/otel-schema';

/**
 * Normalizes an OpenAI Compliance JSONL line into a NormalizedEvent.
 * Returns null if required fields (eventType, timestampMs) cannot be determined.
 *
 * JSONL format reference:
 *   { conversation_id, message_id, id, user_id, user.email, role, created_at,
 *     content, model, usage: { prompt_tokens, completion_tokens } }
 */
export function normalizeChatGpt(
  orgId: string,
  line: Record<string, unknown>,
): NormalizedEvent | null {
  // --- Event type ---
  const role = line.role;
  let eventType: EventType;
  if (role === 'user') {
    eventType = EventType.USER_PROMPT;
  } else if (role === 'assistant') {
    eventType = EventType.AI_RESPONSE;
  } else {
    eventType = EventType.API_REQUEST_METADATA;
  }

  // --- Timestamp ---
  const createdAt = line.created_at;
  if (createdAt == null) return null;

  let timestampMs: bigint;
  if (typeof createdAt === 'number') {
    // Unix timestamp in seconds
    timestampMs = BigInt(Math.floor(createdAt * 1000));
  } else if (typeof createdAt === 'string') {
    const parsed = Date.parse(createdAt);
    if (isNaN(parsed)) return null;
    timestampMs = BigInt(parsed);
  } else {
    return null;
  }

  // --- Optional fields ---
  const sessionId = typeof line.conversation_id === 'string' ? line.conversation_id : null;
  const promptId =
    typeof line.message_id === 'string'
      ? line.message_id
      : typeof line.id === 'string'
        ? line.id
        : null;

  // user_id or nested user.email
  let userId: string | null = null;
  if (typeof line.user_id === 'string') {
    userId = line.user_id;
  } else if (line.user && typeof line.user === 'object') {
    const user = line.user as Record<string, unknown>;
    if (typeof user.email === 'string') userId = user.email;
  }

  const content = typeof line.content === 'string' ? line.content : null;
  const promptText = eventType === EventType.USER_PROMPT ? content : null;
  const responseText = eventType === EventType.AI_RESPONSE ? content : null;
  const modelId = typeof line.model === 'string' ? line.model : null;

  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  if (line.usage && typeof line.usage === 'object') {
    const usage = line.usage as Record<string, unknown>;
    if (typeof usage.prompt_tokens === 'number') inputTokens = usage.prompt_tokens;
    if (typeof usage.completion_tokens === 'number') outputTokens = usage.completion_tokens;
  }

  return {
    orgId,
    sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
    userId,
    sessionId,
    promptId,
    eventType,
    timestampMs,
    promptText,
    responseText,
    toolName: null,
    toolParameters: null,
    toolSuccess: null,
    inputTokens,
    outputTokens,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    modelId,
    costUsd: null,
  };
}
