import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OpenAIComplianceConnector } from '@headways/connector-openai';
import { EventType, SourceSystem } from '@headways/otel-schema';
import type { SourceCredential } from '@headways/otel-schema';

const credential: SourceCredential = {
  sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
  secretValue: 'sk-openai-test-key',
};

function makeItem(overrides = {}) {
  return {
    id: 'act-001',
    created_at: 1705320000, // 2024-01-15T12:00:00Z unix
    conversation_id: 'conv-001',
    message_id: 'msg-001',
    user_id: 'bob@acme.com',
    role: 'user',
    content: 'Hello GPT',
    model: 'gpt-4o',
    usage: { prompt_tokens: 10, completion_tokens: 0 },
    ...overrides,
  };
}

function mockFetch(data: object, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? 'OK' : 'Error',
      json: async () => data,
    }),
  );
}

describe('OpenAIComplianceConnector', () => {
  const connector = new OpenAIComplianceConnector();

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('maps user role to USER_PROMPT with correct fields', async () => {
    mockFetch({ object: 'list', data: [makeItem()], has_more: false, next_cursor: null });

    const result = await connector.pull('org-2', credential, null);

    expect(result.events).toHaveLength(1);
    const event = result.events[0];
    expect(event.eventType).toBe(EventType.USER_PROMPT);
    expect(event.userId).toBe('bob@acme.com');
    expect(event.sessionId).toBe('conv-001');
    expect(event.promptId).toBe('msg-001');
    expect(event.promptText).toBe('Hello GPT');
    expect(event.responseText).toBeNull();
    expect(event.inputTokens).toBe(10);
    expect(event.cacheReadTokens).toBeNull();
    expect(event.modelId).toBe('gpt-4o');
    expect(event.sourceSystem).toBe(SourceSystem.CHATGPT_ENTERPRISE);
    expect(event.timestampMs).toBe(BigInt(1705320000 * 1000));
  });

  it('maps assistant role to AI_RESPONSE', async () => {
    const item = makeItem({
      role: 'assistant',
      content: 'Hi there',
      usage: { prompt_tokens: 5, completion_tokens: 20 },
    });
    mockFetch({ object: 'list', data: [item], has_more: false, next_cursor: null });

    const result = await connector.pull('org-2', credential, null);
    const event = result.events[0];
    expect(event.eventType).toBe(EventType.AI_RESPONSE);
    expect(event.responseText).toBe('Hi there');
    expect(event.outputTokens).toBe(20);
  });

  it('uses message_id as promptId, falls back to id', async () => {
    const itemWithoutMessageId = makeItem({ message_id: null });
    mockFetch({ object: 'list', data: [itemWithoutMessageId], has_more: false, next_cursor: null });

    const result = await connector.pull('org-2', credential, null);
    expect(result.events[0].promptId).toBe('act-001'); // falls back to item.id
  });

  it('passes cursor as after param', async () => {
    let capturedUrl = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        capturedUrl = url;
        return {
          ok: true,
          status: 200,
          json: async () => ({ object: 'list', data: [], has_more: false, next_cursor: null }),
        };
      }),
    );

    await connector.pull('org-2', credential, 'cursor-abc');
    expect(capturedUrl).toContain('after=cursor-abc');
  });

  it('uses 30-day-ago date when cursor is null', async () => {
    let capturedUrl = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        capturedUrl = url;
        return {
          ok: true,
          status: 200,
          json: async () => ({ object: 'list', data: [], has_more: false, next_cursor: null }),
        };
      }),
    );

    await connector.pull('org-2', credential, null);
    // Should contain an ISO date string (not "cursor-abc")
    expect(capturedUrl).toContain('after=');
    expect(capturedUrl).toMatch(/after=\d{4}-\d{2}-\d{2}/);
  });

  it('returns empty result when data array is empty', async () => {
    mockFetch({ object: 'list', data: [], has_more: false, next_cursor: null });

    const result = await connector.pull('org-2', credential, null);
    expect(result.events).toHaveLength(0);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('advances cursor when has_more is true', async () => {
    mockFetch({
      object: 'list',
      data: [makeItem()],
      has_more: true,
      next_cursor: 'cursor-next-100',
    });

    const result = await connector.pull('org-2', credential, null);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe('cursor-next-100');
  });

  it('throws CREDENTIAL_ERROR on 401', async () => {
    mockFetch({}, 401);
    await expect(connector.pull('org-2', credential, null)).rejects.toThrow(
      'CREDENTIAL_ERROR: 401',
    );
  });

  it('throws CREDENTIAL_ERROR on 403', async () => {
    mockFetch({}, 403);
    await expect(connector.pull('org-2', credential, null)).rejects.toThrow(
      'CREDENTIAL_ERROR: 403',
    );
  });
});
