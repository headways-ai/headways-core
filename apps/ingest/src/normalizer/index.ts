import { type NormalizedEvent, SourceSystem } from '@headways/otel-schema';

import { normalizeClaude } from './claude.js';
import { normalizeChatGpt } from './chatgpt.js';

/**
 * Dispatches raw event data to the appropriate source-specific normalizer.
 * Returns null for unrecognized source systems or if the normalizer rejects the record.
 */
export function normalize(
  orgId: string,
  sourceSystem: SourceSystem,
  raw: unknown,
): NormalizedEvent | null {
  switch (sourceSystem) {
    case SourceSystem.CLAUDE_CODE:
    case SourceSystem.CLAUDE_COWORK:
      return normalizeClaude(orgId, sourceSystem, raw);

    case SourceSystem.CHATGPT_ENTERPRISE:
      if (!raw || typeof raw !== 'object') return null;
      return normalizeChatGpt(orgId, raw as Record<string, unknown>);

    default:
      return null;
  }
}
