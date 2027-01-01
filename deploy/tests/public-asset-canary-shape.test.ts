// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const umbrellaDir = resolve(repoRoot, 'deploy/helm/headways');
const chartsDir = resolve(umbrellaDir, 'charts');

function readChartFile(chart: string, relPath: string): string {
  return readFileSync(resolve(chartsDir, chart, relPath), 'utf8');
}

test('umbrella chart publishes deployment-mode schema and opt-in subcharts', () => {
  assert.equal(existsSync(resolve(umbrellaDir, 'Chart.yaml')), true);
  assert.equal(existsSync(resolve(umbrellaDir, 'values.yaml')), true);
  assert.equal(existsSync(resolve(umbrellaDir, 'values.schema.json')), true);
  assert.equal(existsSync(resolve(umbrellaDir, 'templates/deployment-mode.yaml')), true);

  const schema = JSON.parse(readFileSync(resolve(umbrellaDir, 'values.schema.json'), 'utf8')) as {
    type?: string;
  };
  assert.equal(schema.type, 'object');
});

test('HTTP-serving subcharts expose readiness and liveness probes for canary gating', () => {
  const expectations: Array<{ chart: string; readiness: RegExp; liveness: RegExp; startup?: RegExp }> = [
    {
      chart: 'api',
      readiness: /readinessProbe:[\s\S]*?path:\s*\/health\/ready/,
      liveness: /livenessProbe:[\s\S]*?path:\s*\/health\b/,
    },
    {
      chart: 'web',
      readiness: /readinessProbe:[\s\S]*?path:\s*\/health\b/,
      liveness: /livenessProbe:[\s\S]*?path:\s*\/health\b/,
      startup: /startupProbe:[\s\S]*?path:\s*\/health\b/,
    },
    {
      chart: 'egress-gateway',
      readiness: /readinessProbe:[\s\S]*?path:\s*\/readyz\b/,
      liveness: /livenessProbe:[\s\S]*?path:\s*\/health\b/,
    },
    {
      chart: 'ingest',
      readiness: /readinessProbe:[\s\S]*?path:\s*\/health\b/,
      liveness: /livenessProbe:[\s\S]*?path:\s*\/health\b/,
    },
  ];

  for (const spec of expectations) {
    const deploy = readChartFile(spec.chart, 'templates/deployment.yaml');
    assert.match(deploy, spec.readiness, `${spec.chart} missing readinessProbe`);
    assert.match(deploy, spec.liveness, `${spec.chart} missing livenessProbe`);
    if (spec.startup) {
      assert.match(deploy, spec.startup, `${spec.chart} missing startupProbe`);
    }
  }
});

test('core subcharts enforce immutable sha256 digest pinning for deterministic rollback', () => {
  for (const chart of ['api', 'web', 'worker', 'egress-gateway', 'agent-runner']) {
    const helpers = readChartFile(chart, 'templates/_helpers.tpl');
    const values = readChartFile(chart, 'values.yaml');
    const deploy = readChartFile(chart, 'templates/deployment.yaml');

    assert.match(helpers, /(?:fail|required)\s+"image\.repository is required"/, `${chart} missing repository guard`);
    assert.match(helpers, /(?:fail|required)\s+"image\.digest is required"/, `${chart} missing digest guard`);
    assert.match(helpers, /\^sha256:\[0-9a-f\]\{64\}\$/, `${chart} missing sha256 regex guard`);
    assert.match(values, /^\s*digest:\s*''/m, `${chart} should default image.digest to empty string`);
    assert.match(deploy, new RegExp(`include "${chart}\\.image"`), `${chart} must render via digest helper`);
  }
});

test('zero-downtime rollout, graceful termination, and failover PDB shape are configured', () => {
  for (const chart of ['api', 'web', 'worker', 'egress-gateway']) {
    const values = readChartFile(chart, 'values.yaml');
    const deploy = readChartFile(chart, 'templates/deployment.yaml');

    assert.match(deploy, /type:\s*RollingUpdate/, `${chart} must use RollingUpdate`);
    assert.match(values, /maxSurge:\s*1/, `${chart} must configure maxSurge: 1`);
    assert.match(values, /maxUnavailable:\s*0/, `${chart} must configure maxUnavailable: 0`);
    assert.match(values, /terminationGracePeriodSeconds:\s*(?:[3-9]\d|\d{3,})/, `${chart} must set terminationGracePeriodSeconds >= 30`);
  }

  for (const chart of ['api', 'web']) {
    const pdb = readChartFile(chart, 'templates/poddisruptionbudget.yaml');
    const deploy = readChartFile(chart, 'templates/deployment.yaml');
    assert.match(pdb, /kind:\s*PodDisruptionBudget/, `${chart} must define a PDB`);
    assert.match(pdb, /minAvailable:\s*1/, `${chart} PDB must preserve minAvailable: 1`);
    assert.match(deploy, /podAntiAffinity:/, `${chart} should spread replicas with podAntiAffinity`);
  }

  const ingestDeploy = readChartFile('ingest', 'templates/deployment.yaml');
  assert.match(ingestDeploy, /maxSurge:\s*1/);
  assert.match(ingestDeploy, /maxUnavailable:\s*0/);
  assert.equal(existsSync(resolve(chartsDir, 'ingest/templates/poddisruptionbudget.yaml')), true);
});

test('canary charts keep safe SLO/autoscaling defaults, deny-all network policies, and zero private endpoints', () => {
  for (const chart of ['api', 'web']) {
    const values = readChartFile(chart, 'values.yaml');
    assert.match(values, /targetCPUUtilizationPercentage:\s*\d+/, `${chart} must define autoscaling CPU target input`);
  }

  for (const chart of ['api', 'web', 'worker', 'egress-gateway', 'agent-runner']) {
    const values = readChartFile(chart, 'values.yaml');
    const np = readChartFile(chart, 'templates/networkpolicy.yaml');
    assert.match(values, /networkPolicy:\s*\n\s*enabled:\s*true/, `${chart} must enable NetworkPolicy by default`);
    assert.match(np, /kind:\s*NetworkPolicy/, `${chart} must define NetworkPolicy template`);

    const combined = `${values}\n${np}\n${readChartFile(chart, 'templates/deployment.yaml')}`;
    assert.doesNotMatch(combined, /0\.0\.0\.0\/0/, `${chart} must not default to 0.0.0.0/0`);
    assert.doesNotMatch(
      combined,
      /gcr\.io|ghcr\.io|docker\.io|pkg\.dev|amazonaws\.com|headways\.ai|run\.app/i,
      `${chart} must not hardcode private/cloud registries or prod hosts`,
    );
  }
});
