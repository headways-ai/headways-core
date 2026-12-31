import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SLACK_INSTALL_SOURCES,
  TEAMS_ASSISTANT_ROUTINE_DESCRIPTION,
  TEAMS_ASSISTANT_ROUTINE_NAME,
  TEAMS_ASSISTANT_SYSTEM_INSTRUCTION,
} from './index.js';

const srcDir = dirname(fileURLToPath(import.meta.url));
const sourceFiles = readdirSync(srcDir).filter(
  (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
);
const stripComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sources = Object.fromEntries(
  sourceFiles.map((file) => [file, stripComments(readFileSync(join(srcDir, file), 'utf8'))]),
);
const allSource = Object.values(sources).join('\n');
const referencing = (name: string) => sourceFiles.filter((file) => sources[file]!.includes(name));

const TEAMS_ASSISTANT_SYSTEM_INSTRUCTION_SHA256 =
  '72c279d4a2a451c03e60f072cb7e487010cec7b0ab447afea1305c155a5627ba';
const sideEffectImport = /(^|[;\n])\s*import\s*['"]/m;

function importSpecifiers(text: string): string[] {
  const specifiers: string[] = [];
  for (const match of text.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g)) specifiers.push(match[1]!);
  for (const match of text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g))
    specifiers.push(match[1]!);
  for (const match of text.matchAll(/(^|[;\n])\s*import\s*['"]([^'"]+)['"]/g))
    specifiers.push(match[2]!);
  return specifiers;
}

describe('hosted-looking labels stay inert', () => {
  it('keeps the Slack install source as a bounded telemetry label', () => {
    expect(SLACK_INSTALL_SOURCES).toEqual(['headways', 'byo']);
    expect(referencing('SLACK_INSTALL_SOURCES')).toEqual(['slack-installation-signals.ts']);
    expect(sources['slack-installation-signals.ts']).toContain(
      "export const SLACK_INSTALL_SOURCES = ['headways', 'byo'] as const;",
    );
  });

  it('keeps the Teams assistant brand as plain prompt constants', () => {
    expect(TEAMS_ASSISTANT_ROUTINE_NAME).toBe('Headways Assistant');
    expect(TEAMS_ASSISTANT_ROUTINE_DESCRIPTION).toBe(
      'Built-in assistant for Microsoft Teams private conversations.',
    );
    expect(createHash('sha256').update(TEAMS_ASSISTANT_SYSTEM_INSTRUCTION).digest('hex')).toBe(
      TEAMS_ASSISTANT_SYSTEM_INSTRUCTION_SHA256,
    );
    expect(referencing('TEAMS_ASSISTANT_ROUTINE_NAME')).toEqual(['contracts.ts']);
    expect(referencing('TEAMS_ASSISTANT_ROUTINE_DESCRIPTION')).toEqual(['contracts.ts']);
    expect(referencing('TEAMS_ASSISTANT_SYSTEM_INSTRUCTION')).toEqual(['contracts.ts']);
  });

  it('has no credential, registration, endpoint, default-selection, or entitlement path', () => {
    expect(
      Object.keys(
        JSON.parse(readFileSync(join(srcDir, '..', 'package.json'), 'utf8')).dependencies,
      ),
    ).toEqual(['zod']);
    for (const [file, text] of Object.entries(sources)) {
      expect(text, `${file}: side-effect import`).not.toMatch(sideEffectImport);
      for (const specifier of importSpecifiers(text)) {
        const allowed =
          specifier === 'zod' || (specifier.startsWith('./') && !specifier.includes('..'));
        expect(allowed, `${file}: ${specifier}`).toBe(true);
        if (specifier.startsWith('./')) {
          const target = resolve(srcDir, specifier).replace(/\.js$/, '.ts');
          expect(target.startsWith(srcDir + sep), `${file}: ${specifier}`).toBe(true);
          expect(existsSync(target), `${file}: ${specifier}`).toBe(true);
        }
      }
    }
    expect(allSource).not.toMatch(
      /process\.env|import\.meta\.env|globalThis\.fetch|\bfetch\s*\(|XMLHttpRequest|node:http|node:https|node:net|node:tls|@headways\/db|@headways\/auth|@headways\/enterprise-identity|\brequire\s*\(/,
    );
  });
});
