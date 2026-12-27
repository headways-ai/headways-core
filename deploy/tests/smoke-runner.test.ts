import { describe, expect, test } from 'vitest';
import { runSmoke } from '../scripts/smoke.js';

const ready = {
  status: 'ready',
  database: 'ok',
  deployment: {
    observeOnly: true,
    configuredMode: 'self_hosted',
    persistedMode: 'self_hosted',
    status: 'match',
  },
};

function makeFetch(
  overrides: {
    apiLive?: Record<string, unknown>;
    apiReady?: Record<string, unknown>;
    webLive?: Record<string, unknown>;
    webReady?: Record<string, unknown>;
    apiStatus?: number;
    webStatus?: number;
  } = {},
) {
  const responses: Record<string, { body: Record<string, unknown>; status: number }> = {
    'https://api.example/health': { body: overrides.apiLive ?? { status: 'ok' }, status: 200 },
    'https://api.example/health/ready': {
      body: overrides.apiReady ?? ready,
      status: overrides.apiStatus ?? 200,
    },
    'https://app.example/health': { body: overrides.webLive ?? { status: 'ok' }, status: 200 },
    'https://app.example/health/ready': {
      body: overrides.webReady ?? { status: 'ready', database: 'ok' },
      status: overrides.webStatus ?? 200,
    },
  };
  return (async (input: RequestInfo | URL) => {
    const match = responses[String(input)];
    if (!match) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(match.body), {
      status: match.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('post-deploy smoke runner', () => {
  test('passes a ready self-hosted installation with exactly one organization', async () => {
    const report = await runSmoke({
      apiUrl: 'https://api.example/',
      webUrl: 'https://app.example',
      expectedMode: 'self_hosted',
      expectedOrganizations: 1,
      fetchImpl: makeFetch(),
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
    expect(report.checks.every((check) => check.ok)).toBe(true);
  });

  test('fails when a single-organization installation contains a second organization', async () => {
    const report = await runSmoke({
      apiUrl: 'https://api.example',
      webUrl: 'https://app.example',
      expectedMode: 'self_hosted',
      expectedOrganizations: 1,
      fetchImpl: makeFetch(),
      countOrganizations: async () => 2,
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.name === 'single-organization')).toEqual({
      name: 'single-organization',
      ok: false,
      detail: 'expected 1, found 2',
    });
  });

  test('fails closed when the API is unready or its deployment mode is mismatched', async () => {
    const unready = await runSmoke({
      apiUrl: 'https://api.example',
      webUrl: 'https://app.example',
      expectedMode: 'self_hosted',
      fetchImpl: makeFetch({ apiStatus: 503 }),
    });
    expect(unready.ok).toBe(false);
    expect(unready.checks.find((check) => check.name === 'api-ready')).toMatchObject({
      ok: false,
      detail: 'HTTP 503',
    });

    const mismatch = await runSmoke({
      apiUrl: 'https://api.example',
      webUrl: 'https://app.example',
      expectedMode: 'self_hosted',
      fetchImpl: makeFetch({
        apiReady: {
          status: 'ready',
          database: 'ok',
          deployment: {
            observeOnly: true,
            configuredMode: 'self_hosted',
            persistedMode: 'managed_dedicated',
            status: 'mismatch',
          },
        },
      }),
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.checks.find((check) => check.name === 'deployment-mode')?.ok).toBe(false);
  });

  test('fails when the web app readiness check is unavailable', async () => {
    const report = await runSmoke({
      apiUrl: 'https://api.example',
      webUrl: 'https://app.example',
      expectedMode: 'self_hosted',
      fetchImpl: makeFetch({ webStatus: 503 }),
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.name === 'web-ready')).toMatchObject({
      ok: false,
      detail: 'HTTP 503',
    });
  });
});
