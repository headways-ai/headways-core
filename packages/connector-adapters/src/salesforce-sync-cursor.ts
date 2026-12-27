/**
 * Salesforce Data Sync private cursor (v1). The cursor is the pipeline's own
 * replication state: a provider baseline, a frozen run target, the committed
 * Salesforce coverage, the bootstrap keyset position, and at most one bounded
 * in-flight window of candidate ids. It is opaque outside the adapter — public
 * progress and watermark views must never serialize it.
 */
export const SALESFORCE_SYNC_CURSOR_VERSION = 1;

export type SalesforceSyncPhase = 'backfill' | 'catchup' | 'steady' | 'recovery';

/** A provider window whose candidate ids have been fetched but not drained. */
export type SalesforceSyncWindow = {
  /** Inclusive UTC window start. */
  start: string;
  /** Inclusive UTC window end (never past the frozen target). */
  end: string;
  /** Candidate ids; null means the bounds are reserved but not yet fetched. */
  ids: string[] | null;
  /** Root: candidate ids durably processed. Parent: start of the current id chunk. */
  offset: number;
  /** Provider coverage the window returned; committed only when drained. */
  latestDateCovered: string | null;
  /** Root lookup field when this window expands changed parents into root rows. */
  lookupField?: string | null;
  /** Keyset position inside a parent window's root-row scan. */
  afterId?: string | null;
};

/** One `[start, end]` pass over every object the query reads; coverage commits to their minimum. */
export type SalesforceSyncRound = {
  start: string;
  /** Frozen end for the round; shrinks only when the provider refuses the span. */
  end: string;
  /** Index into `[root, ...parents]` of the object being drained. */
  index: number;
  /** Provider coverage per source: the root object name, or a parent's lookup field. */
  covered: Record<string, string>;
};

export type SalesforceSyncCursorV1 = {
  v: 1;
  phase: SalesforceSyncPhase;
  /** Provider coverage captured before the initial scan. */
  baseline: string | null;
  /** Frozen end of the current logical run, cleared once caught up. */
  target: string | null;
  /** Committed provider coverage — the only safe incremental watermark. */
  coverage: string | null;
  /** Bootstrap keyset position: the last Salesforce id staged. */
  lastId: string | null;
  /** At most one in-flight provider window. */
  window: SalesforceSyncWindow | null;
  /** Coverage pass in progress across every object the query reads. */
  round: SalesforceSyncRound | null;
  /** Set when the smallest supported window still exceeds our cap. */
  blocked: boolean;
};

export function emptySalesforceSyncCursor(): SalesforceSyncCursorV1 {
  return {
    v: SALESFORCE_SYNC_CURSOR_VERSION,
    phase: 'backfill',
    baseline: null,
    target: null,
    coverage: null,
    lastId: null,
    window: null,
    round: null,
    blocked: false,
  };
}

function isIso(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function isIdList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((id) => typeof id === 'string' && /^[A-Za-z0-9]{15,18}$/.test(id))
  );
}

const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

function isOptionalApiName(value: unknown): boolean {
  return value == null || (typeof value === 'string' && API_NAME.test(value));
}

/**
 * Strictly read a stored cursor. Version 1 is the only accepted shape; an
 * unknown or malformed cursor restarts from the bootstrap instead of guessing.
 */
export function parseSalesforceSyncCursor(value: unknown): SalesforceSyncCursorV1 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.v !== SALESFORCE_SYNC_CURSOR_VERSION) return null;
  const phase = raw.phase;
  if (phase !== 'backfill' && phase !== 'catchup' && phase !== 'steady' && phase !== 'recovery') {
    return null;
  }
  if (raw.baseline != null && !isIso(raw.baseline)) return null;
  if (raw.target != null && !isIso(raw.target)) return null;
  if (raw.coverage != null && !isIso(raw.coverage)) return null;
  if (raw.lastId != null && !isIdList([raw.lastId])) return null;
  if (typeof raw.blocked !== 'boolean') return null;

  let window: SalesforceSyncWindow | null = null;
  if (raw.window != null) {
    const w = raw.window as Record<string, unknown>;
    if (!isIso(w.start) || !isIso(w.end)) return null;
    if (w.ids !== null && !isIdList(w.ids)) return null;
    if (typeof w.offset !== 'number' || !Number.isInteger(w.offset) || w.offset < 0) return null;
    if (w.latestDateCovered != null && !isIso(w.latestDateCovered)) return null;
    if (!isOptionalApiName(w.lookupField)) return null;
    if (w.afterId != null && !isIdList([w.afterId])) return null;
    window = {
      start: w.start,
      end: w.end,
      ids: (w.ids as string[] | null) ?? null,
      offset: w.offset,
      latestDateCovered: (w.latestDateCovered as string | null) ?? null,
      lookupField: (w.lookupField as string | null) ?? null,
      afterId: (w.afterId as string | null) ?? null,
    };
  }

  let round: SalesforceSyncRound | null = null;
  if (raw.round != null) {
    const r = raw.round as Record<string, unknown>;
    if (!isIso(r.start) || !isIso(r.end)) return null;
    if (typeof r.index !== 'number' || !Number.isInteger(r.index) || r.index < 0) return null;
    if (!r.covered || typeof r.covered !== 'object' || Array.isArray(r.covered)) return null;
    const covered: Record<string, string> = {};
    for (const [object, at] of Object.entries(r.covered as Record<string, unknown>)) {
      if (!API_NAME.test(object) || !isIso(at)) return null;
      covered[object] = at;
    }
    round = { start: r.start, end: r.end, index: r.index, covered };
  }

  return {
    v: 1,
    phase,
    baseline: (raw.baseline as string | null) ?? null,
    target: (raw.target as string | null) ?? null,
    coverage: (raw.coverage as string | null) ?? null,
    lastId: (raw.lastId as string | null) ?? null,
    window,
    round,
    blocked: raw.blocked,
  };
}

/**
 * Whether this pipeline is parked on `source_coverage_blocked`. The API uses
 * this to refuse manual retries and the scheduler to skip automatic runs;
 * neither may surface the cursor itself.
 */
export function isSalesforceSyncCursorBlocked(value: unknown): boolean {
  return parseSalesforceSyncCursor(value)?.blocked === true;
}

/** Whether a stored cursor has advanced through at least one provider window. */
export function isSalesforceSyncCursorCaughtUp(value: unknown): boolean {
  const cursor = parseSalesforceSyncCursor(value);
  return cursor != null && cursor.window == null && cursor.coverage != null;
}
