import { describe, expect, it } from 'vitest';
import {
  checkSyncInitialImport,
  readSyncInitialImport,
  type SyncInitialImportControl,
} from './sync-initial-import.js';
import { SALESFORCE_SYNC_MAX_LOOKBACK_DAYS } from './salesforce-sync-limits.js';

const SINCE: SyncInitialImportControl = { kind: 'since' };
const LOOKBACK: SyncInitialImportControl = {
  kind: 'lookback',
  maxDays: SALESFORCE_SYNC_MAX_LOOKBACK_DAYS,
};
const NOW = new Date('2026-12-04T12:00:00.000Z');

describe('readSyncInitialImport', () => {
  it('treats an absent value as importing everything', () => {
    expect(readSyncInitialImport(undefined)).toEqual({ ok: true, value: null });
    expect(readSyncInitialImport(null)).toEqual({ ok: true, value: null });
  });

  it('reads a start date', () => {
    expect(readSyncInitialImport({ kind: 'since', at: '2026-01-01T00:00:00.000Z' })).toEqual({
      ok: true,
      value: { kind: 'since', at: '2026-01-01T00:00:00.000Z' },
    });
  });

  it('reads a lookback', () => {
    expect(readSyncInitialImport({ kind: 'lookback', days: 14 })).toEqual({
      ok: true,
      value: { kind: 'lookback', days: 14 },
    });
  });

  it('refuses a malformed value instead of treating it as absent', () => {
    for (const raw of [
      'lookback',
      [],
      { kind: 'since' },
      { kind: 'since', at: 'not-a-date' },
      { kind: 'lookback', days: 0 },
      { kind: 'lookback', days: 1.5 },
      { kind: 'lookback', days: '14' },
      { kind: 'everything' },
    ]) {
      const result = readSyncInitialImport(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('initial_import_invalid');
    }
  });
});

describe('checkSyncInitialImport', () => {
  it('always permits importing everything', () => {
    expect(checkSyncInitialImport(SINCE, null, NOW).ok).toBe(true);
    expect(checkSyncInitialImport(LOOKBACK, null, NOW).ok).toBe(true);
  });

  it('refuses a start date on a lookback source and vice versa', () => {
    const since = checkSyncInitialImport(
      LOOKBACK,
      { kind: 'since', at: '2026-01-01T00:00:00.000Z' },
      NOW,
    );
    const lookback = checkSyncInitialImport(SINCE, { kind: 'lookback', days: 7 }, NOW);
    expect(since.ok).toBe(false);
    expect(lookback.ok).toBe(false);
    if (!since.ok) expect(since.reason).toBe('initial_import_kind_unsupported');
    if (!lookback.ok) expect(lookback.reason).toBe('initial_import_kind_unsupported');
  });

  it('refuses a start date in the future', () => {
    const result = checkSyncInitialImport(
      SINCE,
      { kind: 'since', at: '2026-12-05T00:00:00.000Z' },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('initial_import_future');
  });

  it('accepts the ceiling exactly and refuses one day past it', () => {
    const atCeiling = checkSyncInitialImport(
      LOOKBACK,
      { kind: 'lookback', days: SALESFORCE_SYNC_MAX_LOOKBACK_DAYS },
      NOW,
    );
    const past = checkSyncInitialImport(
      LOOKBACK,
      { kind: 'lookback', days: SALESFORCE_SYNC_MAX_LOOKBACK_DAYS + 1 },
      NOW,
    );
    expect(atCeiling.ok).toBe(true);
    expect(past.ok).toBe(false);
    if (!past.ok) expect(past.reason).toBe('initial_import_out_of_range');
  });

  it('derives the ceiling from the history horizon and the window overlap', () => {
    // Not restated as a literal: the bound exists because the window opens one
    // minute early, so the horizon minus that minute is the last safe day.
    expect(SALESFORCE_SYNC_MAX_LOOKBACK_DAYS).toBe(29);
  });
});
