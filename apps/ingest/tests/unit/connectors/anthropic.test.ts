import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AnthropicComplianceConnector } from '@headways/connector-anthropic';
import { EventType, SourceSystem } from '@headways/otel-schema';
import type { SourceCredential } from '@headways/otel-schema';

const credential: SourceCredential = {
  sourceSystem: SourceSystem.CLAUDE_CODE,
  secretValue: 'sk-ant-test-key',
};

function makeActivity(overrides = {}) {
  return {
    id: 'act-001',
    type: 'message',
    created_at: '2024-01-15T12:00:00Z',
    user_id: 'alice@acme.com',
    conversation_id: 'conv-001',
    message_id: 'msg-001',
    role: 'user',
    content: 'Hello Claude',
    model: 'claude-3-5-sonnet-20241022',
    usage: {
      input_tokens: 10,
      output_tokens: 0,
      cache_read_input_tokens: 5,
      cache_creation_input_tokens: 2,
    },
    ...overrides,
  };
}

describe('AnthropicComplianceConnector', () => {
  const connector = new AnthropicComplianceConnector();

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('maps user role to USER_PROMPT with correct fields', async () => {
    const activity = makeActivity();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ activities: [activity], has_more: false, last_id: 'act-001' }),
      }),
    );

    const result = await connector.pull('org-1', credential, null);

    expect(result.events).toHaveLength(1);
    const event = result.events[0];
    expect(event.eventType).toBe(EventType.USER_PROMPT);
    expect(event.userId).toBe('alice@acme.com');
    expect(event.sessionId).toBe('conv-001');
    expect(event.promptId).toBe('msg-001');
    expect(event.promptText).toBe('Hello Claude');
    expect(event.responseText).toBeNull();
    expect(event.inputTokens).toBe(10);
    expect(event.cacheReadTokens).toBe(5);
    expect(event.cacheCreationTokens).toBe(2);
    expect(event.modelId).toBe('claude-3-5-sonnet-20241022');
    expect(event.sourceSystem).toBe(SourceSystem.CLAUDE_CODE);
    expect(event.timestampMs).toBe(BigInt(new Date('2024-01-15T12:00:00Z').getTime()));
  });

  it('maps assistant role to AI_RESPONSE', async () => {
    const activity = makeActivity({
      role: 'assistant',
      content: 'I am Claude',
      usage: {
        input_tokens: 0,
        output_tokens: 15,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ activities: [activity], has_more: false, last_id: null }),
      }),
    );

    const result = await connector.pull('org-1', credential, null);
    const event = result.events[0];
    expect(event.eventType).toBe(EventType.AI_RESPONSE);
    expect(event.responseText).toBe('I am Claude');
    expect(event.promptText).toBeNull();
    expect(event.outputTokens).toBe(15);
  });

  it('passes cursor as after_id query param', async () => {
    let capturedUrl = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        capturedUrl = url;
        return {
          ok: true,
          status: 200,
          json: async () => ({ activities: [], has_more: false, last_id: null }),
        };
      }),
    );

    await connector.pull('org-1', credential, 'act-previous-cursor');
    expect(capturedUrl).toContain('after_id=act-previous-cursor');
  });

  it('returns empty result when activities array is empty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ activities: [], has_more: false, last_id: null }),
      }),
    );

    const result = await connector.pull('org-1', credential, null);
    expect(result.events).toHaveLength(0);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('advances cursor when has_more is true', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ activities: [makeActivity()], has_more: true, last_id: 'act-100' }),
      }),
    );

    const result = await connector.pull('org-1', credential, null);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe('act-100');
  });

  it('throws CREDENTIAL_ERROR on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 401, statusText: 'Unauthorized' }),
    );
    await expect(connector.pull('org-1', credential, null)).rejects.toThrow(
      'CREDENTIAL_ERROR: 401',
    );
  });

  it('throws CREDENTIAL_ERROR on 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden' }),
    );
    await expect(connector.pull('org-1', credential, null)).rejects.toThrow(
      'CREDENTIAL_ERROR: 403',
    );
  });
});
