import type {
  PullConnector,
  PullResult,
  SourceCredential,
  NormalizedEvent,
} from '@headways/otel-schema';
import { EventType, SourceSystem } from '@headways/otel-schema';

interface OpenAIActivity {
  id: string;
  created_at: number;
  conversation_id: string;
  message_id: string | null;
  user_id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  model: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
  };
}

interface OpenAIActivitiesResponse {
  object: string;
  data: OpenAIActivity[];
  has_more: boolean;
  next_cursor: string | null;
}

export class OpenAIComplianceConnector implements PullConnector {
  readonly sourceSystem = SourceSystem.CHATGPT_ENTERPRISE;

  async pull(
    orgId: string,
    credential: SourceCredential,
    cursor: string | null,
  ): Promise<PullResult> {
    const url = new URL('https://api.openai.com/v1/compliance/activities');
    url.searchParams.set('limit', '100');

    if (cursor !== null) {
      url.searchParams.set('after', cursor);
    } else {
      // Default: start from 30 days ago
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      url.searchParams.set('after', thirtyDaysAgo.toISOString());
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${credential.secretValue}`,
      },
    });

    if (response.status === 401 || response.status === 403) {
      throw new Error(`CREDENTIAL_ERROR: ${response.status}`);
    }

    if (!response.ok) {
      throw new Error(`OpenAI Compliance API error: ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as OpenAIActivitiesResponse;

    if (!data.data || data.data.length === 0) {
      return { events: [], nextCursor: null, hasMore: false };
    }

    const events: NormalizedEvent[] = data.data.map((item) => {
      let eventType: EventType;
      if (item.role === 'user') {
        eventType = EventType.USER_PROMPT;
      } else if (item.role === 'assistant') {
        eventType = EventType.AI_RESPONSE;
      } else {
        eventType = EventType.API_REQUEST_METADATA;
      }

      return {
        orgId,
        sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
        userId: item.user_id,
        sessionId: item.conversation_id,
        promptId: item.message_id ?? item.id,
        eventType,
        timestampMs: BigInt(item.created_at * 1000),
        promptText: eventType === EventType.USER_PROMPT ? item.content : null,
        responseText: eventType === EventType.AI_RESPONSE ? item.content : null,
        toolName: null,
        toolParameters: null,
        toolSuccess: null,
        inputTokens: item.usage?.prompt_tokens ?? null,
        outputTokens: item.usage?.completion_tokens ?? null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
        modelId: item.model,
        costUsd: null,
      };
    });

    return {
      events,
      nextCursor: data.next_cursor ?? null,
      hasMore: data.has_more,
      rawPage: data,
    };
  }
}
