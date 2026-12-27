import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { validateInstallationText } from '../scripts/validate-installation.js';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const example = readFileSync(
  resolve(repoRoot, 'deploy/examples/gcp/installation.example.yaml'),
  'utf8',
);

describe('redacted installation validation', () => {
  test('validates the self-hosted example and reports only a redacted summary', () => {
    const result = validateInstallationText(example);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.summary).toMatchObject({
      name: 'example-headways',
      mode: 'self_hosted',
      releaseVersion: '1.0.0',
      organizationSlug: 'example-org',
      localAccounts: true,
      oidcConfigured: false,
      modelCredentialSecretRefs: 1,
      connectorCredentialSecretRefs: 1,
      observabilityConfigured: true,
      backupSchedule: '0 2 * * *',
      controlPlaneConfigured: false,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('secret://');
    expect(serialized).not.toContain('collector.example.com');
    expect(serialized).not.toContain('example-headways-files');
  });

  test('returns a path-bound diagnostic without echoing secret references or endpoints', () => {
    const invalid = example.replace('outboundPolicy: deny-by-default', 'outboundPolicy: allow-all');
    const result = validateInstallationText(invalid);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected invalid installation manifest');
    expect(result.error).toMatchObject({
      code: 'INVALID_VALUE',
      path: '$.spec.network.outboundPolicy',
    });
    expect(JSON.stringify(result)).not.toContain('secret://');
    expect(JSON.stringify(result)).not.toContain('collector.example.com');
  });

  test('rejects secret-value fields rather than printing them', () => {
    const invalid = example.replace(
      '    postgresSecretRef: secret://postgres/main',
      '    postgresSecretRef: secret://postgres/main\n    postgresPassword: do-not-echo',
    );
    const result = validateInstallationText(invalid);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('do-not-echo');
  });
});
