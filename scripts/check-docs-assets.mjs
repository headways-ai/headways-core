#!/usr/bin/env node
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const generated = new Set(
  `.next .source .turbo node_modules public coverage dist build out`.split(/\s+/),
);
const assetPath =
  /(?<![A-Za-z0-9_.:/@-])(\/[A-Za-z0-9_@%.-]+(?:\/[A-Za-z0-9_@%.-]+)*\.(?:png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|pdf|zip|wasm))(?=$|["')\s?#])/gi;

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (generated.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (entry.isFile()) yield full;
  }
}

function inspect(root) {
  const findings = new Map();
  function add(code, path) {
    findings.set(`${path}\0${code}`, { code, path });
  }
  let scanned = 0;
  let references = 0;
  const docs = join(root, 'apps', 'docs');
  try {
    if (!lstatSync(docs).isDirectory()) {
      add('DOCS_APP_MISSING', 'apps/docs');
      return { findings: [...findings.values()], scanned: { files: 0, references: 0 } };
    }
  } catch {
    add('DOCS_APP_MISSING', 'apps/docs');
    return { findings: [...findings.values()], scanned: { files: 0, references: 0 } };
  }

  for (const path of files(docs)) {
    let content;
    try {
      const buffer = readFileSync(path);
      if (buffer.includes(0)) continue;
      content = buffer.toString('utf8');
    } catch {
      continue;
    }
    scanned += 1;
    for (const match of content.matchAll(assetPath)) {
      const reference = match[1];
      if (reference.startsWith('/_next/')) continue;
      references += 1;
      try {
        if (!lstatSync(join(docs, 'public', reference.slice(1))).isFile())
          add('DOCS_ASSET_MISSING', reference);
      } catch {
        add('DOCS_ASSET_MISSING', reference);
      }
    }
  }

  return {
    findings: [...findings.values()].sort(
      (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
    ),
    scanned: { files: scanned, references },
  };
}

function main(args) {
  let json = false;
  if (args.includes('--json')) {
    json = true;
    args = args.filter((arg) => arg !== '--json');
  }
  if (args.length > 1 || args[0]?.startsWith('-')) return 'USAGE';
  const root = resolve(args[0] ?? repoRoot);
  try {
    if (!lstatSync(root).isDirectory()) return 'ROOT_NOT_DIRECTORY';
  } catch {
    return 'ROOT_NOT_DIRECTORY';
  }
  const { findings, scanned } = inspect(root);
  const ok = findings.length === 0;
  if (json) console.log(JSON.stringify({ ok, scanned, findings }));
  else {
    const counts = `files=${scanned.files} references=${scanned.references}`;
    console.log(
      ok
        ? `docs-assets: PASS ${counts}`
        : `docs-assets: FAIL findings=${findings.length} ${counts}`,
    );
    for (const { code, path } of findings)
      console.log(`FAIL ${code} ${path.replace(/[\r\n]/g, ' ')}`);
  }
  process.exitCode = ok ? 0 : 1;
  return undefined;
}

let error;
try {
  error = main(process.argv.slice(2));
} catch {
  error = 'INTERNAL_ERROR';
}
if (error) {
  console.error(`docs-assets: error ${error}`);
  process.exitCode = 2;
}
