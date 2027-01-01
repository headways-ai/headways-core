// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyComposition } from './verify-composition.ts';

const COMMIT_A = 'a'.repeat(40);
const DIGEST_API = `sha256:${'1'.repeat(64)}`;
const DIGEST_WEB = `sha256:${'2'.repeat(64)}`;
const DIGEST_WORKER = `sha256:${'3'.repeat(64)}`;
const DIGEST_EGRESS = `sha256:${'4'.repeat(64)}`;
const DIGEST_BUNDLE = `sha256:${'5'.repeat(64)}`;
const DIGEST_STRATEGY = `sha256:${'6'.repeat(64)}`;
const DIGEST_MANIFEST = `sha256:${'7'.repeat(64)}`;
const DIGEST_EXT_SRC = `sha256:${'8'.repeat(64)}`;
const DIGEST_PRIVATE_WEB = `sha256:${'9'.repeat(64)}`;

function baseManifest(overrides: Record<string, unknown> = {}) {
  return {
    apiVersion: 'release.headways.dev/v1',
    release: {
      version: '1.0.0',
      tag: 'v1.0.0',
      sourceCommit: COMMIT_A,
      authorizedAt: '2026-12-31T00:00:00Z',
      strategyCommit: COMMIT_A,
      strategyDigest: DIGEST_STRATEGY,
    },
    contracts: {
      schema: '1.0.0',
      deployment: '1.0.0',
      controlPlane: '1.0.0',
      extensionApi: '1.0.0',
      archive: '1.0.0',
    },
    components: [
      {
        name: 'api',
        changed: true,
        image: `registry.example.test/core/api@${DIGEST_API}`,
        sourcePath: 'apps/api',
        sbom: 'sbom/api.spdx.json',
        provenance: 'provenance/api.intoto.jsonl',
      },
      {
        name: 'web',
        changed: true,
        image: `registry.example.test/core/web@${DIGEST_WEB}`,
        sourcePath: 'apps/web',
        sbom: 'sbom/web.spdx.json',
        provenance: 'provenance/web.intoto.jsonl',
      },
      {
        name: 'worker',
        changed: true,
        image: `registry.example.test/core/worker@${DIGEST_WORKER}`,
        sourcePath: 'apps/worker',
        sbom: 'sbom/worker.spdx.json',
        provenance: 'provenance/worker.intoto.jsonl',
      },
      {
        name: 'egress-gateway',
        changed: true,
        image: `registry.example.test/core/egress-gateway@${DIGEST_EGRESS}`,
        sourcePath: 'apps/egress-gateway',
        sbom: 'sbom/egress-gateway.spdx.json',
        provenance: 'provenance/egress-gateway.intoto.jsonl',
      },
    ],
    migrations: [],
    infrastructure: [{ name: 'helm-headways', moduleDigest: DIGEST_MANIFEST }],
    rollout: ['preflight', 'infrastructure', 'control-plane', 'data-plane', 'verify'],
    recovery: { guide: 'docs/operator-bootstrap-recovery.md', rollbackCompatible: [] },
    ...overrides,
  };
}

function baseComposition(overrides: Record<string, unknown> = {}) {
  return {
    apiVersion: 'extensions.headways.dev/v1',
    kind: 'CompositionProofV1',
    proofOnly: true,
    proofId: 'proof-stock-01',
    core: {
      releaseTag: 'v1.0.0',
      sourceCommit: COMMIT_A,
      releaseManifestDigest: DIGEST_MANIFEST,
      coreWebBuildDigest: DIGEST_BUNDLE,
      stockWebImageDigest: DIGEST_WEB,
    },
    reusedImages: [
      { name: 'api', digest: DIGEST_API },
      { name: 'worker', digest: DIGEST_WORKER },
      { name: 'egress-gateway', digest: DIGEST_EGRESS },
    ],
    ...overrides,
  };
}

test('accepts valid stock manifest with distinct core-web-build bundle', () => {
  const result = verifyComposition({
    manifest: baseManifest(),
    composition: baseComposition(),
    coreWebBuildDigest: DIGEST_BUNDLE,
    strict: true,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.transitionDebt, []);
});

test('rejects when core-web-build digest collides with stock web image digest', () => {
  const result = verifyComposition({
    manifest: baseManifest(),
    coreWebBuildDigest: DIGEST_WEB,
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'BUNDLE_NOT_DISTINCT'));
});

test('rejects reused image digest drift across composition shape', () => {
  const result = verifyComposition({
    manifest: baseManifest(),
    composition: baseComposition({
      reusedImages: [{ name: 'api', digest: `sha256:${'f'.repeat(64)}` }],
    }),
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'IMAGE_DIGEST_NOT_REUSED'));
});

test('denies synthetic external adapter without bearer auth or using non-loopback HTTP', () => {
  const result = verifyComposition({
    manifest: baseManifest(),
    composition: baseComposition({
      externalAdapter: {
        id: 'synthetic-adapter',
        version: '1.0.0',
        endpoint: 'http://adapter.example.test/hook',
        auth: 'none',
        sourceDigest: DIGEST_EXT_SRC,
      },
    }),
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'ADAPTER_AUTH_DENIED'));
  assert.ok(result.errors.some((e) => e.code === 'ADAPTER_INSECURE_HTTP_DENIED'));
});

test('allows loopback HTTP synthetic adapter with bearer auth', () => {
  const result = verifyComposition({
    manifest: baseManifest(),
    composition: baseComposition({
      externalAdapter: {
        id: 'synthetic-adapter',
        version: '1.0.0',
        endpoint: 'http://127.0.0.1:9090/hook',
        auth: 'bearer',
        sourceDigest: DIGEST_EXT_SRC,
      },
    }),
    strict: true,
  });
  assert.equal(result.ok, true);
});

test('validates privateWeb consumes unmodified core-web-build with no overrides or patches', () => {
  const bad = verifyComposition({
    manifest: baseManifest(),
    composition: baseComposition({
      privateWeb: {
        justification: 'In-product settings extension route',
        route: { path: '/bad/route', label: 'Ext', compatibility: '1.0.0' },
        extension: {
          id: 'example-ext',
          version: '1.0.0',
          sourceDigest: DIGEST_EXT_SRC,
          manifestDigest: DIGEST_MANIFEST,
        },
        build: {
          base: 'core-web-build',
          baseDigest: DIGEST_WEB,
          extensionSourceDigest: DIGEST_EXT_SRC,
          outputImageDigest: DIGEST_PRIVATE_WEB,
          dependencyOverrides: ['react@19.0.0'],
          patchedCoreFiles: ['apps/web/app/root.tsx'],
        },
      },
    }),
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.code === 'INVALID_EXTENSION_ROUTE'));
  assert.ok(bad.errors.some((e) => e.code === 'WEB_BUILD_BASE_DIGEST_MISMATCH'));
  assert.ok(bad.errors.some((e) => e.code === 'DEPENDENCY_OVERRIDE_DENIED'));
  assert.ok(bad.errors.some((e) => e.code === 'PATCHED_CORE_FILES_DENIED'));
});

test('rejects private @headways-* dependency scope leakage', () => {
  const manifest = baseManifest();
  manifest.components[0] = {
    ...manifest.components[0],
    sbom: 'sbom/@headways-private/api.spdx.json',
  };
  const result = verifyComposition({ manifest });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'PRIVATE_DEPENDENCY_LEAK'));
});

test('reports private registry reference as transitionDebt and fails in strict mode', () => {
  const manifest = baseManifest();
  manifest.components[0] = {
    ...manifest.components[0],
    image: `gcr.io/example-project/api@${DIGEST_API}`,
  };
  const nonStrict = verifyComposition({ manifest, strict: false });
  assert.equal(nonStrict.ok, true);
  assert.equal(nonStrict.transitionDebt.length, 1);

  const strict = verifyComposition({ manifest, strict: true });
  assert.equal(strict.ok, false);
  assert.ok(strict.errors.some((e) => e.code === 'TRANSITION_DEBT_FORBIDDEN'));
});

test('validates migrations, infrastructure, and rejects unknown top-level manifest properties', () => {
  const manifest = baseManifest({
    unexpectedField: true,
    migrations: [{ id: '20261231_init', phase: 'invalid' }],
    infrastructure: [{ name: 'helm-headways', moduleDigest: 'not-a-digest' }],
  });
  const result = verifyComposition({ manifest });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'UNKNOWN_FIELD'));
  assert.ok(result.errors.some((e) => e.code === 'INVALID_MIGRATION_PHASE'));
  assert.ok(result.errors.some((e) => e.code === 'INVALID_MODULE_DIGEST'));
});
