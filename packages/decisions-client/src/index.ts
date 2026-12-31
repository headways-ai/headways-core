import { z } from 'zod';
import { SOURCE_SEMANTIC_MAX_INPUT_BYTES } from '@headways/workspace-types';

export const DECISIONS_TIMEOUT_MS = 20_000;
export const DECISIONS_MAX_ATTEMPTS = 3;
export const DECISIONS_MAX_RESPONSE_BYTES = 64 * 1024;

const predicateAnswerSchema = z.object({
  type: z.literal('predicate'),
  name: z.string(),
  probability: z.number().min(0).max(1),
});
const refusalAnswerSchema = z.object({
  type: z.literal('refusal'),
  name: z.string().nullable().optional(),
});
const answerSchema = z.union([predicateAnswerSchema, refusalAnswerSchema]);
const usageSchema = z.object({
  input_tokens: z.number().optional(),
  output_tokens: z.number().optional(),
  total_tokens: z.number().optional(),
  input_tokens_details: z.record(z.string(), z.unknown()).optional(),
  output_tokens_details: z.record(z.string(), z.unknown()).optional(),
});
const decisionResponseSchema = z.object({
  model: z.string(),
  answers: z.array(answerSchema).min(1),
  usage: usageSchema.optional(),
});

export type RelevanceResult =
  | {
      kind: 'ok';
      probability: number;
      model: string;
      usage: Record<string, unknown>;
    }
  | { kind: 'refused'; model: string }
  | { kind: 'retryable'; reason: string; retryAfterSeconds: number }
  | { kind: 'fatal'; code: string; reason: string };

export type SemanticProviderConfig = {
  endpoint: string;
  model: string;
  apiKey: string;
};

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

function validProviderEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) return false;
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

async function discardResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Body cleanup is best effort; the status classification still wins.
  }
}

async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
): Promise<string | null> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  let failed = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (failed) {
      try {
        await reader.cancel();
      } catch {
        // Response cleanup is best effort on a read error.
      }
    }
    reader.releaseLock();
  }
}

function retryAfterFrom(response: Response): number {
  const raw = response.headers.get('retry-after');
  const seconds = raw ? Number(raw) : NaN;
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(300, Math.ceil(seconds));
  return 5;
}

/**
 * One logical provider attempt. Timeouts, 429s and 5xx are retryable; auth,
 * schema and refusal are not silently successful. The parent owns backoff/attempt numbering so a long
 * wait never holds a scarce evaluation slot. Callers run this from the worker's
 * `source-evaluate` DBOS queue, which is the shared provider limit.
 */
export async function classifySourceRelevance(
  args: SemanticProviderConfig & {
    instructions: string;
    input: string;
    questionName: string;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
  },
): Promise<RelevanceResult> {
  const endpoint = typeof args.endpoint === 'string' ? args.endpoint.trim() : '';
  const apiKey = typeof args.apiKey === 'string' ? args.apiKey.trim() : '';
  const model = typeof args.model === 'string' ? args.model.trim() : '';
  if (!endpoint || !apiKey || !model)
    return {
      kind: 'fatal',
      code: 'provider_unavailable',
      reason: 'semantic provider is not configured',
    };
  if (!validProviderEndpoint(endpoint))
    return {
      kind: 'fatal',
      code: 'provider_unavailable',
      reason: 'semantic provider endpoint is invalid',
    };
  if (Buffer.byteLength(args.input, 'utf8') > SOURCE_SEMANTIC_MAX_INPUT_BYTES) {
    return { kind: 'fatal', code: 'input_too_large', reason: 'semantic input exceeds 512 KiB' };
  }
  if (args.signal?.aborted) {
    return { kind: 'retryable', reason: 'provider_timeout', retryAfterSeconds: 1 };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DECISIONS_TIMEOUT_MS);
    const abort = () => controller.abort();
    args.signal?.addEventListener('abort', abort, { once: true });
    let body: string;
    try {
      const response = await (args.fetchImpl ?? fetch)(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model,
          input: args.input,
          questions: [
            {
              type: 'predicate',
              name: args.questionName,
              instructions: args.instructions,
            },
          ],
        }),
        signal: controller.signal,
        redirect: 'error',
      });

      if (response.status === 429 || response.status >= 500) {
        await discardResponseBody(response);
        return {
          kind: 'retryable',
          reason: `provider_http_${response.status}`,
          retryAfterSeconds: retryAfterFrom(response),
        };
      }
      if (response.status === 401 || response.status === 403) {
        await discardResponseBody(response);
        return { kind: 'fatal', code: 'provider_auth', reason: `provider_http_${response.status}` };
      }
      if (response.status === 400 || response.status === 422) {
        await discardResponseBody(response);
        return {
          kind: 'fatal',
          code: 'provider_rejected',
          reason: `provider_http_${response.status}`,
        };
      }
      if (!response.ok) {
        await discardResponseBody(response);
        return {
          kind: 'fatal',
          code: 'provider_error',
          reason: `provider_http_${response.status}`,
        };
      }

      const bounded = await readBoundedResponseText(response, DECISIONS_MAX_RESPONSE_BYTES);
      if (bounded === null) {
        return { kind: 'fatal', code: 'provider_malformed', reason: 'response exceeds size limit' };
      }
      body = bounded;
    } finally {
      clearTimeout(timer);
      args.signal?.removeEventListener('abort', abort);
    }

    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return {
        kind: 'fatal',
        code: 'provider_malformed',
        reason: 'response failed schema validation',
      };
    }
    const parsed = decisionResponseSchema.safeParse(json);
    if (!parsed.success) {
      return {
        kind: 'fatal',
        code: 'provider_malformed',
        reason: 'response failed schema validation',
      };
    }
    const answer = parsed.data.answers.find(
      (candidate) => candidate.name === args.questionName || candidate.name == null,
    );
    if (!answer || answer.type === 'refusal') {
      return { kind: 'refused', model: parsed.data.model };
    }
    return {
      kind: 'ok',
      probability: answer.probability,
      model: parsed.data.model,
      usage: (parsed.data.usage ?? {}) as Record<string, unknown>,
    };
  } catch (error) {
    const aborted = (error as { name?: string }).name === 'AbortError';
    return {
      kind: 'retryable',
      reason: aborted ? 'provider_timeout' : 'provider_network',
      retryAfterSeconds: aborted ? 1 : 5,
    };
  }
}

/** Full-jitter backoff, 1s base capped at 60s. */
export function backoffSeconds(attempt: number, random = Math.random): number {
  const ceiling = Math.min(60, Math.max(1, 2 ** Math.max(0, attempt - 1)));
  return 1 + Math.floor(random() * ceiling);
}
