// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { parse } = require('yaml');

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const chartsRoot = resolve(repoRoot, 'deploy/helm/headways/charts');

const CHARTS = [
  {
    name: 'worker',
    expectedFiles: [
      'Chart.yaml',
      'templates/_helpers.tpl',
      'templates/deployment.yaml',
      'templates/networkpolicy.yaml',
      'templates/serviceaccount.yaml',
      'values.yaml',
    ],
    hasService: false,
  },
  {
    name: 'egress-gateway',
    expectedFiles: [
      'Chart.yaml',
      'templates/_helpers.tpl',
      'templates/deployment.yaml',
      'templates/networkpolicy.yaml',
      'templates/service.yaml',
      'templates/serviceaccount.yaml',
      'values.yaml',
    ],
    hasService: true,
  },
  {
    name: 'agent-runner',
    expectedFiles: [
      'Chart.yaml',
      'templates/_helpers.tpl',
      'templates/deployment.yaml',
      'templates/networkpolicy.yaml',
      'templates/serviceaccount.yaml',
      'values.yaml',
    ],
    hasService: false,
  },
];

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full);
    return entry.isFile() ? [full] : [];
  });
}

for (const spec of CHARTS) {
  const chartDir = join(chartsRoot, spec.name);

  test(`${spec.name}: exact portable chart file layout`, () => {
    assert.equal(existsSync(chartDir), true, `missing chart directory: ${chartDir}`);
    const actual = listFiles(chartDir)
      .map((path) => relative(chartDir, path))
      .sort();
    assert.deepEqual(actual, spec.expectedFiles);
  });

  test(`${spec.name}: Chart.yaml declares valid v2 application metadata with Apache-2.0`, () => {
    const raw = readFileSync(join(chartDir, 'Chart.yaml'), 'utf8');
    const chart = parse(raw);
    assert.equal(chart.apiVersion, 'v2');
    assert.equal(chart.name, spec.name);
    assert.equal(chart.type, 'application');
    assert.equal(typeof chart.version, 'string');
    assert.equal(typeof chart.appVersion, 'string');
    assert.equal(chart.annotations?.license, 'Apache-2.0');
  });

  test(`${spec.name}: values.yaml is disabled by default with hardened non-root security and no secrets`, () => {
    const raw = readFileSync(join(chartDir, 'values.yaml'), 'utf8');
    const values = parse(raw);

    assert.equal(values.enabled, false);
    assert.equal(values.replicaCount, 0);
    assert.equal(values.partOf, 'core');

    assert.equal(values.image?.repository, '');
    assert.equal(values.image?.digest, '');
    assert.equal(values.image?.pullPolicy, 'IfNotPresent');

    assert.equal(values.serviceAccount?.create, true);
    assert.equal(values.serviceAccount?.name, '');
    assert.equal(values.serviceAccount?.automountServiceAccountToken, false);

    assert.equal(values.podSecurityContext?.runAsNonRoot, true);
    assert.equal(values.podSecurityContext?.seccompProfile?.type, 'RuntimeDefault');

    assert.equal(values.securityContext?.allowPrivilegeEscalation, false);
    assert.equal(values.securityContext?.readOnlyRootFilesystem, true);
    assert.deepEqual(values.securityContext?.capabilities?.drop, ['ALL']);

    assert.equal(values.existingSecretName, '');
    assert.deepEqual(values.config?.env, {});

    assert.equal(values.networkPolicy?.enabled, true);
    assert.deepEqual(values.networkPolicy?.ingressPeers, []);
    assert.deepEqual(values.networkPolicy?.egressPeers, []);

    if (spec.hasService) {
      assert.equal(values.service?.type, 'ClusterIP');
      assert.equal(values.service?.port, 8080);
      assert.equal(values.service?.targetPort, 8080);
    } else {
      assert.equal(values.service, undefined);
    }
  });

  test(`${spec.name}: _helpers.tpl enforces required immutable sha256 digest and explicit serviceAccount`, () => {
    const helpers = readFileSync(join(chartDir, 'templates/_helpers.tpl'), 'utf8');
    assert.match(helpers, new RegExp(`define "${spec.name}\\.image"`));
    assert.match(helpers, /required\s+"image\.repository is required"/);
    assert.match(helpers, /required\s+"image\.digest is required"/);
    assert.match(helpers, /\^sha256:\[0-9a-f\]\{64\}\$/);
    assert.match(helpers, /contains "@" \$repo/);
    assert.match(helpers, /serviceAccount\.name is required when serviceAccount\.create is false/);
    assert.match(helpers, new RegExp(`define "${spec.name}\\.validateNetworkPolicyPeers"`));
  });

  test(`${spec.name}: serviceaccount.yaml satisfies boundary allowlist and disables token automount`, () => {
    const sa = readFileSync(join(chartDir, 'templates/serviceaccount.yaml'), 'utf8');
    assert.equal(sa.includes('{{'), true);
    assert.match(sa, /^kind:\s*ServiceAccount\s*$/m);
    assert.match(sa, /\.Values\.enabled/);
    assert.match(sa, /automountServiceAccountToken:/);
  });

  test(`${spec.name}: deployment.yaml enforces enabled guard, securityContext, and Secret-only ref`, () => {
    const deploy = readFileSync(join(chartDir, 'templates/deployment.yaml'), 'utf8');
    assert.match(deploy, /\{\{- if \.Values\.enabled \}\}/);
    assert.match(deploy, /^kind:\s*Deployment\s*$/m);
    assert.match(deploy, new RegExp(`include "${spec.name}\\.image"`));
    assert.match(deploy, /podSecurityContext/);
    assert.match(deploy, /toYaml \.Values\.securityContext/);
    assert.match(deploy, /automountServiceAccountToken:/);
    assert.match(deploy, /secretRef:/);
    assert.match(deploy, /\.Values\.existingSecretName/);
    if (spec.hasService) {
      assert.match(deploy, /path:\s*\/readyz/);
      assert.match(deploy, /path:\s*\/health/);
      assert.match(deploy, /containerPort:\s*\{\{\s*\.Values\.service\.targetPort\s*\}\}/);
    }
  });

  test(`${spec.name}: networkpolicy.yaml defaults to deny-all ingress and egress`, () => {
    const np = readFileSync(join(chartDir, 'templates/networkpolicy.yaml'), 'utf8');
    assert.match(np, /\{\{- if and \.Values\.enabled \.Values\.networkPolicy\.enabled \}\}/);
    assert.match(np, /^kind:\s*NetworkPolicy\s*$/m);
    assert.match(np, /-\s*Ingress/);
    assert.match(np, /-\s*Egress/);
    assert.match(np, /ingress:\s*\[\]/);
    assert.match(np, /egress:\s*\[\]/);
  });

  if (spec.hasService) {
    test(`${spec.name}: service.yaml exposes configured HTTP/CONNECT port when enabled`, () => {
      const svc = readFileSync(join(chartDir, 'templates/service.yaml'), 'utf8');
      assert.match(svc, /\{\{- if \.Values\.enabled \}\}/);
      assert.match(svc, /^kind:\s*Service\s*$/m);
      assert.match(svc, /port:\s*\{\{\s*\.Values\.service\.port\s*\}\}/);
      assert.match(svc, /targetPort:\s*\{\{\s*\.Values\.service\.targetPort\s*\}\}/);
    });
  }

  test(`${spec.name}: contains no inline secrets, private registries, prod hosts, or forbidden kinds`, () => {
    const combined = listFiles(chartDir)
      .filter((path) => /\.(ya?ml|tpl)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');

    assert.doesNotMatch(combined, /0\.0\.0\.0\/0/);
    assert.doesNotMatch(
      combined,
      /\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\/\d{1,2}\b/,
    );
    assert.doesNotMatch(
      combined,
      /gcr\.io|ghcr\.io|docker\.io|pkg\.dev|amazonaws\.com|headways\.ai|run\.app/i,
    );
    assert.doesNotMatch(
      combined,
      /kind:\s*(?:Ingress|Job|Secret|ExternalSecret|Role|ClusterRole|RoleBinding|ClusterRoleBinding|ManagedCertificate|BackendConfig|FrontendConfig)\b/,
    );
    assert.doesNotMatch(
      combined,
      /cloudSqlProxy|managedCertificate|managed-certificates|helm\.sh\/hook/,
    );
    assert.doesNotMatch(
      combined,
      /(?:API_KEY|SECRET_KEY|PASSWORD|PRIVATE_KEY|DATABASE_URL)\s*:\s*['"][^'"]+['"]/i,
    );
  });
}
