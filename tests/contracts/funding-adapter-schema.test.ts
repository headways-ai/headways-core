import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const schema = JSON.parse(
  readFileSync(resolve(repoRoot, 'contracts/extensions/v1/funding-adapter.v1.schema.json'), 'utf8'),
);

test('publishes the funding admission, settlement, cancellation, and reconciliation contract', () => {
  expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  expect(schema.properties).toBeUndefined();
  expect(schema.oneOf.map((entry: { $ref: string }) => entry.$ref)).toEqual(
    expect.arrayContaining([
      '#/$defs/fundingAdmissionRequest',
      '#/$defs/fundingAdmissionAccepted',
      '#/$defs/fundingSettlementRequest',
      '#/$defs/fundingSettlementAccepted',
      '#/$defs/fundingCancellationRequest',
      '#/$defs/fundingReconciliationAccepted',
    ]),
  );
  expect(schema.$defs.apiVersion.const).toBe('extensions.headways.dev/v1');
  expect(schema.$defs.fundingAdmissionAccepted.required).toEqual(
    expect.arrayContaining([
      'requestId',
      'fundingRef',
      'organizationId',
      'runId',
      'payerRef',
      'ceilingUsd',
      'expiresAt',
    ]),
  );
  expect(schema.$defs.fundingSettlementAccepted.required).toEqual(
    expect.arrayContaining(['usageEventId', 'fundingRef', 'receiptId', 'duplicate']),
  );
  expect(schema.$defs.fundingReconciliationAccepted.properties.state.enum).toEqual([
    'reserved',
    'partially_settled',
    'settled',
    'expired',
    'cancelled',
    'released',
  ]);
  expect(schema.$defs.errorCode.enum).toEqual(
    expect.arrayContaining([
      'funding.denied',
      'funding.unavailable',
      'funding.binding_mismatch',
      'funding.ceiling_exceeded',
      'funding.expired',
      'funding.idempotency_conflict',
      'funding.invalid_request',
    ]),
  );
});
