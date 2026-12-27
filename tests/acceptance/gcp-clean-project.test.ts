import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { validateInstallationText } from '../../deploy/scripts/validate-installation.js';
import { runSmoke } from '../../deploy/scripts/smoke.js';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const example = readFileSync(
  resolve(repoRoot, 'deploy/examples/gcp/installation.example.yaml'),
  'utf8',
);

function cleanDeploymentFetch(): typeof fetch {
  const responses = new Map<string, unknown>([
    ['https://api.example/health', { status: 'ok' }],
    [
      'https://api.example/health/ready',
      {
        status: 'ready',
        database: 'ok',
        deployment: {
          observeOnly: true,
          configuredMode: 'self_hosted',
          persistedMode: 'self_hosted',
          status: 'match',
        },
      },
    ],
    ['https://web.example/health', { status: 'ok' }],
    ['https://web.example/health/ready', { status: 'ready', database: 'ok' }],
  ]);
  return (async (input: RequestInfo | URL) => {
    const body = responses.get(String(input));
    if (!body) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('clean-project GCP lifecycle acceptance', () => {
  test('validates the reference installation manifest before deployment', () => {
    const validation = validateInstallationText(example);
    expect(validation.ok).toBe(true);
    if (!validation.ok) throw new Error(validation.error.message);
    expect(validation.summary).toMatchObject({
      mode: 'self_hosted',
      releaseVersion: '1.0.0',
      organizationSlug: 'example-org',
      controlPlaneConfigured: false,
    });
  });

  test('passes baseline smoke checks for a clean deployed single-organization fixture', async () => {
    const report = await runSmoke({
      apiUrl: 'https://api.example',
      webUrl: 'https://web.example',
      expectedMode: 'self_hosted',
      expectedOrganizations: 1,
      fetchImpl: cleanDeploymentFetch(),
      countOrganizations: async () => 1,
    });
    expect(report.ok).toBe(true);
    expect(report.checks.map((check) => check.name)).toEqual([
      'api-live',
      'api-ready',
      'deployment-mode',
      'web-live',
      'web-ready',
      'single-organization',
    ]);
  });

  test('fails closed when the clean deployment is unready or has an extra organization', async () => {
    const report = await runSmoke({
      apiUrl: 'https://api.example',
      webUrl: 'https://web.example',
      expectedMode: 'self_hosted',
      expectedOrganizations: 1,
      fetchImpl: cleanDeploymentFetch(),
      countOrganizations: async () => 2,
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.name === 'single-organization')?.ok).toBe(false);
  });
});
