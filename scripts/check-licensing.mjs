#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';

const generated = new Set(
  `.git .cache .next .pnpm-store .react-router .turbo build coverage dist
  node_modules out storybook-static target`.split(/\s+/),
);
const assetExtensions = new Set(
  `.png .jpg .jpeg .gif .webp .ico .bmp .tif .tiff .avif .svg
  .woff .woff2 .ttf .otf .eot .mp4 .webm .mov .mp3 .wav .ogg .flac
  .pdf .zip .gz .tgz .bz2 .xz .7z .rar .tar .wasm .bin .jar .dmg .pkg
  .exe .so .dylib .a .o .sqlite .sqlite3 .db`.split(/\s+/),
);
const assetManifest = 'config/publication/asset-provenance.yaml';
const packageLicense = 'Apache-2.0';
const workspaceManifest = /^(?:packages\/[^/]+|apps\/docs|apps\/ingest)\/package\.json$/;

function repositoryPaths(root) {
  const paths = new Set();
  let fromGit = false;
  try {
    if (lstatSync(resolve(root, '.git'))) {
      const files = execFileSync(
        'git',
        ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      for (const path of files.split('\0').filter(Boolean)) paths.add(path);
      fromGit = true;
    }
  } catch {
    // Exported source trees have no Git metadata.
  }
  function walk(dir = '') {
    for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (generated.has(entry.name) || entry.name === '.DS_Store') continue;
      if (entry.isDirectory()) walk(path);
      else if (!fromGit) paths.add(path);
    }
  }
  walk();
  return paths;
}

function inspect(root, parse) {
  const findings = new Map();
  function add(code, path) {
    findings.set(`${path}\0${code}`, { code, path });
  }
  const files = repositoryPaths(root);
  const text = (path) => readFileSync(resolve(root, path), 'utf8');

  if (!files.has('LICENSE')) add('LICENSE_MISSING', 'LICENSE');
  else {
    const license = text('LICENSE');
    if (
      !/Apache License\s+Version 2\.0/.test(license) ||
      !/TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/.test(license)
    ) {
      add('LICENSE_NOT_APACHE_2_0', 'LICENSE');
    }
  }

  if (!files.has('LICENSE-MIT')) add('MIT_LICENSE_MISSING', 'LICENSE-MIT');
  else {
    const mit = text('LICENSE-MIT');
    if (
      !/MIT License/.test(mit) ||
      !/Copyright \(c\) 2026 Headways/.test(mit) ||
      !/Permission is hereby granted, free of charge/.test(mit) ||
      !/THE SOFTWARE IS PROVIDED "AS IS"/.test(mit)
    )
      add('MIT_LICENSE_NOT_PRESERVED', 'LICENSE-MIT');
  }

  if (!files.has('NOTICE')) add('NOTICE_MISSING', 'NOTICE');
  else if (!/Headways/.test(text('NOTICE'))) add('NOTICE_WITHOUT_ATTRIBUTION', 'NOTICE');

  if (!files.has('THIRD_PARTY_NOTICES.md'))
    add('THIRD_PARTY_NOTICES_MISSING', 'THIRD_PARTY_NOTICES.md');

  let packages = 0;
  for (const path of [...files].sort()) {
    if (path !== 'package.json' && !workspaceManifest.test(path)) continue;
    packages += 1;
    const manifest = JSON.parse(text(path));
    if (typeof manifest.license !== 'string') add('PACKAGE_LICENSE_MISSING', path);
    else if (manifest.license !== packageLicense) add('PACKAGE_LICENSE_NOT_APACHE_2_0', path);
  }

  const declared = new Set();
  let assets = 0;
  if (!files.has(assetManifest)) add('ASSET_PROVENANCE_MISSING', assetManifest);
  else {
    let inventory;
    try {
      inventory = parse(text(assetManifest));
    } catch {
      inventory = null;
    }
    if (
      inventory === null ||
      typeof inventory !== 'object' ||
      Array.isArray(inventory) ||
      inventory.version !== 1 ||
      !Array.isArray(inventory.assets)
    ) {
      add('ASSET_PROVENANCE_INVALID', assetManifest);
    } else {
      for (const entry of inventory.assets) {
        if (
          entry === null ||
          typeof entry !== 'object' ||
          typeof entry.path !== 'string' ||
          typeof entry.source !== 'string' ||
          typeof entry.license !== 'string' ||
          entry.path === ''
        ) {
          add('ASSET_PROVENANCE_INCOMPLETE', assetManifest);
          continue;
        }
        declared.add(entry.path);
        assets += 1;
        if (!files.has(entry.path)) add('ASSET_DECLARED_MISSING', entry.path);
      }
      for (const entry of Array.isArray(inventory.excluded) ? inventory.excluded : []) {
        if (entry === null || typeof entry !== 'object' || typeof entry.path !== 'string') continue;
        const prefix = entry.path.replace(/\/+$/, '');
        for (const path of files) {
          if (path === prefix || path.startsWith(`${prefix}/`)) add('EXCLUDED_ASSET_PRESENT', path);
        }
      }
    }
  }

  for (const path of files) {
    if (assetExtensions.has(extname(path).toLowerCase()) && !declared.has(path))
      add('ASSET_UNDECLARED', path);
  }

  return {
    findings: [...findings.values()].sort(
      (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
    ),
    scanned: { files: files.size, workspacePackages: packages, assets },
  };
}

function main(args) {
  let json = false;
  if (args.includes('--json')) {
    json = true;
    args = args.filter((arg) => arg !== '--json');
  }
  if (args[0] === '--root' && args.length === 2) args = args.slice(1);
  if (args.length > 1 || args[0]?.startsWith('-')) return 'USAGE';
  const root = resolve(args[0] ?? '.');
  try {
    if (!lstatSync(root).isDirectory()) return 'ROOT_NOT_DIRECTORY';
  } catch {
    return 'ROOT_NOT_DIRECTORY';
  }
  let parse;
  try {
    ({ parse } = createRequire(import.meta.url)('yaml'));
  } catch {
    return 'RUNTIME_DEPENDENCY_MISSING';
  }
  const { findings, scanned } = inspect(root, parse);
  const ok = findings.length === 0;
  if (json) console.log(JSON.stringify({ ok, scanned, findings }));
  else {
    const counts = `files=${scanned.files} packages=${scanned.workspacePackages} assets=${scanned.assets}`;
    console.log(
      ok ? `licensing: PASS ${counts}` : `licensing: FAIL findings=${findings.length} ${counts}`,
    );
    for (const { code, path } of findings)
      console.log(`FAIL ${code} ${path.replace(/[\r\n]/g, ' ')}`);
  }
  process.exitCode = ok ? 0 : 1;
}

let error;
try {
  error = main(process.argv.slice(2));
} catch {
  error = 'INTERNAL_ERROR';
}
if (error) {
  console.error(`licensing: error ${error}`);
  process.exitCode = 2;
}
