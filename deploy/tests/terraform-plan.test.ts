import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const reference = resolve(repoRoot, 'deploy/terraform/gcp/reference');

describe('public clean-project GCP composition validation', () => {
  it('publishes the clean-project reference composition', () => {
    for (const name of ['main.tf', 'variables.tf', 'outputs.tf']) {
      expect(existsSync(resolve(reference, name)), name).toBe(true);
    }
  });

  it('validates the reference composition with OpenTofu', () => {
    execFileSync('tofu', ['-chdir=' + reference, 'init', '-backend=false'], {
      cwd: repoRoot,
      stdio: 'pipe',
    });
    execFileSync('tofu', ['-chdir=' + reference, 'validate'], {
      cwd: repoRoot,
      stdio: 'pipe',
    });
  });
});
