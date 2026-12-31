import { describe, expect, it } from 'vitest';
import { EventType, SourceSystem } from '@headways/otel-schema';
import { normalize } from '../../src/normalizer/index.js';

function attr(key: string, value: string) {
  return { key, value: { stringValue: value } };
}

const claudeRecord = {
  timeUnixNano: '1700000000000000000',
  attributes: [attr('event.name', 'gen_ai.user.message'), attr('gen_ai.prompt', 'Hello Claude')],
};

const chatGptLine = {
  conversation_id: 'conv-1',
  message_id: 'msg-1',
  user_id: 'bob@example.com',
  role: 'user',
  content: 'Hello GPT',
  created_at: 1700000000,
};

describe('normalize dispatch and skip behavior', () => {
  it('routes Claude Code and Cowork records to the Claude normalizer', () => {
    for (const sourceSystem of [SourceSystem.CLAUDE_CODE, SourceSystem.CLAUDE_COWORK]) {
      const event = normalize('org-1', sourceSystem, claudeRecord);
      expect(event).not.toBeNull();
      expect(event!.sourceSystem).toBe(sourceSystem);
      expect(event!.eventType).toBe(EventType.USER_PROMPT);
      expect(event!.promptText).toBe('Hello Claude');
    }
  });

  it('routes ChatGPT Enterprise records to the ChatGPT normalizer', () => {
    const event = normalize('org-2', SourceSystem.CHATGPT_ENTERPRISE, chatGptLine);
    expect(event).not.toBeNull();
    expect(event!.sourceSystem).toBe(SourceSystem.CHATGPT_ENTERPRISE);
    expect(event!.eventType).toBe(EventType.USER_PROMPT);
    expect(event!.promptText).toBe('Hello GPT');
  });

  it('skips unsupported source systems and non-object records', () => {
    expect(normalize('org-1', SourceSystem.OPENAI_CODEX, claudeRecord)).toBeNull();
    expect(normalize('org-1', 'UNKNOWN_SOURCE' as SourceSystem, claudeRecord)).toBeNull();
    expect(normalize('org-1', SourceSystem.CLAUDE_CODE, null)).toBeNull();
    expect(normalize('org-1', SourceSystem.CLAUDE_CODE, 'not-an-object')).toBeNull();
    expect(normalize('org-1', SourceSystem.CHATGPT_ENTERPRISE, null)).toBeNull();
    expect(normalize('org-1', SourceSystem.CHATGPT_ENTERPRISE, 'not-an-object')).toBeNull();
  });
});

describe('malformed normalized records are skipped without throwing', () => {
  it('skips Claude records with an unparsable timestamp', () => {
    expect(
      normalize('org-1', SourceSystem.CLAUDE_CODE, { ...claudeRecord, timeUnixNano: 'bad' }),
    ).toBeNull();
    expect(normalize('org-1', SourceSystem.CLAUDE_CODE, { attributes: [] })).toBeNull();
  });

  it('skips ChatGPT records with missing or unparsable timestamps', () => {
    expect(
      normalize('org-2', SourceSystem.CHATGPT_ENTERPRISE, { ...chatGptLine, created_at: 'bad' }),
    ).toBeNull();
    const { created_at: _createdAt, ...withoutTimestamp } = chatGptLine;
    expect(normalize('org-2', SourceSystem.CHATGPT_ENTERPRISE, withoutTimestamp)).toBeNull();
  });

  it('keeps a tool-call event but drops malformed tool parameters', () => {
    const record = {
      timeUnixNano: '1700000000000000000',
      attributes: [
        attr('event.name', 'gen_ai.tool.call'),
        attr('gen_ai.tool.name', 'bash'),
        attr('gen_ai.tool.parameters', '{not-json'),
      ],
    };
    const event = normalize('org-1', SourceSystem.CLAUDE_CODE, record);
    expect(event).not.toBeNull();
    expect(event!.eventType).toBe(EventType.TOOL_CALL);
    expect(event!.toolName).toBe('bash');
    expect(event!.toolParameters).toBeNull();
  });
});
