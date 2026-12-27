import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type {
  PrivateCompositionManifestV1,
  UiExtensionManifestV1,
} from '../../packages/workspace-types/src/extensions/v1.js';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const extensionSchema = JSON.parse(
  readFileSync(
    resolve(repoRoot, 'contracts/extensions/v1/extension-manifest.v1.schema.json'),
    'utf8',
  ),
);
const compositionSchema = JSON.parse(
  readFileSync(
    resolve(repoRoot, 'contracts/extensions/v1/private-composition.v1.schema.json'),
    'utf8',
  ),
);

test('publishes the compile-time extension manifest schema with reserved route validation', () => {
  expect(extensionSchema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  expect(extensionSchema.properties.apiVersion.const).toBe('extensions.headways.dev/v1');
  expect(extensionSchema.required).toEqual(
    expect.arrayContaining(['apiVersion', 'extensionId', 'capabilityIds', 'compatibleCore']),
  );
  expect(extensionSchema.properties.routes.items.required).toEqual(
    expect.arrayContaining(['id', 'path', 'file', 'label']),
  );
  expect(extensionSchema.properties.routes.items.properties.path.pattern).toContain(
    '^/settings/extensions/',
  );
});

test('keeps public core references, reused images, adapter bindings, and optional private web distinct', () => {
  expect(compositionSchema.properties.apiVersion.const).toBe('composition.headways.dev/v1');
  expect(compositionSchema.required).toEqual(
    expect.arrayContaining(['apiVersion', 'compositionId', 'publicCore', 'reusedImages']),
  );
  expect(compositionSchema.properties.privateWeb).toBeDefined();
  expect(compositionSchema.properties.externalAdapters).toBeDefined();
  expect(compositionSchema.properties.privateWeb.required).toEqual(
    expect.arrayContaining([
      'justification',
      'extensionId',
      'baseCoreWebBuildDigest',
      'outputImageDigest',
      'buildInputs',
      'dependencyOverrides',
      'patchedCoreFiles',
    ]),
  );
  expect(compositionSchema.properties.privateWeb.properties.dependencyOverrides.maxItems).toBe(0);
  expect(compositionSchema.properties.privateWeb.properties.patchedCoreFiles.maxItems).toBe(0);
  expect(compositionSchema.properties.publicCore.required).toEqual(
    expect.arrayContaining(['releaseManifestDigest', 'coreWebBuildDigest', 'stockWebImageDigest']),
  );
});

test('shared manifest types represent the published shapes', () => {
  const manifest = {
    apiVersion: 'extensions.headways.dev/v1',
    extensionId: 'synthetic',
    capabilityIds: ['COM-SYNTHETIC'],
    compatibleCore: '^1.0.0',
    routes: [
      {
        id: 'synthetic',
        path: '/settings/extensions/synthetic',
        file: 'extensions/synthetic.route.tsx',
        label: 'Synthetic',
      },
    ],
  } satisfies UiExtensionManifestV1;
  expect(manifest.capabilityIds).toEqual(['COM-SYNTHETIC']);

  const composition = {
    apiVersion: 'composition.headways.dev/v1',
    compositionId: 'composition-1',
    publicCore: {
      releaseTag: 'v1.0.0',
      sourceCommit: 'a'.repeat(40),
      releaseManifestDigest: `sha256:${'b'.repeat(64)}`,
      coreWebBuildDigest: `sha256:${'c'.repeat(64)}`,
      stockWebImageDigest: `sha256:${'d'.repeat(64)}`,
    },
    reusedImages: [{ name: 'api', digest: `sha256:${'e'.repeat(64)}` }],
    externalAdapters: [
      {
        id: 'funding',
        capabilityId: 'COM-FUNDING',
        apiVersion: 'extensions.headways.dev/v1',
        endpoint: 'https://funding.example.test',
        credentialRef: 'secret://funding',
        sourceDigest: `sha256:${'f'.repeat(64)}`,
      },
    ],
    privateWeb: {
      justification: 'The private route must render in the product shell.',
      extensionId: 'synthetic',
      baseCoreWebBuildDigest: `sha256:${'c'.repeat(64)}`,
      outputImageDigest: `sha256:${'1'.repeat(64)}`,
      buildInputs: {
        sourceRevision: 'a'.repeat(40),
        manifestDigest: `sha256:${'2'.repeat(64)}`,
        extensionSourceDigest: `sha256:${'3'.repeat(64)}`,
        dependencyLockDigest: `sha256:${'4'.repeat(64)}`,
        nodeVersion: '22.0.0',
        pnpmVersion: '10.0.0',
      },
      dependencyOverrides: [],
      patchedCoreFiles: [],
    },
  } satisfies PrivateCompositionManifestV1;
  expect(composition.privateWeb?.extensionId).toBe('synthetic');
});
