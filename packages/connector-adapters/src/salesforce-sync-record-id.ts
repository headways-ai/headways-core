/**
 * Salesforce record identity for custom sync projects. The source store keys a
 * document by (organization, connector, sourceExternalId); two pipelines that
 * select overlapping records through different queries must not share a row, or
 * one projection would overwrite the other's payload and membership.
 *
 * The stored key is therefore pipeline-namespaced and versioned. It is never a
 * provider id: content keeps the canonical `Id`, and links are built from the
 * verified instance.
 */
export const SALESFORCE_SYNC_RECORD_ID_VERSION = 'sf1';

const RECORD_ID = /^[A-Za-z0-9]{15,18}$/;
const PIPELINE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Encode one pipeline's view of a Salesforce record. The `sf1:` prefix and the
 * colon separator cannot occur in a raw Salesforce id (alphanumeric only), so
 * an encoded key can never collide with a provider-facing id.
 */
export function encodeSalesforceSyncRecordId(pipelineId: string, recordId: string): string {
  if (!PIPELINE_ID.test(pipelineId)) {
    throw new Error('pipeline id is not a safe identifier');
  }
  if (!RECORD_ID.test(recordId)) {
    throw new Error('record id is not a Salesforce id');
  }
  return `${SALESFORCE_SYNC_RECORD_ID_VERSION}:${pipelineId}:${recordId}`;
}

/** Decode a stored key back to its pipeline and provider id, or null. */
export function decodeSalesforceSyncRecordId(
  key: string,
): { pipelineId: string; recordId: string } | null {
  const parts = key.split(':');
  if (parts.length !== 3) return null;
  const [version, pipelineId, recordId] = parts as [string, string, string];
  if (version !== SALESFORCE_SYNC_RECORD_ID_VERSION) return null;
  if (!PIPELINE_ID.test(pipelineId) || !RECORD_ID.test(recordId)) return null;
  return { pipelineId, recordId };
}

/** True when a stored external id belongs to this pipeline's projection. */
export function salesforceSyncRecordBelongsToPipeline(key: string, pipelineId: string): boolean {
  return decodeSalesforceSyncRecordId(key)?.pipelineId === pipelineId;
}

/** The provider-facing record URL, built from the verified connection instance. */
export function salesforceRecordUrl(
  instanceHost: string,
  object: string,
  recordId: string,
): string {
  return `https://${instanceHost}/lightning/r/${encodeURIComponent(object)}/${recordId}/view`;
}
