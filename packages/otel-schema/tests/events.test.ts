import { describe, it, expect } from 'vitest';
import { EventType, SourceSystem, computeEventId } from '../src/events.js';
import type { NormalizedEvent } from '../src/events.js';

describe('EventType enum', () => {
  it('has all required values', () => {
    expect(EventType.USER_PROMPT).toBe('USER_PROMPT');
    expect(EventType.AI_RESPONSE).toBe('AI_RESPONSE');
    expect(EventType.TOOL_CALL).toBe('TOOL_CALL');
    expect(EventType.TOOL_RESULT).toBe('TOOL_RESULT');
    expect(EventType.API_REQUEST_METADATA).toBe('API_REQUEST_METADATA');
  });
});

describe('SourceSystem enum', () => {
  it('has all required values', () => {
    expect(SourceSystem.CLAUDE_CODE).toBe('CLAUDE_CODE');
    expect(SourceSystem.CLAUDE_COWORK).toBe('CLAUDE_COWORK');
    expect(SourceSystem.CHATGPT_ENTERPRISE).toBe('CHATGPT_ENTERPRISE');
    expect(SourceSystem.OPENAI_CODEX).toBe('OPENAI_CODEX');
  });
});

describe('computeEventId', () => {
  const baseFields: Pick<
    NormalizedEvent,
    'orgId' | 'sessionId' | 'promptId' | 'eventType' | 'timestampMs' | 'toolName'
  > = {
    orgId: 'org-1',
    sessionId: 'sess-1',
    promptId: 'req-1',
    eventType: EventType.USER_PROMPT,
    timestampMs: BigInt(1700000000000),
    toolName: null,
  };

  it('returns a 64-character hex sha256 hash', () => {
    const id = computeEventId(baseFields);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic', () => {
    expect(computeEventId(baseFields)).toBe(computeEventId(baseFields));
  });

  it('includes toolName in hash (tool call dedup)', () => {
    const withTool1 = { ...baseFields, eventType: EventType.TOOL_CALL, toolName: 'bash' };
    const withTool2 = { ...baseFields, eventType: EventType.TOOL_CALL, toolName: 'read_file' };
    expect(computeEventId(withTool1)).not.toBe(computeEventId(withTool2));
  });

  it('treats null sessionId and null promptId differently from empty string positions', () => {
    // Pipe separator ensures null fields don't collide with adjacent fields.
    const nullSession = { ...baseFields, sessionId: null, promptId: 'abc' };
    const nullPrompt = { ...baseFields, sessionId: 'abc', promptId: null };
    expect(computeEventId(nullSession)).not.toBe(computeEventId(nullPrompt));
  });
});
