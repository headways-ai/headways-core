#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const supplementPath = 'config/publication/core-classification-supplement.yaml';
const generated = new Set(
  `.git .cache .next .pnpm-store .react-router .turbo build coverage dist
  node_modules out storybook-static target`.split(/\s+/),
);
const globChars = /[*?[\]{}]/;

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
  let rules = 0;
  let paths = 0;

  if (!files.has(supplementPath)) add('CLASSIFICATION_SUPPLEMENT_MISSING', supplementPath);
  else {
    let document;
    try {
      document = parse(readFileSync(resolve(root, supplementPath), 'utf8'));
    } catch {
      document = null;
    }
    if (
      document === null ||
      typeof document !== 'object' ||
      Array.isArray(document) ||
      document.version !== 1 ||
      !Array.isArray(document.rules)
    ) {
      add('CLASSIFICATION_SUPPLEMENT_INVALID', supplementPath);
    } else {
      const seen = new Set();
      for (const rule of document.rules) {
        const valid =
          rule !== null &&
          typeof rule === 'object' &&
          typeof rule.id === 'string' &&
          rule.id !== '' &&
          rule.class === 'CORE' &&
          typeof rule.reason === 'string' &&
          rule.reason !== '' &&
          Array.isArray(rule.exact) &&
          rule.exact.length > 0 &&
          rule.prefix === undefined &&
          rule.glob === undefined;
        if (!valid) {
          add('CLASSIFICATION_RULE_INVALID', supplementPath);
          continue;
        }
        rules += 1;
        for (const path of rule.exact) {
          if (
            typeof path !== 'string' ||
            path === '' ||
            path.startsWith('/') ||
            path.endsWith('/') ||
            globChars.test(path)
          ) {
            add('CLASSIFICATION_RULE_NOT_EXACT', supplementPath);
            continue;
          }
          if (!files.has(path)) {
            add('CLASSIFIED_PATH_MISSING', path);
            continue;
          }
          if (seen.has(path)) add('CLASSIFIED_PATH_DUPLICATE', path);
          else seen.add(path);
          paths += 1;
        }
      }
    }
  }

  return {
    findings: [...findings.values()].sort(
      (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
    ),
    scanned: { files: files.size, rules, paths },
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
    const counts = `files=${scanned.files} rules=${scanned.rules} paths=${scanned.paths}`;
    console.log(
      ok
        ? `classification: PASS ${counts}`
        : `classification: FAIL findings=${findings.length} ${counts}`,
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
  console.error(`classification: error ${error}`);
  process.exitCode = 2;
}
