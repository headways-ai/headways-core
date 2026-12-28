import { describe, it, expect } from 'vitest';
import { normalizeClaude } from '../../src/normalizer/claude.js';
import { normalizeChatGpt } from '../../src/normalizer/chatgpt.js';
import { EventType, SourceSystem, computeEventId } from '@headways/otel-schema';

function attr(key: string, value: string | number | boolean) {
  if (typeof value === 'string') return { key, value: { stringValue: value } };
  if (typeof value === 'number') return { key, value: { doubleValue: value } };
  return { key, value: { boolValue: value } };
}

const BASE_LOG_RECORD = {
  timeUnixNano: '1700000000000000000', // 1700000000000 ms
  attributes: [
    attr('user.email', 'alice@example.com'),
    attr('session.id', 'sess-001'),
    attr('gen_ai.request.id', 'req-001'),
    attr('event.name', 'gen_ai.user.message'),
    attr('gen_ai.prompt', 'Hello Claude'),
    attr('gen_ai.usage.input_tokens', 10),
    attr('gen_ai.usage.output_tokens', 20),
    attr('gen_ai.request.model', 'claude-3-5-sonnet-20241022'),
  ],
};

describe('normalizeClaude', () => {
  it('maps user message to USER_PROMPT', () => {
    const result = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, BASE_LOG_RECORD);
    expect(result).not.toBeNull();
    expect(result!.eventType).toBe(EventType.USER_PROMPT);
    expect(result!.userId).toBe('alice@example.com');
    expect(result!.sessionId).toBe('sess-001');
    expect(result!.promptId).toBe('req-001');
    expect(result!.promptText).toBe('Hello Claude');
    expect(result!.inputTokens).toBe(10);
    expect(result!.outputTokens).toBe(20);
    expect(result!.modelId).toBe('claude-3-5-sonnet-20241022');
    expect(result!.timestampMs).toBe(BigInt(1700000000000));
  });

  it('maps assistant message to AI_RESPONSE', () => {
    const record = {
      ...BASE_LOG_RECORD,
      attributes: [
        ...BASE_LOG_RECORD.attributes.filter(
          (a) => a.key !== 'event.name' && a.key !== 'gen_ai.prompt',
        ),
        attr('event.name', 'gen_ai.assistant.message'),
        attr('gen_ai.completion', 'I am Claude'),
      ],
    };
    const result = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, record);
    expect(result!.eventType).toBe(EventType.AI_RESPONSE);
    expect(result!.responseText).toBe('I am Claude');
  });

  it('maps tool call event to TOOL_CALL', () => {
    const record = {
      ...BASE_LOG_RECORD,
      attributes: [
        // Remove gen_ai.prompt and gen_ai.user.message so they don't override event.name detection
        ...BASE_LOG_RECORD.attributes.filter(
          (a) => a.key !== 'event.name' && a.key !== 'gen_ai.prompt',
        ),
        attr('event.name', 'gen_ai.tool.call'),
        attr('gen_ai.tool.name', 'bash'),
      ],
    };
    const result = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, record);
    expect(result!.eventType).toBe(EventType.TOOL_CALL);
    expect(result!.toolName).toBe('bash');
  });

  it('returns null when required fields are missing', () => {
    const result = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, { attributes: [] });
    expect(result).toBeNull();
  });

  it('event_id is deterministic for same inputs', () => {
    const r1 = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, BASE_LOG_RECORD)!;
    const r2 = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, BASE_LOG_RECORD)!;
    expect(computeEventId(r1)).toBe(computeEventId(r2));
  });

  it('event_id differs when promptId changes', () => {
    const r1 = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, BASE_LOG_RECORD)!;
    const record2 = {
      ...BASE_LOG_RECORD,
      attributes: BASE_LOG_RECORD.attributes.map((a) =>
        a.key === 'gen_ai.request.id' ? attr('gen_ai.request.id', 'req-999') : a,
      ),
    };
    const r2 = normalizeClaude('org-1', SourceSystem.CLAUDE_CODE, record2)!;
    expect(computeEventId(r1)).not.toBe(computeEventId(r2));
  });
});

describe('normalizeChatGpt', () => {
  const BASE_LINE = {
    id: 'act-001',
    conversation_id: 'conv-001',
    message_id: 'msg-001',
    user_id: 'bob@example.com',
    role: 'user',
    content: 'Hello GPT',
    model: 'gpt-4o',
    created_at: 1700000000,
    usage: { prompt_tokens: 5, completion_tokens: 0 },
  };

  it('maps user role to USER_PROMPT', () => {
    const result = normalizeChatGpt('org-2', BASE_LINE);
    expect(result).not.toBeNull();
    expect(result!.eventType).toBe(EventType.USER_PROMPT);
    expect(result!.userId).toBe('bob@example.com');
    expect(result!.sessionId).toBe('conv-001');
    expect(result!.promptId).toBe('msg-001');
    expect(result!.promptText).toBe('Hello GPT');
    expect(result!.timestampMs).toBe(BigInt(1700000000000));
    expect(result!.sourceSystem).toBe(SourceSystem.CHATGPT_ENTERPRISE);
  });

  it('maps assistant role to AI_RESPONSE', () => {
    const line = {
      ...BASE_LINE,
      role: 'assistant',
      content: 'Hi there',
      usage: { prompt_tokens: 5, completion_tokens: 10 },
    };
    const result = normalizeChatGpt('org-2', line);
    expect(result!.eventType).toBe(EventType.AI_RESPONSE);
    expect(result!.responseText).toBe('Hi there');
    expect(result!.outputTokens).toBe(10);
  });

  it('returns null when required fields are missing', () => {
    const result = normalizeChatGpt('org-2', {});
    expect(result).toBeNull();
  });

  it('event_id is deterministic', () => {
    const r1 = normalizeChatGpt('org-2', BASE_LINE)!;
    const r2 = normalizeChatGpt('org-2', BASE_LINE)!;
    expect(computeEventId(r1)).toBe(computeEventId(r2));
  });
});
