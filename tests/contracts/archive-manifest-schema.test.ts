import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const schema = JSON.parse(
  readFileSync(resolve(repoRoot, 'contracts/archive/v1/manifest.schema.json'), 'utf8'),
);

test('publishes the portable archive root manifest schema with record sets and no live authority fields', () => {
  expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  expect(schema.$id).toBe('https://contracts.headways.dev/archive/v1/manifest.schema.json');
  expect(schema.properties.apiVersion.const).toBe('archive.headways.dev/v1');
  expect(schema.required).toEqual(
    expect.arrayContaining([
      'archiveId',
      'organization',
      'source',
      'formatVersion',
      'recordSets',
      'checksumsDigest',
      'secretReferenceCount',
      'commercialStateCount',
    ]),
  );
  expect(schema.properties.source.required).toEqual(
    expect.arrayContaining(['installationId', 'mode', 'coreVersion', 'schemaVersion']),
  );
  expect(schema.properties.source.properties.mode.enum).toEqual([
    'self_hosted',
    'managed_dedicated',
    'managed_shared',
  ]);
  expect(schema.properties.recordSets.items.required).toEqual(
    expect.arrayContaining(['path', 'count', 'sha256']),
  );
  expect(schema.properties.recordSets.items.properties.path.pattern).toContain('records/');
  expect(schema.properties.recordSets.items.properties.sha256.pattern).toContain('sha256:');
  expect(schema.properties.checksumsDigest.pattern).toContain('sha256:');
  expect(schema.additionalProperties).toBe(false);
  expect(schema.properties).not.toHaveProperty('billing');
  expect(schema.properties).not.toHaveProperty('credentials');
  expect(schema.properties).not.toHaveProperty('session');
});
