// How far back a pipeline's first run reaches: one tagged union, validated per connector.
export type SyncInitialImport = { kind: 'since'; at: string } | { kind: 'lookback'; days: number };

export type SyncInitialImportKind = SyncInitialImport['kind'];

/** A connector's permitted form of the setting. */
export type SyncInitialImportControl = { kind: 'since' } | { kind: 'lookback'; maxDays: number };

export type SyncInitialImportRejection =
  | 'initial_import_invalid'
  | 'initial_import_kind_unsupported'
  | 'initial_import_future'
  | 'initial_import_out_of_range';

export type SyncInitialImportResult =
  | { ok: true; value: SyncInitialImport | null }
  | { ok: false; reason: SyncInitialImportRejection; message: string };

function reject(reason: SyncInitialImportRejection, message: string): SyncInitialImportResult {
  return { ok: false, reason, message };
}

/**
 * Strictly read a stored value. Absent means "everything"; anything present but
 * unrecognized is refused rather than silently treated as absent, so a corrupt
 * row cannot turn into an unbounded import.
 */
export function readSyncInitialImport(raw: unknown): SyncInitialImportResult {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return reject('initial_import_invalid', 'the initial import is not an object');
  }
  const value = raw as Record<string, unknown>;
  if (value.kind === 'since') {
    if (typeof value.at !== 'string' || Number.isNaN(Date.parse(value.at))) {
      return reject('initial_import_invalid', 'the initial import start is not a timestamp');
    }
    return { ok: true, value: { kind: 'since', at: value.at } };
  }
  if (value.kind === 'lookback') {
    if (typeof value.days !== 'number' || !Number.isInteger(value.days) || value.days < 1) {
      return reject(
        'initial_import_invalid',
        'the initial import lookback is not a whole day count',
      );
    }
    return { ok: true, value: { kind: 'lookback', days: value.days } };
  }
  return reject('initial_import_invalid', 'the initial import has an unknown kind');
}

/**
 * Check a read value against what the connector permits. A null value always
 * passes: importing everything is the universal fallback.
 */
export function checkSyncInitialImport(
  control: SyncInitialImportControl,
  value: SyncInitialImport | null,
  now: Date = new Date(),
): SyncInitialImportResult {
  if (value === null) return { ok: true, value: null };
  if (value.kind !== control.kind) {
    return reject(
      'initial_import_kind_unsupported',
      control.kind === 'since'
        ? 'this source takes a start date, not a lookback'
        : 'this source takes a lookback, not a start date',
    );
  }
  if (value.kind === 'since') {
    if (Date.parse(value.at) > now.getTime()) {
      return reject('initial_import_future', 'the initial import start cannot be in the future');
    }
    return { ok: true, value };
  }
  const maxDays = (control as Extract<SyncInitialImportControl, { kind: 'lookback' }>).maxDays;
  if (value.days > maxDays) {
    return reject(
      'initial_import_out_of_range',
      `the initial import lookback cannot exceed ${maxDays} days`,
    );
  }
  return { ok: true, value };
}
