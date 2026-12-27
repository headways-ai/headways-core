// The one place per-source Data Sync knowledge lives: setup, posture, rate, initial window.
import { SALESFORCE_SYNC_MAX_LOOKBACK_DAYS } from './salesforce-sync-constants.js';
import type { SyncInitialImportControl } from './sync-initial-import.js';

/**
 * How a source's first run picks its starting point. The shape a source accepts
 * is a rule; the label and help are the words the create form shows for it.
 */
export type SyncSourceInitialImport =
  | { kind: 'since'; label: string; help: string }
  | { kind: 'lookback'; maxDays: number; label: string; help: string };

export type SyncSourceDescription = {
  prerequisites: string[];
  capability: { updates: boolean; deleteTombstones: boolean; deleteInference: boolean };
  /** One sentence shown in the create form; the words live here, not in the UI. */
  capabilityLabel: string;
  defaultRatePerMinute: number;
  /** null = the source's first run always imports everything it can see. */
  initialImport: SyncSourceInitialImport | null;
};

export const syncSourceDescriptions: Record<string, SyncSourceDescription> = {
  granola: {
    prerequisites: [
      'Create a workspace API key in the Granola desktop app (Settings → Connectors → API keys; Business or Enterprise plan).',
      'Ensure the workspace allows API access.',
    ],
    capability: { updates: true, deleteTombstones: false, deleteInference: false },
    capabilityLabel: 'Re-syncs edited notes. Deletes are not propagated (Granola API limitation).',
    defaultRatePerMinute: 60,
    initialImport: {
      kind: 'since',
      label: 'History',
      help: 'All history imports every note. A starting date imports only notes changed from that date onward.',
    },
  },
  gmail: {
    prerequisites: [
      'Create a Google service account and download its key.',
      'In the Google Admin console, grant the key domain-wide delegation for the gmail.readonly scope.',
      'Create the OAuth client in Google Cloud console.',
    ],
    capability: { updates: true, deleteTombstones: true, deleteInference: false },
    capabilityLabel: 'Re-stages label changes; message deletions propagate as tombstones.',
    defaultRatePerMinute: 200,
    initialImport: null,
  },
  slack: {
    prerequisites: [
      'Install the Headways app at workspace level.',
      'Store the bot token (xoxb) through the org connection.',
    ],
    capability: { updates: false, deleteTombstones: false, deleteInference: false },
    capabilityLabel:
      'Syncs new messages only — edits and deletes require the Events API (follow-up).',
    defaultRatePerMinute: 60,
    initialImport: null,
  },
  outlook: {
    prerequisites: [
      'Register an Entra application with application-only Mail.Read (admin-consented).',
      'Store the tenant id, client id, and client secret via the org connection.',
    ],
    capability: { updates: true, deleteTombstones: true, deleteInference: false },
    capabilityLabel: 'Graph delta: changes and deletions propagate.',
    defaultRatePerMinute: 120,
    initialImport: null,
  },
  teams: {
    prerequisites: [
      'Register an Entra application with ChannelMessage.Read.All (admin-consented) or per-team RSC consent.',
      'Store the tenant id, client id, and client secret via the org connection.',
    ],
    capability: { updates: true, deleteTombstones: true, deleteInference: false },
    capabilityLabel: 'Graph delta for channel messages; deletions propagate where supported.',
    defaultRatePerMinute: 120,
    initialImport: null,
  },
  salesforce: {
    prerequisites: [
      'Save an org Salesforce credential on the Salesforce connector page: Connected App (or External Client App) client id, integration user, private key, certificate, and My Domain.',
      'The integration user must be pre-authorized on the app and able to read the object and fields your query selects.',
      'The object must be queryable and replicable; Headways reads changes with Get Updated.',
    ],
    capability: { updates: true, deleteTombstones: false, deleteInference: false },
    capabilityLabel:
      'Imports the records your query matches; records that stop matching are not deleted.',
    defaultRatePerMinute: 120,
    initialImport: {
      kind: 'lookback',
      maxDays: SALESFORCE_SYNC_MAX_LOOKBACK_DAYS,
      label: 'Lookback period',
      help: 'Recent changes imports only records modified in the chosen number of days. For deeper history, add a date filter to your query.',
    },
  },
  sharepoint: {
    prerequisites: [
      'Register an Entra application with application-only Sites.Read.All and Files.ReadWrite.All (admin-consented), or Sites.Selected with per-site grants.',
      'Store the tenant id, client id, and client secret via the SharePoint org connection.',
      'When using Sites.Selected, add each accessible site under Selected Sites on the SharePoint connector page.',
    ],
    capability: { updates: true, deleteTombstones: true, deleteInference: false },
    capabilityLabel:
      'Graph delta on document libraries: new/edited files sync, deletions propagate as tombstones. Office/PDF/text files are content-readable by agents after sync.',
    defaultRatePerMinute: 60,
    initialImport: null,
  },
};

export function syncSourceDescription(key: string): SyncSourceDescription | null {
  return syncSourceDescriptions[key] ?? null;
}

/** The validation shape for a description's control, without the words. */
export function initialImportControl(
  description: SyncSourceDescription,
): SyncInitialImportControl | null {
  const choice = description.initialImport;
  if (!choice) return null;
  return choice.kind === 'since'
    ? { kind: 'since' }
    : { kind: 'lookback', maxDays: choice.maxDays };
}
