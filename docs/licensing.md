# Licensing and provenance

Headways Core is licensed under the [Apache License, Version 2.0](../LICENSE).
The MIT copyright and permission notice from the pinned source snapshot is
preserved verbatim in [`LICENSE-MIT`](../LICENSE-MIT). Source copied from the pinned
snapshot (including the shared packages extracted into this repository) remains
attributable to that preserved MIT notice. [`NOTICE`](../NOTICE) carries the
project attribution. Every workspace manifest — the root and the
packages — declares `"license": "Apache-2.0"` and stays `"private": true`.

## Dependency licenses

[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) lists the third-party
packages that were installed from `pnpm-lock.yaml` during the license review on
2026-12-27. The review used:

- Node.js 22.22.0 and pnpm 10.30.2;
- a clean export of the repository with
  `pnpm install --offline --frozen-lockfile`; and
- `pnpm licenses list --json` against the installed tree.

The generated [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) is the sole
source for the installed-package inventory and its per-license counts; its
summary is generated from `pnpm licenses list --json` on the installed tree. No
installed package declares GPL or AGPL, and none reports an unknown license. The
currently installed set includes one expression under review:

- **LGPL-3.0-or-later** — `@img/sharp-libvips-darwin-arm64@1.3.5` is installed as
  an optional dependency of `sharp@0.35.6`, which Next.js 16.4.6 lists under
  `optionalDependencies`. Its package.json declares LGPL-3.0-or-later; the npm
  package contains no LICENSE file and its README lists bundled libraries
  (`libvips`, `glib`, `libheif`, `librsvg`, `pango`, `fribidi`, `libarchive`)
  with LGPLv3, MPL-1.1, BSD, MIT, and other upstream terms and points at upstream
  license locations. Whether it is present in a final image depends on the image
  build (Next optional dependency; docs code does not import `next/image` or
  `sharp`). Redistribution notices and source-availability obligations are open,
  not assumed cleared or banned.

Points that need attention when the dependency set changes:

- **MPL-2.0** — `axe-core`, `lightningcss`, and `lightningcss-darwin-arm64` are
  file-level copyleft. The packages are unmodified and their sources remain
  available from their published npm packages.
- **CC-BY-4.0** — `caniuse-lite` requires attribution (browser data from
  caniuse.com, Ben Briggs and the Browserslist contributors).
- **CC0-1.0**, **0BSD**, **MIT-0**, **Python-2.0**, **BlueOak-1.0.0** — the
  review notes their conditions in the notices file.

`pnpm-lock.yaml` is the authoritative dependency graph. It also records
platform-specific and optional packages that a given install does not place on
disk; those are not part of the installed inventory above.

This is a declared-metadata inventory, not legal advice. It does not by itself
establish publication clearance.

## Assets and provenance

This seed tracks no binary or media assets. That was verified by scanning the
tracked file set and checking that every file is text. The machine-readable
inventory lives in
[`config/publication/asset-provenance.yaml`](../config/publication/asset-provenance.yaml)
and declares the asset list as empty. The same file records two exclusions that
must not enter the seed without a new provenance review:

- `packages/ui/fonts` — commercial typeface binaries with no public
  distribution license.
- `apps/docs/public` — the docs app is seeded without its logos, favicon, and
  fonts; those assets need provenance review before they are added.

When an asset is added, list its path, source, and license in the manifest.
`pnpm license:check` requires every declared asset to exist and every asset file
in the tree to be declared.

## Re-run the checks

```bash
pnpm install --frozen-lockfile
pnpm license:check
pnpm license:test
pnpm licenses list --json > /tmp/licenses.json
```

`pnpm license:check` verifies the LICENSE text, NOTICE, third-party notices
file, the Apache-2.0 license field on every manifest, and asset provenance.
