import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { postOtlp } from '../src/delivery.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('OTEL sink configuration', () => {
  it('requires an explicit endpoint and makes no fallback request', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await postOtlp('', 'logs', {}, 'authorization', 'Bearer test', fetchImpl);
    expect(result).toMatchObject({ ok: false, kind: 'CONFIG' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('contains no Headways production sink default', () => {
    const sources = sourceFiles(resolve(packageRoot, 'src'))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(sources).not.toMatch(/headways\.ai|headways[-_]otel|headways-otel/);
  });
});
