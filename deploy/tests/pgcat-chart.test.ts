import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parseAllDocuments, parse } from 'yaml';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const umbrella = resolve(repoRoot, 'deploy/helm/headways');
const chart = resolve(umbrella, 'charts/pgcat');
const scratch = mkdtempSync(join(tmpdir(), 'm24-core-pgcat-'));
const syntheticValues = join(scratch, 'values.yaml');

function helm(args: string[]): string {
  return execFileSync('helm', args, { cwd: repoRoot, encoding: 'utf8' });
}

function helmRaw(args: string[]) {
  return spawnSync('helm', args, { cwd: repoRoot, encoding: 'utf8' });
}

function documents(output: string): any[] {
  return parseAllDocuments(output)
    .map((document) => document.toJS())
    .filter(Boolean);
}

function byKind(docs: any[], kind: string): any {
  return docs.find((doc) => doc.kind === kind);
}

function chartSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return chartSourceFiles(path);
    return entry.isFile() ? [path] : [];
  });
}

const synthetic = {
  networkPolicy: {
    ingressPeers: [
      { ipBlock: { cidr: '203.0.113.0/24' } },
      { namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'app-example' } } },
    ],
    metricsIngressPeers: [
      {
        namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'monitoring-example' } },
      },
    ],
  },
  pgcat: {
    enablePrometheusExporter: true,
    pool: {
      users: [
        {
          username: 'app_user',
          passwordEnvVar: 'PGCAT_APP_PASSWORD',
          passwordSecretKey: 'app-password-key',
          poolSize: 8,
          minPoolSize: 2,
        },
      ],
    },
  },
  externalSecrets: {
    enabled: true,
    storeRef: { name: 'operator-example-store' },
    adminPasswordKey: 'pgcat-admin-password-key',
  },
  cloudSqlProxy: {
    enabled: true,
    instanceConnectionName: 'example:example-region:example-instance',
  },
  service: {
    type: 'LoadBalancer',
    annotations: { 'example.test/load-balancer': 'internal' },
    loadBalancerSourceRanges: ['192.0.2.0/24'],
  },
};

writeFileSync(syntheticValues, JSON.stringify(synthetic), 'utf8');

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('sanitized public PgCat chart', () => {
  it('lives under the umbrella charts convention and keeps the default umbrella render unchanged', () => {
    for (const file of [
      'Chart.yaml',
      'values.yaml',
      'templates/deployment.yaml',
      'templates/networkpolicy.yaml',
    ]) {
      expect(existsSync(join(chart, file)), file).toBe(true);
    }
    const umbrellaChart = parse(readFileSync(join(umbrella, 'Chart.yaml'), 'utf8')) as any;
    const umbrellaValues = parse(readFileSync(join(umbrella, 'values.yaml'), 'utf8')) as any;
    expect(umbrellaChart.dependencies).toContainEqual(
      expect.objectContaining({ name: 'pgcat', condition: 'pgcat.enabled' }),
    );
    expect(umbrellaValues.pgcat.enabled).toBe(false);

    const defaultDocs = documents(helm(['template', 'headways', umbrella]));
    expect(defaultDocs).toHaveLength(1);
    expect(defaultDocs[0].kind).toBe('ConfigMap');
    expect(defaultDocs[0].metadata.name).toBe('headways-deployment-mode');

    const enabledDocs = documents(
      helm(['template', 'headways', umbrella, '--set', 'pgcat.enabled=true']),
    );
    expect(enabledDocs.some((doc) => doc.kind === 'Deployment')).toBe(true);
    expect(enabledDocs.some((doc) => doc.kind === 'ConfigMap')).toBe(true);
  });

  it('renders by default with deny-all ingress and no widened service exposure', () => {
    const docs = documents(helm(['template', 'pgcat', chart]));
    const kinds = docs.map((doc) => doc.kind).sort();
    expect(kinds).toEqual([
      'Deployment',
      'NetworkPolicy',
      'PodDisruptionBudget',
      'Secret',
      'Service',
      'ServiceAccount',
    ]);
    const policy = byKind(docs, 'NetworkPolicy');
    expect(policy.spec.ingress).toEqual([]);
    const service = byKind(docs, 'Service');
    expect(service.spec.type).toBe('ClusterIP');
    expect(service.metadata.annotations).toBeUndefined();
    expect(service.spec.loadBalancerSourceRanges).toBeUndefined();
  });

  it('keeps transaction pooling and prepared_statements=false in the default rendered config', () => {
    const docs = documents(helm(['template', 'pgcat', chart]));
    const secret = byKind(docs, 'Secret');
    const toml = secret.stringData['pgcat.toml'] as string;
    expect(toml).toMatch(/^pool_mode = "transaction"$/m);
    expect(toml).toMatch(/^prepared_statements = false$/m);
    expect(toml).toMatch(/^prepared_statements_cache_size = 0$/m);
    expect(toml).not.toMatch(/^prepared_statements = true$/m);
  });

  it('rejects contradictory pooling overrides instead of enabling prepared statements or another pool mode', () => {
    for (const [name, pool, message] of [
      ['prepared-true', { preparedStatements: true }, 'preparedStatements must remain false'],
      [
        'cache-nonzero',
        { preparedStatementsCacheSize: 500 },
        'preparedStatementsCacheSize must remain 0',
      ],
      ['mode-session', { mode: 'session' }, 'pool.mode must remain transaction'],
    ] as const) {
      const file = join(scratch, `${name}.yaml`);
      writeFileSync(file, JSON.stringify({ pgcat: { pool } }), 'utf8');
      const result = helmRaw(['template', 'pgcat', chart, '-f', file]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
    }
  });

  it('rejects empty or unrecognized NetworkPolicy peers at render time', () => {
    for (const [name, peers, message] of [
      ['empty-peer', [{}], 'peer must specify ipBlock, namespaceSelector, or podSelector'],
      ['empty-ipblock', [{ ipBlock: {} }], 'ipBlock peers require ipBlock.cidr'],
      [
        'unknown-peer',
        [{ foo: 'bar' }],
        'peer must specify ipBlock, namespaceSelector, or podSelector',
      ],
    ] as const) {
      const file = join(scratch, `${name}.yaml`);
      writeFileSync(file, JSON.stringify({ networkPolicy: { ingressPeers: peers } }), 'utf8');
      const result = helmRaw(['template', 'pgcat', chart, '-f', file]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
    }
  });

  it('uses only explicit operator-supplied network peers and keeps the default fail-closed', () => {
    const docs = documents(helm(['template', 'pgcat', chart, '-f', syntheticValues]));
    const policy = byKind(docs, 'NetworkPolicy');
    expect(policy.spec.ingress).toHaveLength(2);
    expect(policy.spec.ingress[0].from).toEqual(synthetic.networkPolicy.ingressPeers);
    expect(policy.spec.ingress[0].ports).toEqual([{ protocol: 'TCP', port: 6432 }]);
    expect(policy.spec.ingress[1].from).toEqual(synthetic.networkPolicy.metricsIngressPeers);
    expect(policy.spec.ingress[1].ports).toEqual([{ protocol: 'TCP', port: 9930 }]);

    const noPolicy = documents(
      helm(['template', 'pgcat', chart, '--set', 'networkPolicy.enabled=false']),
    );
    expect(byKind(noPolicy, 'NetworkPolicy')).toBeUndefined();

    const noMetrics = documents(
      helm([
        'template',
        'pgcat',
        chart,
        '-f',
        syntheticValues,
        '--set',
        'pgcat.enablePrometheusExporter=false',
      ]),
    );
    expect(byKind(noMetrics, 'NetworkPolicy').spec.ingress).toEqual([
      expect.objectContaining({ ports: [{ protocol: 'TCP', port: 6432 }] }),
    ]);
  });

  it('renders synthetic external-secret, Cloud SQL, HPA, metrics, and LoadBalancer inputs only when supplied', () => {
    const docs = documents(
      helm([
        'template',
        'pgcat',
        chart,
        '-f',
        syntheticValues,
        '--set',
        'autoscaling.enabled=true',
      ]),
    );
    const externalSecret = byKind(docs, 'ExternalSecret');
    expect(externalSecret.spec.secretStoreRef).toEqual({
      name: 'operator-example-store',
      kind: 'ClusterSecretStore',
    });
    expect(externalSecret.spec.data).toHaveLength(2);
    expect(externalSecret.spec.data[0]).toEqual({
      secretKey: 'PGCAT_APP_PASSWORD',
      remoteRef: { key: 'app-password-key' },
    });
    expect(externalSecret.spec.data[1]).toEqual({
      secretKey: 'PGCAT_ADMIN_PASSWORD',
      remoteRef: { key: 'pgcat-admin-password-key' },
    });

    const deployment = byKind(docs, 'Deployment');
    expect(deployment.spec.template.spec.containers.map((c: any) => c.name)).toContain(
      'cloud-sql-proxy',
    );
    expect(deployment.spec.template.spec.containers[1].args).toContain(
      'example:example-region:example-instance',
    );
    expect(byKind(docs, 'HorizontalPodAutoscaler')).toBeDefined();
    expect(byKind(docs, 'PodMonitoring')).toBeDefined();
    expect(byKind(docs, 'Service').spec.type).toBe('LoadBalancer');
    expect(byKind(docs, 'Service').spec.loadBalancerSourceRanges).toEqual(['192.0.2.0/24']);
    expect(byKind(docs, 'Service').metadata.annotations).toEqual({
      'example.test/load-balancer': 'internal',
    });
  });

  it('fails closed when optional inputs are enabled without their required values', () => {
    const secret = helmRaw(['template', 'pgcat', chart, '--set', 'externalSecrets.enabled=true']);
    expect(secret.status).not.toBe(0);
    expect(secret.stderr).toContain('externalSecrets.storeRef.name is required');

    const cloudSql = helmRaw(['template', 'pgcat', chart, '--set', 'cloudSqlProxy.enabled=true']);
    expect(cloudSql.status).not.toBe(0);
    expect(cloudSql.stderr).toContain('cloudSqlProxy.instanceConnectionName is required');
  });

  it('does not hardcode private network literals or production defaults in chart sources', () => {
    const files = chartSourceFiles(chart);
    const source = files
      .filter((path) => /\.(ya?ml|tpl)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(source).not.toMatch(
      /\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\/\d{1,2}\b/,
    );
    const valuesSource = readFileSync(join(chart, 'values.yaml'), 'utf8');
    expect(valuesSource).not.toMatch(/\bnamespaceSelector\b|\bipBlock\b/);

    const values = parse(valuesSource) as any;
    expect(values.externalSecrets.enabled).toBe(false);
    expect(values.externalSecrets.storeRef.name).toBe('');
    expect(values.externalSecrets.adminPasswordKey).toBe('');
    expect(values.externalSecrets.secretName).toBe('');
    expect(values.secrets.existingSecret).toBe('');
    expect(values.pgcat.pool.users).toEqual([]);
    expect(values.cloudSqlProxy.enabled).toBe(false);
    expect(values.cloudSqlProxy.instanceConnectionName).toBe('');
    expect(values.networkPolicy.ingressPeers).toEqual([]);
    expect(values.networkPolicy.metricsIngressPeers).toEqual([]);
    expect(values.service.type).toBe('ClusterIP');
    expect(values.service.annotations).toEqual({});
    expect(values.service.loadBalancerSourceRanges).toEqual([]);
    expect(values.pgcat.pool.preparedStatements).toBe(false);
    expect(values.pgcat.pool.preparedStatementsCacheSize).toBe(0);
    expect(values.pgcat.pool.mode).toBe('transaction');
  });
});
