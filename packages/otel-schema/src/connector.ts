import type { NormalizedEvent, SourceSystem } from './events.js';

export interface SourceCredential {
  sourceSystem: SourceSystem;
  secretValue: string;
}

export interface PullResult {
  events: NormalizedEvent[];
  nextCursor: string | null;
  hasMore: boolean;
  /** Raw JSON page response from the upstream API, for verbatim archival to GCS. */
  rawPage?: unknown;
}

/**
 * Implemented by each Compliance API pull connector.
 * pull() must be idempotent — same cursor returns same events.
 */
export interface PullConnector {
  readonly sourceSystem: SourceSystem;

  pull(orgId: string, credential: SourceCredential, cursor: string | null): Promise<PullResult>;
}
