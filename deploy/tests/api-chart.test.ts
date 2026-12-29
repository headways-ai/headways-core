import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse, parseAllDocuments } from 'yaml';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const umbrella = resolve(repoRoot, 'deploy/helm/headways');
const chart = resolve(umbrella, 'charts/api');
const scratch = mkdtempSync(join(tmpdir(), 'm24-core-api-chart-'));
const syntheticValues = join(scratch, 'values.yaml');
const digest = `sha256:${'0123456789abcdef'.repeat(4)}`;
const imageArgs = [
  '--set',
  'image.repository=registry.example.test/core/api',
  '--set',
  `image.digest=${digest}`,
];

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
  image: { repository: 'registry.example.test/core/api', digest },
  serviceAccount: { annotations: { 'example.test/service-account': 'explicit' } },
  config: {
    env: {
      HEADWAYS_DEPLOYMENT_MODE: 'self_hosted',
      DATABASE_URL: 'postgresql://pooler.example.test:6432/core',
      DATABASE_DIRECT_URL: 'postgresql://127.0.0.1:5432/core',
      DBOS_DATABASE_URL: 'postgresql://127.0.0.1:5432/core_dbos',
    },
  },
  secrets: { existingSecret: 'operator-example-secret' },
  service: { annotations: { 'example.test/service': 'explicit' } },
  resources: {
    requests: { cpu: '250m', memory: '512Mi' },
    limits: { cpu: '1', memory: '1Gi' },
  },
  networkPolicy: {
    ingressPeers: [
      { ipBlock: { cidr: '203.0.113.0/24' } },
      {
        namespaceSelector: {
          matchLabels: { 'kubernetes.io/metadata.name': 'api-clients-example' },
        },
      },
    ],
  },
  autoscaling: {
    enabled: true,
    minReplicas: 2,
    maxReplicas: 4,
    targetCPUUtilizationPercentage: 75,
  },
};

writeFileSync(syntheticValues, JSON.stringify(synthetic), 'utf8');

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('sanitized public API chart', () => {
  it('renders with an explicit digest and safe defaults only', () => {
    for (const file of ['Chart.yaml', 'values.yaml', 'templates/deployment.yaml']) {
      expect(existsSync(join(chart, file)), file).toBe(true);
    }
    const docs = documents(helm(['template', 'api', chart, ...imageArgs]));
    expect(docs.map((doc) => doc.kind).sort()).toEqual([
      'ConfigMap',
      'Deployment',
      'NetworkPolicy',
      'PodDisruptionBudget',
      'Service',
      'ServiceAccount',
    ]);

    const deployment = byKind(docs, 'Deployment');
    const container = deployment.spec.template.spec.containers[0];
    expect(deployment.spec.replicas).toBe(2);
    expect(deployment.spec.strategy).toEqual({
      type: 'RollingUpdate',
      rollingUpdate: { maxSurge: 1, maxUnavailable: 0 },
    });
    expect(container.image).toBe(`registry.example.test/core/api@${digest}`);
    expect(container.ports).toEqual([{ containerPort: 8080 }]);
    expect(container.readinessProbe.httpGet).toEqual({ path: '/health/ready', port: 8080 });
    expect(container.livenessProbe.httpGet).toEqual({ path: '/health', port: 8080 });
    expect(container.envFrom).toEqual([
      { configMapRef: { name: byKind(docs, 'ConfigMap').metadata.name } },
    ]);
    expect(container.resources).toBeUndefined();
    const podSpec = deployment.spec.template.spec;
    expect(podSpec.serviceAccountName).toBe(byKind(docs, 'ServiceAccount').metadata.name);
    expect(podSpec.terminationGracePeriodSeconds).toBe(30);
    expect(
      podSpec.affinity.podAntiAffinity.preferredDuringSchedulingIgnoredDuringExecution[0]
        .podAffinityTerm.topologyKey,
    ).toBe('kubernetes.io/hostname');

    const service = byKind(docs, 'Service');
    expect(service.spec.type).toBe('ClusterIP');
    expect(service.spec.ports).toEqual([{ name: 'http', port: 80, targetPort: 8080 }]);
    expect(service.metadata.annotations).toBeUndefined();
    expect(byKind(docs, 'PodDisruptionBudget').spec.minAvailable).toBe(1);
    expect(byKind(docs, 'HorizontalPodAutoscaler')).toBeUndefined();
    expect(byKind(docs, 'NetworkPolicy').spec.policyTypes).toEqual(['Ingress']);
    expect(byKind(docs, 'NetworkPolicy').spec.ingress).toEqual([]);

    for (const kind of [
      'Ingress',
      'ExternalSecret',
      'Secret',
      'Job',
      'BackendConfig',
      'FrontendConfig',
      'ManagedCertificate',
    ]) {
      expect(byKind(docs, kind)).toBeUndefined();
    }
  });

  it('stays disabled in the umbrella once the lead registers the dependency', () => {
    const umbrellaChart = parse(readFileSync(join(umbrella, 'Chart.yaml'), 'utf8')) as any;
    const registered = umbrellaChart.dependencies?.some(
      (dependency: any) => dependency.name === 'api' && dependency.condition === 'api.enabled',
    );
    if (!registered) {
      const result = helmRaw(['template', 'headways', umbrella]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('image.repository is required');
      return;
    }

    const umbrellaValues = parse(readFileSync(join(umbrella, 'values.yaml'), 'utf8')) as any;
    expect(umbrellaValues.api.enabled).toBe(false);
    const output = helm(['template', 'headways', umbrella]);
    expect(createHash('sha256').update(output).digest('hex')).toBe(
      '868a80e996f06fc92a3b4250f7185b369bef693064bd2a0141ddc4cba54f3712',
    );
    const docs = documents(output);
    expect(docs).toHaveLength(1);
    expect(docs[0].kind).toBe('ConfigMap');
    expect(docs[0].metadata.name).toBe('headways-deployment-mode');

    const enabled = documents(
      helm([
        'template',
        'headways',
        umbrella,
        '--set',
        'api.enabled=true',
        '--set',
        'api.image.repository=registry.example.test/core/api',
        '--set',
        `api.image.digest=${digest}`,
      ]),
    );
    expect(
      enabled.some((doc) => doc.kind === 'Deployment' && doc.metadata.name === 'headways-api'),
    ).toBe(true);
  });

  it('fails closed without a repository and immutable digest, with no tag fallback', () => {
    const missingRepo = helmRaw(['template', 'api', chart]);
    expect(missingRepo.status).not.toBe(0);
    expect(missingRepo.stderr).toContain('image.repository is required');

    const missingDigest = helmRaw([
      'template',
      'api',
      chart,
      '--set',
      'image.repository=registry.example.test/core/api',
    ]);
    expect(missingDigest.status).not.toBe(0);
    expect(missingDigest.stderr).toContain('image.digest is required');

    const tagOnly = helmRaw([
      'template',
      'api',
      chart,
      '--set',
      'image.repository=registry.example.test/core/api',
      '--set',
      'image.tag=latest',
    ]);
    expect(tagOnly.status).not.toBe(0);
    expect(tagOnly.stderr).toContain('image.digest is required');

    for (const malformed of ['latest', 'sha256:abc', `sha256:${'A'.repeat(64)}`]) {
      const result = helmRaw([
        'template',
        'api',
        chart,
        '--set',
        'image.repository=registry.example.test/core/api',
        '--set',
        `image.digest=${malformed}`,
      ]);
      expect(result.status, malformed).not.toBe(0);
      expect(result.stderr, malformed).toContain('image.digest must be an immutable sha256');
    }
  });

  it('references only an operator-managed Secret and explicit configuration', () => {
    const docs = documents(helm(['template', 'api', chart, '-f', syntheticValues]));
    const configMap = byKind(docs, 'ConfigMap');
    expect(configMap.data).toEqual(synthetic.config.env);
    expect(byKind(docs, 'Deployment').spec.template.spec.containers[0].envFrom).toEqual([
      { configMapRef: { name: configMap.metadata.name } },
      { secretRef: { name: 'operator-example-secret' } },
    ]);
    expect(byKind(docs, 'ExternalSecret')).toBeUndefined();
    expect(byKind(docs, 'Secret')).toBeUndefined();

    const values = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(values.secrets.existingSecret).toBe('');
    expect(values.config.env).toEqual({});
    expect(values).not.toHaveProperty('externalSecrets');
    expect(values).not.toHaveProperty('image.tag');

    const source = chartSourceFiles(chart)
      .filter((path) => /\.(ya?ml|tpl)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(source).not.toMatch(/ExternalSecret|remoteRef|secretStoreRef|kind:\s*Secret\b/);
  });

  it('renders operator resources, service annotations, and autoscaling only when enabled', () => {
    const docs = documents(helm(['template', 'api', chart, '-f', syntheticValues]));
    const container = byKind(docs, 'Deployment').spec.template.spec.containers[0];
    expect(container.resources).toEqual(synthetic.resources);
    expect(byKind(docs, 'Service').metadata.annotations).toEqual(synthetic.service.annotations);
    expect(byKind(docs, 'ServiceAccount').metadata.annotations).toEqual(
      synthetic.serviceAccount.annotations,
    );
    expect(byKind(docs, 'Deployment').spec.replicas).toBeUndefined();
    const hpa = byKind(docs, 'HorizontalPodAutoscaler');
    expect(hpa.spec.minReplicas).toBe(2);
    expect(hpa.spec.maxReplicas).toBe(4);
    expect(hpa.spec.metrics).toEqual([
      {
        type: 'Resource',
        resource: {
          name: 'cpu',
          target: { type: 'Utilization', averageUtilization: 75 },
        },
      },
    ]);

    const defaults = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(defaults.autoscaling.enabled).toBe(false);
    expect(defaults.resources).toEqual({});
    expect(defaults.service.type).toBe('ClusterIP');
    expect(defaults.service.annotations).toEqual({});
    expect(defaults.serviceAccount.annotations).toEqual({});
  });

  it('denies all ingress by default and accepts only validated operator peers', () => {
    const defaults = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(defaults.networkPolicy.enabled).toBe(true);
    expect(defaults.networkPolicy.ingressPeers).toEqual([]);

    const docs = documents(helm(['template', 'api', chart, '-f', syntheticValues]));
    expect(byKind(docs, 'NetworkPolicy').spec).toEqual({
      podSelector: {
        matchLabels: {
          'app.kubernetes.io/name': 'api',
          'app.kubernetes.io/instance': 'api',
        },
      },
      policyTypes: ['Ingress'],
      ingress: [
        {
          from: synthetic.networkPolicy.ingressPeers,
          ports: [{ protocol: 'TCP', port: 8080 }],
        },
      ],
    });

    const emptyPeer = join(scratch, 'empty-peer.yaml');
    writeFileSync(
      emptyPeer,
      JSON.stringify({
        image: synthetic.image,
        networkPolicy: { ingressPeers: [{}] },
      }),
      'utf8',
    );
    const emptyPeerResult = helmRaw(['template', 'api', chart, '-f', emptyPeer]);
    expect(emptyPeerResult.status).not.toBe(0);
    expect(emptyPeerResult.stderr).toContain('networkPolicy ingressPeers must specify');

    const missingCidr = join(scratch, 'missing-cidr.yaml');
    writeFileSync(
      missingCidr,
      JSON.stringify({
        image: synthetic.image,
        networkPolicy: { ingressPeers: [{ ipBlock: {} }] },
      }),
      'utf8',
    );
    const missingCidrResult = helmRaw(['template', 'api', chart, '-f', missingCidr]);
    expect(missingCidrResult.status).not.toBe(0);
    expect(missingCidrResult.stderr).toContain('networkPolicy ipBlock peers require ipBlock.cidr');

    const disabled = documents(
      helm(['template', 'api', chart, ...imageArgs, '--set', 'networkPolicy.enabled=false']),
    );
    expect(byKind(disabled, 'NetworkPolicy')).toBeUndefined();
  });

  it('keeps the direct-connection loopback guard and leaves transaction pooling alone', () => {
    const nonLoopback = join(scratch, 'non-loopback.yaml');
    writeFileSync(
      nonLoopback,
      JSON.stringify({
        image: synthetic.image,
        config: {
          env: { DATABASE_DIRECT_URL: 'postgresql://db.example.test:5432/core' },
        },
      }),
      'utf8',
    );
    const result = helmRaw(['template', 'api', chart, '-f', nonLoopback]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('DATABASE_DIRECT_URL must use a loopback host');

    const transactionOnly = join(scratch, 'transaction-only.yaml');
    writeFileSync(
      transactionOnly,
      JSON.stringify({
        image: synthetic.image,
        config: { env: { DATABASE_URL: 'postgresql://pooler.example.test:6432/core' } },
      }),
      'utf8',
    );
    const rendered = documents(helm(['template', 'api', chart, '-f', transactionOnly]));
    expect(byKind(rendered, 'ConfigMap').data.DATABASE_URL).toBe(
      'postgresql://pooler.example.test:6432/core',
    );
  });

  it('keeps the service account explicit and creates no identity or RBAC resources', () => {
    const docs = documents(helm(['template', 'api', chart, ...imageArgs]));
    const serviceAccount = byKind(docs, 'ServiceAccount');
    expect(serviceAccount.metadata.name).toBe('api');
    expect(serviceAccount.metadata.annotations).toBeUndefined();
    expect(byKind(docs, 'Deployment').spec.template.spec.serviceAccountName).toBe('api');
    for (const kind of ['Role', 'RoleBinding', 'ClusterRole', 'ClusterRoleBinding']) {
      expect(byKind(docs, kind)).toBeUndefined();
    }

    const external = documents(
      helm([
        'template',
        'api',
        chart,
        ...imageArgs,
        '--set',
        'serviceAccount.create=false',
        '--set',
        'serviceAccount.name=operator-example-service-account',
      ]),
    );
    expect(byKind(external, 'ServiceAccount')).toBeUndefined();
    expect(byKind(external, 'Deployment').spec.template.spec.serviceAccountName).toBe(
      'operator-example-service-account',
    );

    const missing = helmRaw([
      'template',
      'api',
      chart,
      ...imageArgs,
      '--set',
      'serviceAccount.create=false',
    ]);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('serviceAccount.name is required');
  });

  it('contains only the reviewed chart files and no private or provider defaults', () => {
    expect(
      chartSourceFiles(chart)
        .map((path) => relative(chart, path))
        .sort(),
    ).toEqual([
      'Chart.yaml',
      'templates/_helpers.tpl',
      'templates/configmap.yaml',
      'templates/deployment.yaml',
      'templates/hpa.yaml',
      'templates/networkpolicy.yaml',
      'templates/poddisruptionbudget.yaml',
      'templates/service.yaml',
      'templates/serviceaccount.yaml',
      'values.yaml',
    ]);

    const values = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(values.partOf).toBe('core');
    expect(values.image.repository).toBe('');
    expect(values.image.digest).toBe('');
    expect(values.secrets.existingSecret).toBe('');
    expect(values.config.env).toEqual({});
    expect(values.networkPolicy.enabled).toBe(true);
    expect(values.networkPolicy.ingressPeers).toEqual([]);
    expect(values.ingress).toBeUndefined();
    expect(values.migrations).toBeUndefined();
    expect(values.cloudSqlProxy).toBeUndefined();

    const source = chartSourceFiles(chart)
      .filter((path) => /\.(ya?ml|tpl)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(source).not.toMatch(/0\.0\.0\.0\/0/);
    expect(source).not.toMatch(
      /\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\/\d{1,2}\b/,
    );
    expect(source).not.toMatch(/gcr\.io|ghcr\.io|docker\.io/);
    expect(source).not.toMatch(
      /kind:\s*(?:Ingress|Job|Secret|ExternalSecret|ManagedCertificate|BackendConfig|FrontendConfig)\b/,
    );
    expect(source).not.toMatch(
      /cloudSqlProxy|managedCertificate|managed-certificates|helm\.sh\/hook/,
    );
  });
});
