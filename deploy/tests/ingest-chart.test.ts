import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse, parseAllDocuments } from 'yaml';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const umbrella = resolve(repoRoot, 'deploy/helm/headways');
const chart = resolve(umbrella, 'charts/ingest');
const scratch = mkdtempSync(join(tmpdir(), 'm24-core-ingest-chart-'));
const syntheticValues = join(scratch, 'values.yaml');
const imageArgs = [
  '--set',
  'image.repository=registry.example.test/core/ingest',
  '--set',
  'image.tag=0.1.0-example',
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
  image: { repository: 'registry.example.test/core/ingest', tag: '0.1.0-example' },
  externalSecrets: {
    enabled: true,
    storeRef: { name: 'operator-example-store' },
    data: [{ secretKey: 'DATABASE_URL', remoteKey: 'ingest-database-url-example' }],
  },
  ingress: {
    enabled: true,
    className: 'nginx-example',
    annotations: { 'example.test/tls': 'externally-managed' },
    hosts: [{ host: 'ingest.example.test', path: '/ingest' }],
  },
  backendConfig: { enabled: true, name: 'example-backendconfig' },
  service: { annotations: { 'example.test/service': 'explicit' } },
  autoscaling: { enabled: false },
  config: { env: { DATABASE_URL: 'postgres://example.test/ingest' } },
  secrets: { existingSecret: 'operator-example-secret' },
};

writeFileSync(syntheticValues, JSON.stringify(synthetic), 'utf8');

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('sanitized public ingest chart', () => {
  it('is opt-in and keeps the default umbrella render byte-for-byte', () => {
    for (const file of ['Chart.yaml', 'values.yaml', 'templates/deployment.yaml']) {
      expect(existsSync(join(chart, file)), file).toBe(true);
    }
    const umbrellaChart = parse(readFileSync(join(umbrella, 'Chart.yaml'), 'utf8')) as any;
    const umbrellaValues = parse(readFileSync(join(umbrella, 'values.yaml'), 'utf8')) as any;
    expect(umbrellaChart.dependencies).toContainEqual(
      expect.objectContaining({ name: 'ingest', condition: 'ingest.enabled' }),
    );
    expect(umbrellaValues.ingest.enabled).toBe(false);

    const defaultOutput = helm(['template', 'headways', umbrella]);
    expect(createHash('sha256').update(defaultOutput).digest('hex')).toBe(
      '868a80e996f06fc92a3b4250f7185b369bef693064bd2a0141ddc4cba54f3712',
    );
    const defaultDocs = documents(defaultOutput);
    expect(defaultDocs).toHaveLength(1);
    expect(defaultDocs[0].kind).toBe('ConfigMap');
    expect(defaultDocs[0].metadata.name).toBe('headways-deployment-mode');

    const enabledDocs = documents(
      helm([
        'template',
        'headways',
        umbrella,
        '--set',
        'ingest.enabled=true',
        '--set',
        'ingest.image.repository=registry.example.test/core/ingest',
        '--set',
        'ingest.image.tag=0.1.0-example',
      ]),
    );
    expect(enabledDocs.some((doc) => doc.kind === 'Deployment')).toBe(true);
    expect(enabledDocs.some((doc) => doc.kind === 'ConfigMap')).toBe(true);
  });

  it('renders with an explicit image and no optional provider resources by default', () => {
    const docs = documents(helm(['template', 'ingest', chart, ...imageArgs]));
    expect(docs.map((doc) => doc.kind).sort()).toEqual([
      'ConfigMap',
      'Deployment',
      'HorizontalPodAutoscaler',
      'PodDisruptionBudget',
      'Service',
      'ServiceAccount',
    ]);

    const deployment = byKind(docs, 'Deployment');
    const container = deployment.spec.template.spec.containers[0];
    expect(container.image).toBe('registry.example.test/core/ingest:0.1.0-example');
    expect(container.readinessProbe.httpGet).toEqual({ path: '/health', port: 3005 });
    expect(container.livenessProbe.httpGet).toEqual({ path: '/health', port: 3005 });
    expect(container.envFrom).toEqual([
      { configMapRef: { name: byKind(docs, 'ConfigMap').metadata.name } },
    ]);
    expect(deployment.spec.replicas).toBeUndefined();

    const service = byKind(docs, 'Service');
    expect(service.spec.type).toBe('ClusterIP');
    expect(service.metadata.annotations).toBeUndefined();
    expect(byKind(docs, 'PodDisruptionBudget').spec.maxUnavailable).toBe(1);
    const hpa = byKind(docs, 'HorizontalPodAutoscaler');
    expect(hpa.spec.minReplicas).toBe(2);
    expect(hpa.spec.maxReplicas).toBe(20);
    expect(byKind(docs, 'Ingress')).toBeUndefined();
    expect(byKind(docs, 'ExternalSecret')).toBeUndefined();
    expect(byKind(docs, 'BackendConfig')).toBeUndefined();
  });

  it('fails closed when the explicit image repository or tag is missing', () => {
    const missingRepo = helmRaw(['template', 'ingest', chart]);
    expect(missingRepo.status).not.toBe(0);
    expect(missingRepo.stderr).toContain('image.repository is required');

    const missingTag = helmRaw([
      'template',
      'ingest',
      chart,
      '--set',
      'image.repository=registry.example.test/core/ingest',
    ]);
    expect(missingTag.status).not.toBe(0);
    expect(missingTag.stderr).toContain('image.tag is required');
  });

  it('keeps ingress opt-in, fails without hosts, and renders no managed-certificate annotation', () => {
    const defaults = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(defaults.ingress.enabled).toBe(false);
    expect(defaults.ingress.className).toBe('');
    expect(defaults.ingress).not.toHaveProperty('managedCertificate');
    const source = chartSourceFiles(chart)
      .filter((path) => /\.(ya?ml|tpl)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(source).not.toMatch(/managedCertificate|managed-certificates/);

    const docs = documents(helm(['template', 'ingest', chart, '-f', syntheticValues]));
    const ingress = byKind(docs, 'Ingress');
    expect(ingress.spec.rules[0].host).toBe('ingest.example.test');
    expect(ingress.spec.rules[0].http.paths[0].path).toBe('/ingest');
    expect(ingress.spec.rules[0].http.paths[0].backend.service.name).toBe(
      byKind(docs, 'Service').metadata.name,
    );
    expect(ingress.metadata.annotations['kubernetes.io/ingress.class']).toBe('nginx-example');
    expect(ingress.metadata.annotations['example.test/tls']).toBe('externally-managed');
    expect(ingress.metadata.annotations).not.toHaveProperty(
      'networking.gke.io/managed-certificates',
    );

    const missingHosts = helmRaw([
      'template',
      'ingest',
      chart,
      ...imageArgs,
      '--set',
      'ingress.enabled=true',
    ]);
    expect(missingHosts.status).not.toBe(0);
    expect(missingHosts.stderr).toContain('ingress.hosts must contain at least one host');

    const emptyHost = join(scratch, 'ingress-empty-host.yaml');
    writeFileSync(
      emptyHost,
      JSON.stringify({
        image: synthetic.image,
        ingress: { enabled: true, hosts: [{}] },
      }),
      'utf8',
    );
    const emptyHostResult = helmRaw(['template', 'ingest', chart, '-f', emptyHost]);
    expect(emptyHostResult.status).not.toBe(0);
    expect(emptyHostResult.stderr).toContain('ingress.hosts[].host is required');
  });

  it('requires explicit external-secret source and data, with no provider default', () => {
    const defaults = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(defaults.externalSecrets.enabled).toBe(false);
    expect(defaults.externalSecrets.storeRef.name).toBe('');
    expect(defaults.externalSecrets.data).toEqual([]);

    const noStore = helmRaw([
      'template',
      'ingest',
      chart,
      ...imageArgs,
      '--set',
      'externalSecrets.enabled=true',
    ]);
    expect(noStore.status).not.toBe(0);
    expect(noStore.stderr).toContain('externalSecrets.storeRef.name is required');

    const noData = helmRaw([
      'template',
      'ingest',
      chart,
      ...imageArgs,
      '--set',
      'externalSecrets.enabled=true',
      '--set',
      'externalSecrets.storeRef.name=operator-example-store',
    ]);
    expect(noData.status).not.toBe(0);
    expect(noData.stderr).toContain('externalSecrets.data must contain at least one entry');

    const docs = documents(helm(['template', 'ingest', chart, '-f', syntheticValues]));
    const external = byKind(docs, 'ExternalSecret');
    expect(external.spec.secretStoreRef).toEqual({
      name: 'operator-example-store',
      kind: 'ClusterSecretStore',
    });
    expect(external.spec.data).toEqual([
      { secretKey: 'DATABASE_URL', remoteRef: { key: 'ingest-database-url-example' } },
    ]);
    const envFrom = byKind(docs, 'Deployment').spec.template.spec.containers[0].envFrom;
    expect(envFrom).toContainEqual({ secretRef: { name: external.spec.target.name } });
    expect(envFrom).toContainEqual({ secretRef: { name: 'operator-example-secret' } });
  });

  it('renders optional BackendConfig/service settings only when explicitly enabled', () => {
    const defaults = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(defaults.backendConfig.enabled).toBe(false);

    const docs = documents(helm(['template', 'ingest', chart, '-f', syntheticValues]));
    expect(byKind(docs, 'BackendConfig').metadata.name).toBe('example-backendconfig');
    const annotations = byKind(docs, 'Service').metadata.annotations;
    expect(JSON.parse(annotations['cloud.google.com/backend-config'])).toEqual({
      default: 'example-backendconfig',
    });
    expect(annotations['cloud.google.com/neg']).toBe('{"ingress": true}');
    expect(annotations['example.test/service']).toBe('explicit');

    const defaultName = documents(
      helm(['template', 'ingest', chart, ...imageArgs, '--set', 'backendConfig.enabled=true']),
    );
    expect(byKind(defaultName, 'BackendConfig').metadata.name).toBe('ingest-backendconfig');
  });

  it('renders a fixed replica count only when autoscaling is explicitly disabled', () => {
    const docs = documents(
      helm(['template', 'ingest', chart, ...imageArgs, '--set', 'autoscaling.enabled=false']),
    );
    expect(byKind(docs, 'HorizontalPodAutoscaler')).toBeUndefined();
    expect(byKind(docs, 'Deployment').spec.replicas).toBe(2);
  });

  it('does not hardcode private network literals, provider defaults, or hosted-only options', () => {
    const source = chartSourceFiles(chart)
      .filter((path) => /\.(ya?ml|tpl)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(source).not.toMatch(
      /\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}\/\d{1,2}\b/,
    );
    expect(source).not.toMatch(
      /gcp-secrets|headways-ingest|gcr\.io|cloudSqlProxy|migrations|managedCertificate|managed-certificates|className: 'gce'/,
    );

    const values = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(values.image.repository).toBe('');
    expect(values.image.tag).toBe('');
    expect(values.service.type).toBe('ClusterIP');
    expect(values.service.annotations).toEqual({});
    expect(values.ingress.enabled).toBe(false);
    expect(values.ingress.className).toBe('');
    expect(values.ingress.hosts).toEqual([]);
    expect(values.backendConfig.enabled).toBe(false);
    expect(values.backendConfig.name).toBe('');
    expect(values.externalSecrets.enabled).toBe(false);
    expect(values.externalSecrets.storeRef.name).toBe('');
    expect(values.externalSecrets.data).toEqual([]);
    expect(values.secrets.existingSecret).toBe('');
    expect(values.config.env).toEqual({});
  });
});
