import { createHash } from 'node:crypto';

export enum EventType {
  USER_PROMPT = 'USER_PROMPT',
  AI_RESPONSE = 'AI_RESPONSE',
  TOOL_CALL = 'TOOL_CALL',
  TOOL_RESULT = 'TOOL_RESULT',
  API_REQUEST_METADATA = 'API_REQUEST_METADATA',
}

export enum SourceSystem {
  CLAUDE_CODE = 'CLAUDE_CODE',
  CLAUDE_COWORK = 'CLAUDE_COWORK',
  CHATGPT_ENTERPRISE = 'CHATGPT_ENTERPRISE',
  OPENAI_CODEX = 'OPENAI_CODEX',
}

export interface NormalizedEvent {
  orgId: string;
  sourceSystem: SourceSystem;
  userId: string | null;
  sessionId: string | null;
  promptId: string | null;
  eventType: EventType;
  timestampMs: bigint;
  promptText: string | null;
  responseText: string | null;
  toolName: string | null;
  toolParameters: Record<string, unknown> | null;
  toolSuccess: boolean | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  modelId: string | null;
  costUsd: number | null;
}

/**
 * Deterministic dedup key for a normalized event.
 * Pipe separator prevents collisions between adjacent nullable fields.
 * toolName included to distinguish multiple tool calls within one prompt turn.
 */
export function computeEventId(
  event: Pick<
    NormalizedEvent,
    'orgId' | 'sessionId' | 'promptId' | 'eventType' | 'timestampMs' | 'toolName'
  >,
): string {
  const raw = [
    event.orgId,
    event.sessionId ?? '',
    event.promptId ?? '',
    event.eventType,
    String(event.timestampMs),
    event.toolName ?? '',
  ].join('|');

  return createHash('sha256').update(raw).digest('hex');
}
