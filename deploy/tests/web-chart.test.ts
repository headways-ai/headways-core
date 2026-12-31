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
const chart = resolve(umbrella, 'charts/web');
const webApp = resolve(repoRoot, 'apps/web');
const scratch = mkdtempSync(join(tmpdir(), 'm24-core-web-chart-'));
const syntheticValues = join(scratch, 'values.yaml');
const digest = `sha256:${'0123456789abcdef'.repeat(4)}`;
const imageRepository = 'registry.example.test/core/web';
const origin = 'https://app.example.test';
const existingSecret = 'operator-example-secret';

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

function requiredValues(overrides: Record<string, string> = {}): string[] {
  const values: Record<string, string> = {
    'image.repository': imageRepository,
    'image.digest': digest,
    'app.origin': origin,
    'secrets.existingSecret': existingSecret,
    ...overrides,
  };
  return Object.entries(values).flatMap(([key, value]) => ['--set', `${key}=${value}`]);
}

function expectedEnv(secretName = existingSecret, appOrigin = origin): any[] {
  return [
    { name: 'HOST', value: '0.0.0.0' },
    { name: 'PORT', value: '3000' },
    { name: 'APP_URL', value: appOrigin },
    {
      name: 'BETTER_AUTH_SECRET',
      valueFrom: { secretKeyRef: { name: secretName, key: 'BETTER_AUTH_SECRET' } },
    },
    {
      name: 'DATABASE_URL',
      valueFrom: { secretKeyRef: { name: secretName, key: 'DATABASE_URL' } },
    },
  ];
}

const synthetic = {
  image: { repository: imageRepository, digest },
  app: { origin },
  serviceAccount: { annotations: { 'example.test/service-account': 'explicit' } },
  config: { env: { EMAIL_LOGIN_ENABLED: 'true' } },
  secrets: { existingSecret },
  service: { annotations: { 'example.test/service': 'explicit' } },
  resources: {
    requests: { cpu: '100m', memory: '256Mi' },
    limits: { cpu: '500m', memory: '512Mi' },
  },
  networkPolicy: {
    ingressPeers: [
      { ipBlock: { cidr: '203.0.113.0/24' } },
      {
        namespaceSelector: {
          matchLabels: { 'kubernetes.io/metadata.name': 'web-clients-example' },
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

describe('sanitized public Web chart', () => {
  it('renders with an explicit digest, required origin and existing secret, and safe defaults only', () => {
    for (const file of ['Chart.yaml', 'values.yaml', 'templates/deployment.yaml']) {
      expect(existsSync(join(chart, file)), file).toBe(true);
    }
    const docs = documents(helm(['template', 'web', chart, ...requiredValues()]));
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
    const probe = {
      path: '/health',
      port: 3000,
      httpHeaders: [{ name: 'Host', value: 'app.example.test' }],
    };
    expect(deployment.spec.replicas).toBe(2);
    expect(deployment.spec.strategy).toEqual({
      type: 'RollingUpdate',
      rollingUpdate: { maxSurge: 1, maxUnavailable: 0 },
    });
    expect(container.image).toBe(`registry.example.test/core/web@${digest}`);
    expect(container.ports).toEqual([{ containerPort: 3000 }]);
    expect(container.env).toEqual(expectedEnv());
    expect(container.envFrom).toEqual([
      { configMapRef: { name: byKind(docs, 'ConfigMap').metadata.name } },
    ]);
    expect(container.startupProbe).toEqual({
      httpGet: probe,
      periodSeconds: 5,
      failureThreshold: 24,
    });
    expect(container.readinessProbe).toEqual({
      httpGet: probe,
      initialDelaySeconds: 5,
      periodSeconds: 10,
    });
    expect(container.livenessProbe).toEqual({
      httpGet: probe,
      initialDelaySeconds: 30,
      periodSeconds: 20,
    });
    expect(JSON.stringify(container)).not.toContain('/health/ready');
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
    expect(service.spec.ports).toEqual([{ name: 'http', port: 80, targetPort: 3000 }]);
    expect(service.metadata.annotations).toBeUndefined();
    expect(byKind(docs, 'PodDisruptionBudget').spec.minAvailable).toBe(1);
    expect(byKind(docs, 'HorizontalPodAutoscaler')).toBeUndefined();
    expect(byKind(docs, 'NetworkPolicy').spec).toEqual({
      podSelector: {
        matchLabels: {
          'app.kubernetes.io/name': 'web',
          'app.kubernetes.io/instance': 'web',
        },
      },
      policyTypes: ['Ingress'],
      ingress: [],
    });
    expect(byKind(docs, 'ConfigMap').data ?? {}).toEqual({});
    expect(JSON.stringify(docs)).not.toContain('EMAIL_LOGIN_ENABLED');
    expect(JSON.stringify(docs)).not.toContain('NODE_ENV');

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

  it('mounts only the pinned /health resource and keeps the approved stock auth route', async () => {
    const routes = readFileSync(resolve(webApp, 'app/routes.ts'), 'utf8');
    expect(routes).toContain("route('api/auth/*', 'routes/api.auth.$.tsx')");
    expect(routes).toContain("route('health', 'routes/health.tsx')");
    expect(routes.match(/\broute\(/g)).toHaveLength(2);
    expect(routes).not.toMatch(/\bindex\(/);
    expect(routes).not.toMatch(/\blogin\b|\bsignup\b|\bonboarding\b|\baccept-invite\b/);

    const healthPath = resolve(webApp, 'app/routes/health.tsx');
    const healthSource = readFileSync(healthPath, 'utf8');
    expect(healthSource).toBe(
      [
        '// Resource route (no component): document requests get the JSON body, not',
        '// the SSR shell. Uptime checks match on this.',
        "export const loader = () => Response.json({ status: 'ok' });",
        '',
      ].join('\n'),
    );
    expect(healthSource).not.toMatch(
      /auth|prisma|database|sql|fetch\(|https?:\/\/|process\.env|ready/i,
    );

    const health = await import('../../apps/web/app/routes/health.tsx');
    const response = health.loader();
    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('fails closed without an immutable image digest, an https app origin, or an existing secret', () => {
    const missingRepo = helmRaw([
      'template',
      'web',
      chart,
      ...requiredValues({ 'image.repository': '' }),
    ]);
    expect(missingRepo.status).not.toBe(0);
    expect(missingRepo.stderr).toContain('image.repository is required');

    const missingDigest = helmRaw([
      'template',
      'web',
      chart,
      ...requiredValues({ 'image.digest': '' }),
    ]);
    expect(missingDigest.status).not.toBe(0);
    expect(missingDigest.stderr).toContain('image.digest is required');

    const tagOnly = helmRaw([
      'template',
      'web',
      chart,
      ...requiredValues({ 'image.digest': '' }),
      '--set',
      'image.tag=latest',
    ]);
    expect(tagOnly.status).not.toBe(0);
    expect(tagOnly.stderr).toContain('image.digest is required');

    for (const malformed of ['latest', 'sha256:abc', `sha256:${'A'.repeat(64)}`]) {
      const result = helmRaw([
        'template',
        'web',
        chart,
        ...requiredValues({ 'image.digest': malformed }),
      ]);
      expect(result.status, malformed).not.toBe(0);
      expect(result.stderr, malformed).toContain('image.digest must be an immutable sha256');
    }

    const missingOrigin = helmRaw([
      'template',
      'web',
      chart,
      ...requiredValues({ 'app.origin': '' }),
    ]);
    expect(missingOrigin.status).not.toBe(0);
    expect(missingOrigin.stderr).toContain('app.origin is required');

    for (const [invalid, message] of [
      ['http://app.example.test', 'app.origin must be an absolute https origin'],
      ['not-a-url', 'app.origin must be an absolute https origin'],
      ['https://app.example.test/path', 'app.origin must be an origin without a path'],
      ['https://app.example.test/?query=1', 'app.origin must be an origin without a path'],
      ['https://app.example.test#fragment', 'app.origin must be an origin without a path'],
      ['https://user:pass@app.example.test', 'app.origin must not contain credentials'],
    ]) {
      const result = helmRaw([
        'template',
        'web',
        chart,
        ...requiredValues({ 'app.origin': invalid }),
      ]);
      expect(result.status, invalid).not.toBe(0);
      expect(result.stderr, invalid).toContain(message);
    }

    const missingSecret = helmRaw([
      'template',
      'web',
      chart,
      ...requiredValues({ 'secrets.existingSecret': '' }),
    ]);
    expect(missingSecret.status).not.toBe(0);
    expect(missingSecret.stderr).toContain('secrets.existingSecret is required');

    const invalidSecret = helmRaw([
      'template',
      'web',
      chart,
      ...requiredValues({ 'secrets.existingSecret': 'Not_A_Secret' }),
    ]);
    expect(invalidSecret.status).not.toBe(0);
    expect(invalidSecret.stderr).toContain(
      'secrets.existingSecret must be a valid Kubernetes resource name',
    );

    for (const [requested, expected, probeHost] of [
      ['https://app.example.test:8443', 'https://app.example.test:8443', 'app.example.test:8443'],
      ['https://app.example.test:443', 'https://app.example.test', 'app.example.test'],
      ['https://APP.EXAMPLE.TEST/', 'https://app.example.test', 'app.example.test'],
    ]) {
      const docs = documents(
        helm(['template', 'web', chart, ...requiredValues({ 'app.origin': requested })]),
      );
      const container = byKind(docs, 'Deployment').spec.template.spec.containers[0];
      expect(container.env.find((entry: any) => entry.name === 'APP_URL').value, requested).toBe(
        expected,
      );
      expect(container.readinessProbe.httpGet.httpHeaders, requested).toEqual([
        { name: 'Host', value: probeHost },
      ]);
    }
  });

  it('renders the Node URL host exactly for accepted non-ACE origins and rejects re-normalized forms', () => {
    const accepted = [
      'https://app.example.test',
      'https://APP.EXAMPLE.TEST',
      'https://app.example.test/',
      'https://app.example.test:443',
      'https://app.example.test:443/',
      'https://app.example.test:8443',
      'https://app.example.test:8443/',
      'https://app.example.test:65535',
      'https://192.0.2.10',
      'https://192.0.2.10:8443',
    ];
    for (const requested of accepted) {
      const nodeHost = new URL(requested).host;
      const docs = documents(
        helm(['template', 'web', chart, ...requiredValues({ 'app.origin': requested })]),
      );
      const container = byKind(docs, 'Deployment').spec.template.spec.containers[0];
      expect(container.env.find((entry: any) => entry.name === 'APP_URL').value, requested).toBe(
        `https://${nodeHost}`,
      );
      for (const probeName of ['startupProbe', 'readinessProbe', 'livenessProbe']) {
        expect(container[probeName].httpGet.httpHeaders, `${requested} ${probeName}`).toEqual([
          { name: 'Host', value: nodeHost },
        ]);
      }
    }

    const rejected = [
      'https://app.example.test:0443',
      'https://app.example.test:',
      'https://app.example.test:0',
      'https://app.example.test:65536',
      'https://app.example.test:99999',
      'https://app.example.test:443:443',
      'https://app.example.test::443',
      'https://127.1',
      'https://2130706433',
      'https://0x7f000001',
      'https://0177.0.0.1',
      'https://127.000.000.001',
      'https://bücher.example',
      'https://[2001:db8::1]',
      'https://[0:0:0:0:0:0:0:1]',
      'https://app.example.test.',
      'https://app.example.test?',
      'https://app.example.test#',
      'https://@app.example.test',
      'https://xn--bcher-kva.example',
      'https://XN--BCHER-KVA.example',
      'https://app.xn--bcher-kva.example',
      'https://xn--.example',
      'https://xn--a.example',
      'https://app.xn--bcher-kva.example.test',
    ];
    for (const invalid of rejected) {
      const result = helmRaw([
        'template',
        'web',
        chart,
        ...requiredValues({ 'app.origin': invalid }),
      ]);
      expect(result.status, invalid).not.toBe(0);
      expect(result.stderr, invalid).toMatch(/app\.origin|urlParse/);
    }
  });

  it('owns APP_URL, HOST, and PORT and refuses plaintext secrets in config.env', () => {
    for (const key of ['APP_URL', 'HOST', 'PORT', 'NODE_ENV']) {
      const result = helmRaw([
        'template',
        'web',
        chart,
        ...requiredValues({ [`config.env.${key}`]: 'synthetic-value' }),
      ]);
      expect(result.status, key).not.toBe(0);
      expect(result.stderr, key).toContain(`config.env.${key} is chart-owned and cannot be set`);
    }

    for (const key of ['BETTER_AUTH_SECRET', 'DATABASE_URL']) {
      const result = helmRaw([
        'template',
        'web',
        chart,
        ...requiredValues({ [`config.env.${key}`]: 'synthetic-value' }),
      ]);
      expect(result.status, key).not.toBe(0);
      expect(result.stderr, key).toContain(
        `config.env.${key} must be supplied only through secrets.existingSecret`,
      );
    }

    const secretish = helmRaw([
      'template',
      'web',
      chart,
      ...requiredValues({ 'config.env.OAUTH_CLIENT_SECRET': 'synthetic-value' }),
    ]);
    expect(secretish.status).not.toBe(0);
    expect(secretish.stderr).toContain('looks like a secret');

    const docs = documents(helm(['template', 'web', chart, '-f', syntheticValues]));
    const configMap = byKind(docs, 'ConfigMap');
    expect(configMap.data).toEqual(synthetic.config.env);
    expect(configMap.data).not.toHaveProperty('APP_URL');
    expect(configMap.data).not.toHaveProperty('HOST');
    expect(configMap.data).not.toHaveProperty('PORT');
    expect(configMap.data).not.toHaveProperty('BETTER_AUTH_SECRET');
    expect(configMap.data).not.toHaveProperty('DATABASE_URL');

    const container = byKind(docs, 'Deployment').spec.template.spec.containers[0];
    expect(container.env).toEqual(expectedEnv());
    expect(container.envFrom).toEqual([{ configMapRef: { name: configMap.metadata.name } }]);
    expect(container.envFrom.some((entry: any) => 'secretRef' in entry)).toBe(false);
  });

  it('denies all ingress by default and accepts only validated operator peers', () => {
    const defaults = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(defaults.networkPolicy.enabled).toBe(true);
    expect(defaults.networkPolicy.ingressPeers).toEqual([]);

    const docs = documents(helm(['template', 'web', chart, '-f', syntheticValues]));
    expect(byKind(docs, 'NetworkPolicy').spec).toEqual({
      podSelector: {
        matchLabels: {
          'app.kubernetes.io/name': 'web',
          'app.kubernetes.io/instance': 'web',
        },
      },
      policyTypes: ['Ingress'],
      ingress: [
        {
          from: synthetic.networkPolicy.ingressPeers,
          ports: [{ protocol: 'TCP', port: 3000 }],
        },
      ],
    });

    const emptyPeer = join(scratch, 'empty-peer.yaml');
    writeFileSync(
      emptyPeer,
      JSON.stringify({
        image: synthetic.image,
        app: synthetic.app,
        secrets: synthetic.secrets,
        networkPolicy: { ingressPeers: [{}] },
      }),
      'utf8',
    );
    const emptyPeerResult = helmRaw(['template', 'web', chart, '-f', emptyPeer]);
    expect(emptyPeerResult.status).not.toBe(0);
    expect(emptyPeerResult.stderr).toContain('networkPolicy ingressPeers must specify');

    const missingCidr = join(scratch, 'missing-cidr.yaml');
    writeFileSync(
      missingCidr,
      JSON.stringify({
        image: synthetic.image,
        app: synthetic.app,
        secrets: synthetic.secrets,
        networkPolicy: { ingressPeers: [{ ipBlock: {} }] },
      }),
      'utf8',
    );
    const missingCidrResult = helmRaw(['template', 'web', chart, '-f', missingCidr]);
    expect(missingCidrResult.status).not.toBe(0);
    expect(missingCidrResult.stderr).toContain('networkPolicy ipBlock peers require ipBlock.cidr');

    const disabled = documents(
      helm(['template', 'web', chart, ...requiredValues(), '--set', 'networkPolicy.enabled=false']),
    );
    expect(byKind(disabled, 'NetworkPolicy')).toBeUndefined();
  });

  it('references only an operator-managed Secret and explicit configuration', () => {
    const docs = documents(helm(['template', 'web', chart, '-f', syntheticValues]));
    expect(byKind(docs, 'ExternalSecret')).toBeUndefined();
    expect(byKind(docs, 'Secret')).toBeUndefined();

    const values = parse(readFileSync(join(chart, 'values.yaml'), 'utf8')) as any;
    expect(values.secrets.existingSecret).toBe('');
    expect(values.config.env).toEqual({});
    expect(values).not.toHaveProperty('externalSecrets');
    expect(values).not.toHaveProperty('image.tag');
    expect(values).not.toHaveProperty('global');

    const source = chartSourceFiles(chart)
      .filter((path) => /\.(ya?ml|tpl)$/.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    expect(source).not.toMatch(/ExternalSecret|remoteRef|secretStoreRef|kind:\s*Secret\b/);
    expect(source).not.toMatch(/extraSecretRefs|envFromSecrets|extraEnvFrom/i);
    expect(source).not.toMatch(/\bsecretRef:/);
  });

  it('renders operator resources, service annotations, and autoscaling only when enabled', () => {
    const docs = documents(helm(['template', 'web', chart, '-f', syntheticValues]));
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

  it('keeps the service account explicit and creates no identity or RBAC resources', () => {
    const docs = documents(helm(['template', 'web', chart, ...requiredValues()]));
    const serviceAccount = byKind(docs, 'ServiceAccount');
    expect(serviceAccount.metadata.name).toBe('web');
    expect(serviceAccount.metadata.annotations).toBeUndefined();
    expect(byKind(docs, 'Deployment').spec.template.spec.serviceAccountName).toBe('web');
    for (const kind of ['Role', 'RoleBinding', 'ClusterRole', 'ClusterRoleBinding']) {
      expect(byKind(docs, kind)).toBeUndefined();
    }

    const external = documents(
      helm([
        'template',
        'web',
        chart,
        ...requiredValues(),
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
      'web',
      chart,
      ...requiredValues(),
      '--set',
      'serviceAccount.create=false',
    ]);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('serviceAccount.name is required');
  });

  it('stays disabled in the umbrella once the lead registers the dependency', () => {
    const umbrellaChart = parse(readFileSync(join(umbrella, 'Chart.yaml'), 'utf8')) as any;
    const registered = umbrellaChart.dependencies?.some(
      (dependency: any) => dependency.name === 'web' && dependency.condition === 'web.enabled',
    );
    if (!registered) {
      const result = helmRaw(['template', 'headways', umbrella]);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/app\.origin is required|image\.repository is required/);
      return;
    }

    const umbrellaValues = parse(readFileSync(join(umbrella, 'values.yaml'), 'utf8')) as any;
    expect(umbrellaValues.web.enabled).toBe(false);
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
        'web.enabled=true',
        '--set',
        `web.image.repository=${imageRepository}`,
        '--set',
        `web.image.digest=${digest}`,
        '--set',
        `web.app.origin=${origin}`,
        '--set',
        `web.secrets.existingSecret=${existingSecret}`,
      ]),
    );
    expect(
      enabled.some((doc) => doc.kind === 'Deployment' && doc.metadata.name === 'headways-web'),
    ).toBe(true);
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
    expect(values.app.origin).toBe('');
    expect(values.secrets.existingSecret).toBe('');
    expect(values.config.env).toEqual({});
    expect(values.networkPolicy.enabled).toBe(true);
    expect(values.networkPolicy.ingressPeers).toEqual([]);
    expect(values.service.targetPort).toBe(3000);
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
    expect(source).not.toMatch(/\bgcp\b|google|gke|cloudsql/i);
    expect(source).not.toMatch(
      /kind:\s*(?:Ingress|Job|Secret|ExternalSecret|ManagedCertificate|BackendConfig|FrontendConfig)\b/,
    );
    expect(source).not.toMatch(
      /cloudSqlProxy|managedCertificate|managed-certificates|helm\.sh\/hook/,
    );
  });
});
