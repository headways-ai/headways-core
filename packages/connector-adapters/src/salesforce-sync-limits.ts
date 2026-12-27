/**
 * Salesforce Data Sync transport limits. Salesforce caps a REST request line at
 * ~16 KB; Headways keeps half that so the sync-owned clauses (ID batches,
 * ordering, paging) always fit with room for the admin's filter.
 */
export { SALESFORCE_DEFAULT_API_VERSION } from './salesforce.js';
export {
  SALESFORCE_SYNC_HISTORY_DAYS,
  SALESFORCE_SYNC_MAX_LOOKBACK_DAYS,
  SALESFORCE_SYNC_MIN_WINDOW_MS,
} from './salesforce-sync-constants.js';

/** Byte ceiling for the final encoded `q=` request line. */
export const SALESFORCE_SYNC_REQUEST_BUDGET_BYTES = 8 * 1024;

/** Candidate ids per Get Updated hydration request (Salesforce's own ceiling). */
export const SALESFORCE_SYNC_HYDRATION_BATCH = 200;

/** Rows per bounded bootstrap keyset page. */
export const SALESFORCE_SYNC_BACKFILL_PAGE = 200;

/** Physical Salesforce call attempts allowed per org-wide sliding minute. */
export const SALESFORCE_SYNC_ORG_REQUESTS_PER_MINUTE = 600;

/** Physical Salesforce call attempts allowed per connection per minute. */
export const SALESFORCE_SYNC_CONNECTION_REQUESTS_PER_MINUTE = 120;

/** End-to-end ceiling for an interactive query check. */
export const SALESFORCE_SYNC_CHECK_TIMEOUT_MS = 10_000;

/** Per-request socket ceiling for a sync read. */
export const SALESFORCE_SYNC_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Window the pre-scan baseline asks for. Replication coverage can lag behind
 * wall clock, so a one-minute window would reject the provider's own answer.
 */
export const SALESFORCE_SYNC_BASELINE_WINDOW_MS = 5 * 60_000;
