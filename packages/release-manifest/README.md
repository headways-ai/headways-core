# @headways/release-manifest

Typed release metadata for the tagged, content-addressed Cloud release train.
The package is consumed from source and has no runtime dependency beyond Node's
built-in cryptography.

The published JSON Schema lives at
[`contracts/release/v1/release-manifest.schema.json`](../../contracts/release/v1/release-manifest.schema.json).
The normative contract is [`specs/008-open-source-platform/contracts/release-manifest.md`](../../specs/008-open-source-platform/contracts/release-manifest.md).

## Manifest body

A release manifest names one authorized source revision, the contract versions
it supports, every immutable artifact, migration, and infrastructure module,
the ordered rollout, and a rollback guide.

- Images must be digest-addressed (`...@sha256:<64 hex>`).
- `release.tag` must equal `v` plus `release.version`.
- `components` is sorted by name by the generator. `migrations` sorts by ID,
  `infrastructure` by name, and rollout stages use the canonical order:
  `preflight`, `backup`, `infrastructure`, `schema-expand`, `control-plane`,
  `data-plane`, `schema-contract`, `verify`.
- A changed component has no prior reuse declaration. An unchanged component
  must carry `reusedFrom` with the prior release tag, source commit, and
  manifest digest.

## Generate

`generateReleaseManifest` is deterministic: it sorts those collections before
building the body, and it never reads the clock. Supply `authorizedAt` from the
authorization record.

```ts
import { generateReleaseManifest } from '@headways/release-manifest';

const manifest = generateReleaseManifest({
  release: {
    version: '1.2.0',
    tag: 'v1.2.0',
    sourceCommit: '<40-hex>',
    authorizedAt: '2026-09-23T21:00:00Z',
    strategyCommit: '<40-hex>',
    strategyDigest: 'sha256:<64-hex>',
  },
  contracts: {
    schema: '2026.09.0',
    deployment: '1.0.0',
    controlPlane: '1.0.0',
    extensionApi: '1.0.0',
    archive: '1.0.0',
  },
  components: [
    {
      name: 'api',
      image: 'registry.example/headways/api@sha256:<64-hex>',
      sourcePath: 'apps/api',
      sbom: 'api.spdx.json',
      provenance: 'api.intoto.jsonl',
    },
  ],
  migrations: [{ id: '202609230001_installation_mode', phase: 'expand' }],
  infrastructure: [{ name: 'gcp-core', moduleDigest: 'sha256:<64-hex>' }],
  recovery: { guide: 'recovery/v1.2.0.md', rollbackCompatible: ['1.1.0'] },
  previous: priorManifest,
});
```

Without `previous`, components are marked changed. With `previous`, a component
whose image, source path, SBOM, and provenance match the prior manifest is
marked unchanged and gets a `reusedFrom` declaration. A fresh component is
changed. A component may declare `changed` explicitly, but an unchanged claim
must match the prior artifact and retain its provenance. Invalid contradictions
throw `ReleaseManifestError`.

## Digest, signature, and verification

`digestManifest(manifest)` hashes the canonical JSON of the manifest body:
sorted object keys, no insignificant whitespace, and no `undefined` members.
The signed value is the UTF-8 bytes of:

```text
release.headways.dev/v1
sha256:<manifest digest>
<canonical manifest JSON>
```

`signReleaseManifest(manifest, privateKey, keyId)` returns the signed envelope:

```ts
{
  manifest,
  digest: 'sha256:<64-hex>',
  signature: { algorithm: 'ed25519', keyId: 'release-key-1', value: '<base64>' },
}
```

`verifyReleaseManifest(envelope, { trustedKeys, environment })` validates the
manifest shape, the digest, the Ed25519 signature over the signed value, the
rollout order, and optional environment compatibility. Pass the trusted public
keys as `{ [keyId]: publicKey }`; a PEM string, a Buffer, or a Node `KeyObject`
is accepted. The function returns `{ ok, errors }` and does not read keys from
the environment or network. `assertVerifiedReleaseManifest(result)` turns a
failure into a `ReleaseManifestError`.

`verifyEnvironmentCompatibility(manifest, { releaseVersion, contracts })`
requires the same major contract version, refuses a candidate older than the
current contract, and requires the current release version to be listed in
`recovery.rollbackCompatible` unless it is the same version being re-promoted.
This is a preflight check, not proof that a tag is authorized; use the tag
verification and promotion workflow for that.

## API

| Export                                      | Purpose                                                     |
| ------------------------------------------- | ----------------------------------------------------------- |
| `parseReleaseManifest`                      | Validate and return a typed manifest body                   |
| `generateReleaseManifest`                   | Build a sorted, deterministic manifest                      |
| `canonicalJson`                             | Serialize a value for content addressing                    |
| `digestManifest`                            | Return the `sha256:` content address                        |
| `signReleaseManifest`                       | Create the signed envelope                                  |
| `verifyReleaseManifest`                     | Check manifest, digest, signature, rollout, and environment |
| `verifyReleaseManifestSignature`            | Verify only the Ed25519 signature                           |
| `verifyReleaseDigest`                       | Verify only the content address                             |
| `verifyEnvironmentCompatibility`            | Check contract major/version and rollback compatibility     |
| `assertRolloutOrder` / `verifyRolloutOrder` | Enforce or test canonical stage order                       |
| `ReleaseManifestError`                      | Typed rejection with `code` and `path`                      |

## Tests

```sh
pnpm --filter @headways/release-manifest test
pnpm --filter @headways/release-manifest type-check
pnpm --filter @headways/release-manifest lint
```
