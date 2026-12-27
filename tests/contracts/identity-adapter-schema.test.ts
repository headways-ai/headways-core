import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const schema = JSON.parse(
  readFileSync(
    resolve(repoRoot, 'contracts/extensions/v1/identity-adapter.v1.schema.json'),
    'utf8',
  ),
);

test('publishes tenant-bound identity assertion and lifecycle schemas with the shared auth contract', () => {
  expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  expect(schema.$id).toBe(
    'https://contracts.headways.dev/extensions/v1/identity-adapter.v1.schema.json',
  );
  expect(schema.$defs.apiVersion.const).toBe('identity.headways.dev/v1');
  expect(schema.oneOf.map((entry: { $ref: string }) => entry.$ref)).toEqual([
    '#/$defs/assertion',
    '#/$defs/lifecycleCommand',
    '#/$defs/receipt',
  ]);
  expect(schema.$defs.assertion.required).toEqual(
    expect.arrayContaining([
      'assertionId',
      'adapterId',
      'organizationId',
      'issuer',
      'audience',
      'issuedAt',
      'expiresAt',
      'subject',
      'email',
    ]),
  );
  expect(schema.$defs.lifecycleCommand.required).toEqual(
    expect.arrayContaining(['commandId', 'operation']),
  );
  expect(schema.$defs.lifecycleCommand.properties.operation.oneOf).toHaveLength(3);
  expect(schema.$defs.binding.properties.status.enum).toEqual(['active', 'disabled']);
  expect(schema.$defs.role.enum).toEqual(['owner', 'admin', 'member', 'viewer']);
  expect(schema.$defs.errorCode.enum).toEqual(
    expect.arrayContaining([
      'identity.adapter_disabled',
      'identity.organization_mismatch',
      'identity.expired',
      'identity.replayed',
      'identity.command_conflict',
    ]),
  );
});
