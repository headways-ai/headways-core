// Salesforce replication numbers, kept import-free so browser code can derive the ceiling.
export const SALESFORCE_SYNC_HISTORY_DAYS = 30;

/** Smallest Get Updated window Headways will request. */
export const SALESFORCE_SYNC_MIN_WINDOW_MS = 60_000;

const DAY_MS = 24 * 60 * 60_000;

// The window opens one minute early for the overlap, so a full-history lookback
// would start past the horizon and force a rescan.
export const SALESFORCE_SYNC_MAX_LOOKBACK_DAYS =
  SALESFORCE_SYNC_HISTORY_DAYS - Math.ceil(SALESFORCE_SYNC_MIN_WINDOW_MS / DAY_MS);
