import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(packageRoot, 'package.json');

type ExportValue = string | string[] | { [condition: string]: ExportValue };

function exportTargets(value: ExportValue): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(exportTargets);
  return Object.values(value).flatMap(exportTargets);
}

describe('@repo/ui public export targets', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    exports?: Record<string, ExportValue>;
  };
  const exports = manifest.exports ?? {};

  it('declares an existing file for every public subpath export', () => {
    expect(Object.keys(exports).length).toBeGreaterThan(0);
    const missing = Object.entries(exports).flatMap(([subpath, value]) =>
      exportTargets(value)
        .filter((target) => !existsSync(path.resolve(packageRoot, target)))
        .map((target) => `${subpath} -> ${target}`),
    );
    expect(missing).toEqual([]);
    expect(exports['./pixel-grid']).toBeUndefined();
    expect(exports['./dither-image']).toBeUndefined();
  });
});
