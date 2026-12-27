import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  ReleaseManifestError,
  assertRolloutOrder,
  canonicalJson,
  digestManifest,
  generateReleaseManifest,
  parseReleaseManifest,
  signReleaseManifest,
  verifyReleaseManifest,
  verifyEnvironmentCompatibility,
  type ReleaseManifest,
} from './index';

const digest = (character: string) => `sha256:${character.repeat(64)}`;
const commit = (character: string) => character.repeat(40);
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

function component(name: string, character: string) {
  return {
    name,
    image: `registry.example/headways/${name}@sha256:${character.repeat(64)}`,
    sourcePath: `apps/${name}`,
    sbom: `${name}.spdx.json`,
    provenance: `${name}.intoto.jsonl`,
  };
}

const release = {
  version: '1.2.0',
  tag: 'v1.2.0',
  sourceCommit: commit('a'),
  authorizedAt: '2026-09-23T21:00:00Z',
  strategyCommit: commit('b'),
  strategyDigest: digest('c'),
};

const contracts = {
  schema: '2026.09.0',
  deployment: '1.0.0',
  controlPlane: '1.0.0',
  extensionApi: '1.0.0',
  archive: '1.0.0',
};

const input = {
  release,
  contracts,
  components: [component('web', 'f'), component('api', 'd')],
  migrations: [
    { id: '202609230001_installation_mode', phase: 'expand' as const },
    { id: '202609230002_remove_old', phase: 'contract' as const },
  ],
  infrastructure: [{ name: 'gcp-core', moduleDigest: digest('e') }],
  recovery: { guide: 'recovery/v1.2.0.md', rollbackCompatible: ['1.1.0'] },
};

function makeManifest() {
  return generateReleaseManifest(input);
}

function expectManifestError(action: () => unknown, code?: string) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ReleaseManifestError);
    if (code) expect((error as ReleaseManifestError).code).toBe(code);
    return;
  }
  throw new Error('Expected ReleaseManifestError');
}

describe('release manifest schema and generation', () => {
  test('validates the API version, tag/commit binding, immutable image references, and rollout order', () => {
    expect(parseReleaseManifest(makeManifest()).apiVersion).toBe('release.headways.dev/v1');

    expectManifestError(() => parseReleaseManifest({ ...makeManifest(), apiVersion: 'v2' }));
    expectManifestError(() =>
      parseReleaseManifest({ ...makeManifest(), release: { ...release, tag: 'v9.9.9' } }),
    );
    expectManifestError(() =>
      parseReleaseManifest({
        ...makeManifest(),
        components: [{ ...component('api', 'd'), image: 'registry.example/headways/api:latest' }],
      }),
    );
    expectManifestError(() =>
      parseReleaseManifest({
        ...makeManifest(),
        components: [component('api', 'd'), component('api', 'e')],
      }),
    );
    expectManifestError(() =>
      parseReleaseManifest({
        ...makeManifest(),
        rollout: ['verify', 'preflight'],
      }),
    );
    expectManifestError(() =>
      parseReleaseManifest({
        ...makeManifest(),
        components: [
          {
            ...component('api', 'd'),
            changed: false,
          },
        ],
      }),
    );
  });

  test('sorts components, migrations, infrastructure, and rollout stages deterministically', () => {
    const left = makeManifest();
    const right = generateReleaseManifest({
      ...input,
      components: [...input.components].reverse(),
      migrations: [...input.migrations].reverse(),
      infrastructure: [...input.infrastructure].reverse(),
      rollout: [
        'verify',
        'schema-contract',
        'data-plane',
        'control-plane',
        'schema-expand',
        'infrastructure',
        'backup',
        'preflight',
      ],
    });

    expect(left.components.map((entry) => entry.name)).toEqual(['api', 'web']);
    expect(left.migrations.map((entry) => entry.id)).toEqual([
      '202609230001_installation_mode',
      '202609230002_remove_old',
    ]);
    expect(left.rollout).toEqual([
      'preflight',
      'backup',
      'infrastructure',
      'schema-expand',
      'control-plane',
      'data-plane',
      'schema-contract',
      'verify',
    ]);
    expect(canonicalJson(right)).toBe(canonicalJson(left));
    expect(digestManifest(right)).toBe(digestManifest(left));
  });

  test('derives changed and unchanged components and preserves prior release provenance', () => {
    const previous = generateReleaseManifest({
      ...input,
      release: {
        ...release,
        version: '1.1.0',
        tag: 'v1.1.0',
        sourceCommit: commit('9'),
      },
      components: [component('api', 'd'), component('web', 'e')],
    });
    const next = generateReleaseManifest({
      ...input,
      previous,
      components: [component('api', 'd'), component('web', 'f')],
    });
    const api = next.components.find((entry) => entry.name === 'api')!;
    const web = next.components.find((entry) => entry.name === 'web')!;

    expect(api.changed).toBe(false);
    expect(api.image).toBe(component('api', 'd').image);
    expect(api.reusedFrom).toEqual({
      releaseTag: 'v1.1.0',
      sourceCommit: commit('9'),
      manifestDigest: digestManifest(previous),
    });
    expect(web.changed).toBe(true);
    expect(web.reusedFrom).toBeUndefined();
  });

  test('rejects an unchanged claim whose artifact differs from the previous release', () => {
    const previous = makeManifest();
    expectManifestError(
      () =>
        generateReleaseManifest({
          ...input,
          previous,
          components: [
            {
              ...component('api', 'e'),
              changed: false,
            },
          ],
        }),
      'UNCHANGED_COMPONENT_DIFFERS',
    );
  });

  test('publishes a JSON Schema whose required shape matches the generated manifest', () => {
    const schema = JSON.parse(
      readFileSync(resolve(repoRoot, 'contracts/release/v1/release-manifest.schema.json'), 'utf8'),
    );
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.properties.apiVersion.const).toBe('release.headways.dev/v1');
    expect(schema.required).toEqual(
      expect.arrayContaining([
        'apiVersion',
        'release',
        'contracts',
        'components',
        'migrations',
        'infrastructure',
        'rollout',
        'recovery',
      ]),
    );
    expect(schema.$defs.component.properties.image.pattern).toContain('sha256');
  });
});

describe('release manifest verification', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const trustedKeys = { 'release-key-1': publicKey };
  const manifest = makeManifest();
  const signed = signReleaseManifest(manifest, privateKey, 'release-key-1');

  test('signs canonical manifest bytes and verifies the digest and Ed25519 signature', () => {
    expect(signed.digest).toBe(digestManifest(manifest));
    expect(verifyReleaseManifest(signed, { trustedKeys })).toEqual({ ok: true, errors: [] });

    const tampered = {
      ...signed,
      manifest: {
        ...manifest,
        recovery: { ...manifest.recovery, guide: 'recovery/tampered.md' },
      },
    };
    const result = verifyReleaseManifest(tampered, { trustedKeys });
    expect(result.ok).toBe(false);
    expect(result.errors.map((error) => error.code)).toEqual(
      expect.arrayContaining(['DIGEST_MISMATCH', 'SIGNATURE_INVALID']),
    );

    const wrongDigest = { ...signed, digest: digest('0') };
    expect(verifyReleaseManifest(wrongDigest, { trustedKeys }).ok).toBe(false);

    const unknownKey = {
      ...signed,
      signature: { ...signed.signature, keyId: 'unknown-key' },
    };
    expect(verifyReleaseManifest(unknownKey, { trustedKeys }).errors).toContainEqual(
      expect.objectContaining({ code: 'UNTRUSTED_SIGNING_KEY' }),
    );
  });

  test('rejects a signature from a different key and malformed signature values', () => {
    const other = generateKeyPairSync('ed25519');
    expect(
      verifyReleaseManifest(signed, { trustedKeys: { 'release-key-1': other.publicKey } }).ok,
    ).toBe(false);
    expect(
      verifyReleaseManifest(
        { ...signed, signature: { ...signed.signature, value: 'not a signature' } },
        { trustedKeys },
      ).ok,
    ).toBe(false);
  });

  test('checks contract major/minor compatibility and rollback-compatible current version', () => {
    expect(
      verifyEnvironmentCompatibility(manifest, {
        releaseVersion: '1.1.0',
        contracts,
      }).ok,
    ).toBe(true);

    const incompatible = verifyEnvironmentCompatibility(manifest, {
      releaseVersion: '1.1.0',
      contracts: { ...contracts, schema: '2027.01.0' },
    });
    expect(incompatible.ok).toBe(false);
    expect(incompatible.errors).toContainEqual(
      expect.objectContaining({ code: 'CONTRACT_MAJOR_MISMATCH' }),
    );

    const notRollbackCompatible = verifyEnvironmentCompatibility(manifest, {
      releaseVersion: '0.9.0',
      contracts,
    });
    expect(notRollbackCompatible.ok).toBe(false);
    expect(notRollbackCompatible.errors).toContainEqual(
      expect.objectContaining({ code: 'CURRENT_RELEASE_NOT_ROLLBACK_COMPATIBLE' }),
    );

    const downgrade = verifyEnvironmentCompatibility(manifest, {
      releaseVersion: '1.1.0',
      contracts: { ...contracts, controlPlane: '2.0.0' },
    });
    expect(downgrade.ok).toBe(false);
  });

  test('checks rollout order and rejects duplicates, unknown stages, and backward stages', () => {
    expect(() => assertRolloutOrder(makeManifest().rollout)).not.toThrow();
    expectManifestError(() => assertRolloutOrder(['preflight', 'backup', 'preflight']));
    expectManifestError(() => assertRolloutOrder(['preflight', 'not-a-stage']));
    expectManifestError(() => assertRolloutOrder(['backup', 'preflight']));
  });

  test('verification refuses a non-release manifest or a manifest whose rollout is reordered', () => {
    const reordered = { ...manifest, rollout: [...manifest.rollout].reverse() };
    const result = verifyReleaseManifest(
      { ...signed, manifest: reordered, digest: digestManifest(reordered as ReleaseManifest) },
      { trustedKeys },
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ code: 'ROLLOUT_ORDER_INVALID' }),
    );
    expect(verifyReleaseManifest({ manifest: null }, { trustedKeys }).ok).toBe(false);
  });
});
