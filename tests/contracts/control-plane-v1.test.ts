import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const document = JSON.parse(
  readFileSync(resolve(repoRoot, 'contracts/control-plane/v1/openapi.json'), 'utf8'),
);

function resolveRef(ref: string) {
  let value: any = document;
  for (const part of ref.slice(2).split('/')) {
    value = value?.[part.replaceAll('~1', '/').replaceAll('~0', '~')];
  }
  return value;
}

function refs(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) refs(entry, found);
  } else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (key === '$ref' && typeof entry === 'string') found.push(entry);
      else refs(entry, found);
    }
  }
  return found;
}

test('publishes the versioned control-plane paths and shared security scheme', () => {
  expect(document.openapi).toBe('3.1.0');
  expect(document.info.version).toBe('1.0.0');
  expect(document.servers[0].url).toBe('/internal/control-plane/v1');
  expect(Object.keys(document.paths).sort()).toEqual([
    '/capabilities',
    '/operations/{operationId}',
    '/operations/{operationId}/reconcile',
    '/organizations/{organizationId}',
    '/organizations/{organizationId}/configuration/{key}',
  ]);
  expect(document.paths['/capabilities'].get).toBeDefined();
  expect(document.paths['/organizations/{organizationId}'].put).toBeDefined();
  expect(document.paths['/organizations/{organizationId}'].delete).toBeDefined();
  expect(document.paths['/operations/{operationId}'].get).toBeDefined();
  expect(document.paths['/operations/{operationId}/reconcile'].post).toBeDefined();
  expect(document.paths['/organizations/{organizationId}/configuration/{key}'].put).toBeDefined();
  expect(document.components.securitySchemes.workloadIdentity).toBeDefined();
  expect(document.components.securitySchemes.mtls).toBeDefined();
});

test('every local schema reference resolves and required contract headers are declared', () => {
  const allRefs = refs(document);
  expect(allRefs.length).toBeGreaterThan(0);
  for (const ref of allRefs) {
    if (ref.startsWith('#/')) expect(resolveRef(ref), ref).toBeDefined();
  }
  expect(document.components.parameters.ContractVersion.name).toBe('X-Headways-Contract-Version');
  expect(document.components.parameters.RequestId.name).toBe('X-Request-ID');
  expect(document.components.parameters.IdempotencyKey.name).toBe('Idempotency-Key');
  expect(document.paths['/organizations/{organizationId}'].put.parameters).toEqual(
    expect.arrayContaining([
      { $ref: '#/components/parameters/OrganizationId' },
      { $ref: '#/components/parameters/ContractVersion' },
      { $ref: '#/components/parameters/RequestId' },
      { $ref: '#/components/parameters/IdempotencyKey' },
    ]),
  );
});

test('describes idempotent provisioning state, configuration outcomes, and reserved future operations', () => {
  expect(document.components.schemas.ProvisioningStatus.enum).toEqual([
    'accepted',
    'provisioning',
    'ready',
    'recoverable',
    'removing',
    'removed',
    'failed',
  ]);
  expect(document.components.schemas.ProvisionOrganizationRequest.required).toEqual(
    expect.arrayContaining([
      'operationId',
      'organizationId',
      'slug',
      'name',
      'bootstrap',
      'expected',
    ]),
  );
  expect(
    document.components.schemas.ProvisionOrganizationResponse.properties.bootstrapClaim,
  ).toBeDefined();
  expect(document.components.schemas.OperationStatus.required).toEqual(
    expect.arrayContaining(['operationId', 'organizationId', 'status', 'createdAt', 'updatedAt']),
  );
  expect(
    document.components.schemas.OrganizationConfigurationResponse.properties.outcome.enum,
  ).toEqual(['applied', 'rejected', 'scheduled']);
  expect(document.components.schemas.FutureOperationKind.enum).toEqual([
    'upgrade',
    'lifecycle_suspension',
    'recovery',
    'retirement',
    'retention',
    'export_availability',
    'support_access',
    'verified_deletion',
  ]);
  expect(Object.keys(document.components.schemas.ErrorResponse.properties)).toEqual(['error']);
  expect(document.components.schemas.ErrorResponse.additionalProperties).toBe(false);
});
