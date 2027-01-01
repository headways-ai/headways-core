export const SEMANTIC_EVALUATOR_UNAVAILABLE = 'semantic_evaluator_unavailable' as const;

export type SemanticEvaluationStatus = 'ok' | typeof SEMANTIC_EVALUATOR_UNAVAILABLE;

export type StructuredEvaluationStatus = 'ok' | 'partial_error';

export interface SourceEvent {
  id: string;
  source: string;
  type: string;
  payload: Record<string, unknown>;
}

export interface SourceEvaluationCursor {
  structuredCursor: string | null;
  semanticCursor: string | null;
}

export interface StructuredWatcherMatch {
  watcherId: string;
  eventId: string;
}

export interface StructuredWatcher {
  id: string;
  evaluate(event: SourceEvent): boolean | Promise<boolean>;
}

export interface SemanticWatcherMatch {
  watcherId: string;
  eventId: string;
  score?: number;
}

export type SemanticEvaluatorResponse =
  | {
      status: 'ok';
      matches: SemanticWatcherMatch[];
    }
  | {
      status: typeof SEMANTIC_EVALUATOR_UNAVAILABLE;
      reason: string;
    };

export interface SemanticEvaluator {
  enabled: boolean;
  evaluate(event: SourceEvent): Promise<SemanticEvaluatorResponse>;
}

export interface EvaluateSourcesInput {
  events: readonly SourceEvent[];
  cursor: SourceEvaluationCursor;
  structuredWatchers: readonly StructuredWatcher[];
  semanticEvaluator?: SemanticEvaluator | null;
}

export interface EvaluateSourcesResult {
  structuredStatus: StructuredEvaluationStatus;
  structuredMatches: StructuredWatcherMatch[];
  structuredProcessedCount: number;
  structuredErrors: Array<{ watcherId: string; eventId: string; reason: string }>;
  semanticStatus: SemanticEvaluationStatus;
  semanticMatches: SemanticWatcherMatch[];
  semanticProcessedCount: number;
  semanticDeferredCount: number;
  semanticError?: string;
  semanticFailedEventId?: string;
  nextCursor: SourceEvaluationCursor;
}

function sanitizeErrorReason(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? 'unknown error');
  return raw
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk|pk|tok|key)_[A-Za-z0-9_-]{8,}\b/g, '$1_[REDACTED]')
    .slice(0, 240);
}

/**
 * Evaluates a batch of source events against deterministic structured watchers
 * and an optional semantic evaluator.
 *
 * When the semantic evaluator is missing, disabled, throws, or explicitly
 * reports unavailability, this workflow surfaces `semantic_evaluator_unavailable`
 * WITHOUT advancing the semantic cursor past unevaluated events and WITHOUT
 * blocking structured watcher evaluation.
 */
export async function evaluateSourceEvents(
  input: EvaluateSourcesInput,
): Promise<EvaluateSourcesResult> {
  const structuredMatches: StructuredWatcherMatch[] = [];
  const structuredErrors: Array<{ watcherId: string; eventId: string; reason: string }> = [];
  let structuredProcessedCount = 0;
  let nextStructuredCursor = input.cursor.structuredCursor;

  for (const event of input.events) {
    let eventHadError = false;
    for (const watcher of input.structuredWatchers) {
      try {
        const matched = await watcher.evaluate(event);
        if (matched) {
          structuredMatches.push({ watcherId: watcher.id, eventId: event.id });
        }
      } catch (error) {
        eventHadError = true;
        structuredErrors.push({
          watcherId: watcher.id,
          eventId: event.id,
          reason: sanitizeErrorReason(error),
        });
      }
    }
    structuredProcessedCount += 1;
    if (!eventHadError) {
      nextStructuredCursor = event.id;
    }
  }

  const structuredStatus: StructuredEvaluationStatus =
    structuredErrors.length > 0 ? 'partial_error' : 'ok';

  const semanticMatches: SemanticWatcherMatch[] = [];
  let semanticProcessedCount = 0;
  let nextSemanticCursor = input.cursor.semanticCursor;

  if (!input.semanticEvaluator || !input.semanticEvaluator.enabled) {
    return {
      structuredStatus,
      structuredMatches,
      structuredProcessedCount,
      structuredErrors,
      semanticStatus: SEMANTIC_EVALUATOR_UNAVAILABLE,
      semanticMatches,
      semanticProcessedCount: 0,
      semanticDeferredCount: input.events.length,
      semanticError: input.semanticEvaluator
        ? 'semantic evaluator is disabled'
        : 'semantic evaluator is not configured',
      nextCursor: {
        structuredCursor: nextStructuredCursor,
        semanticCursor: input.cursor.semanticCursor,
      },
    };
  }

  for (let index = 0; index < input.events.length; index += 1) {
    const event = input.events[index];
    if (!event) continue;
    let response: SemanticEvaluatorResponse;
    try {
      response = await input.semanticEvaluator.evaluate(event);
    } catch (error) {
      return {
        structuredStatus,
        structuredMatches,
        structuredProcessedCount,
        structuredErrors,
        semanticStatus: SEMANTIC_EVALUATOR_UNAVAILABLE,
        semanticMatches,
        semanticProcessedCount,
        semanticDeferredCount: input.events.length - index,
        semanticError: sanitizeErrorReason(error),
        semanticFailedEventId: event.id,
        nextCursor: {
          structuredCursor: nextStructuredCursor,
          semanticCursor: nextSemanticCursor,
        },
      };
    }

    if (response.status === SEMANTIC_EVALUATOR_UNAVAILABLE) {
      return {
        structuredStatus,
        structuredMatches,
        structuredProcessedCount,
        structuredErrors,
        semanticStatus: SEMANTIC_EVALUATOR_UNAVAILABLE,
        semanticMatches,
        semanticProcessedCount,
        semanticDeferredCount: input.events.length - index,
        semanticError: sanitizeErrorReason(response.reason),
        semanticFailedEventId: event.id,
        nextCursor: {
          structuredCursor: nextStructuredCursor,
          semanticCursor: nextSemanticCursor,
        },
      };
    }

    for (const match of response.matches) {
      semanticMatches.push(match);
    }
    semanticProcessedCount += 1;
    nextSemanticCursor = event.id;
  }

  return {
    structuredStatus,
    structuredMatches,
    structuredProcessedCount,
    structuredErrors,
    semanticStatus: 'ok',
    semanticMatches,
    semanticProcessedCount,
    semanticDeferredCount: 0,
    nextCursor: {
      structuredCursor: nextStructuredCursor,
      semanticCursor: nextSemanticCursor,
    },
  };
}
