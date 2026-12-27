import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const chart = resolve(repoRoot, 'deploy/helm/headways');

describe('public deployment chart validation', () => {
  it('publishes the umbrella chart and its deployment-mode values schema', () => {
    for (const name of ['Chart.yaml', 'values.yaml', 'values.schema.json']) {
      expect(existsSync(resolve(chart, name)), name).toBe(true);
    }
    const schema = JSON.parse(readFileSync(resolve(chart, 'values.schema.json'), 'utf8')) as {
      type?: string;
    };
    expect(schema.type).toBe('object');
  });

  it('renders the chart for a self-hosted installation', () => {
    const output = execFileSync(
      'helm',
      ['template', 'headways', chart, '--set', 'deploymentMode=self_hosted'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    expect(output.length).toBeGreaterThan(0);
  });
});
