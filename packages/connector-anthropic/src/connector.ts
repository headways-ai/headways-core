import type {
  PullConnector,
  PullResult,
  SourceCredential,
  NormalizedEvent,
} from '@headways/otel-schema';
import { EventType, SourceSystem } from '@headways/otel-schema';

interface AnthropicActivity {
  id: string;
  type: string;
  created_at: string;
  user_id: string;
  conversation_id: string;
  message_id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  model: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
}

interface AnthropicActivitiesResponse {
  activities: AnthropicActivity[];
  has_more: boolean;
  last_id: string | null;
}

export class AnthropicComplianceConnector implements PullConnector {
  readonly sourceSystem = SourceSystem.CLAUDE_CODE;

  async pull(
    orgId: string,
    credential: SourceCredential,
    cursor: string | null,
  ): Promise<PullResult> {
    const url = new URL('https://api.anthropic.com/v1/compliance/activities');
    url.searchParams.set('limit', '100');
    if (cursor !== null) {
      url.searchParams.set('after_id', cursor);
    }

    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${credential.secretValue}`,
        'anthropic-version': '2023-06-01',
      },
    });

    if (response.status === 401 || response.status === 403) {
      throw new Error(`CREDENTIAL_ERROR: ${response.status}`);
    }

    if (!response.ok) {
      throw new Error(`Anthropic Compliance API error: ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as AnthropicActivitiesResponse;

    if (!data.activities || data.activities.length === 0) {
      return { events: [], nextCursor: null, hasMore: false };
    }

    const events: NormalizedEvent[] = data.activities.map((activity) => {
      let eventType: EventType;
      if (activity.role === 'user') {
        eventType = EventType.USER_PROMPT;
      } else if (activity.role === 'assistant') {
        eventType = EventType.AI_RESPONSE;
      } else {
        eventType = EventType.API_REQUEST_METADATA;
      }

      return {
        orgId,
        sourceSystem: SourceSystem.CLAUDE_CODE,
        userId: activity.user_id,
        sessionId: activity.conversation_id,
        promptId: activity.message_id,
        eventType,
        timestampMs: BigInt(new Date(activity.created_at).getTime()),
        promptText: eventType === EventType.USER_PROMPT ? activity.content : null,
        responseText: eventType === EventType.AI_RESPONSE ? activity.content : null,
        toolName: null,
        toolParameters: null,
        toolSuccess: null,
        inputTokens: activity.usage?.input_tokens ?? null,
        outputTokens: activity.usage?.output_tokens ?? null,
        cacheReadTokens: activity.usage?.cache_read_input_tokens ?? null,
        cacheCreationTokens: activity.usage?.cache_creation_input_tokens ?? null,
        modelId: activity.model,
        costUsd: null,
      };
    });

    return {
      events,
      nextCursor: data.last_id ?? null,
      hasMore: data.has_more,
      rawPage: data,
    };
  }
}
