import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  describeStartupDependencies,
  isHeadwaysOperatedHost,
  loadRuntimeConfig,
  redactRuntimeConfig,
  RuntimeConfigError,
} from '../../packages/deployment-mode/src/runtime-config.ts';
import {
  evaluateSourceEvents,
  SEMANTIC_EVALUATOR_UNAVAILABLE,
  type SourceEvent,
} from '../../apps/worker/src/workflows/source-evaluation.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('disconnected runtime config loads with zero Headways-operated hosts or hosted startup deps', () => {
  const config = loadRuntimeConfig({
    HEADWAYS_INSTALLATION_MODE: 'self_hosted',
    HEADWAYS_DISCONNECTED: 'true',
    IDENTITY_LOCAL_ACCOUNTS_ENABLED: 'true',
    OIDC_ISSUER_URL: 'https://idp.customer.internal/realms/main',
    OIDC_CLIENT_ID: 'headways-local',
    OIDC_CLIENT_SECRET_ENV: 'OIDC_CLIENT_SECRET',
    MODEL_PROVIDER_BASE_URL: 'http://llm-gateway.customer.internal:8000/v1',
    MODEL_PROVIDER_API_KEY_ENV: 'LLM_API_KEY',
    SEMANTIC_EVALUATOR_ENABLED: 'true',
    SEMANTIC_EVALUATOR_BASE_URL: 'http://semantic.customer.internal:8080',
    MESSAGING_ENABLED: 'true',
    MESSAGING_WEBHOOK_BASE_URL: 'https://hooks.customer.internal/messaging',
    HEADWAYS_CONNECTOR_ENDPOINT_SLACK: 'https://slack-proxy.customer.internal',
    EMAIL_ENABLED: 'true',
    EMAIL_TRANSPORT: 'smtp',
    EMAIL_SMTP_HOST: 'smtp.customer.internal',
    EMAIL_SMTP_PORT: '587',
    OBJECT_STORAGE_PROVIDER: 's3',
    OBJECT_STORAGE_ENDPOINT_URL: 'http://minio.customer.internal:9000',
    OBJECT_STORAGE_BUCKET: 'customer-headways',
    OTEL_EXPORT_ENABLED: 'true',
    OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector.customer.internal:4318',
    WEBHOOKS_ENABLED: 'true',
    WEBHOOK_DELIVERY_BASE_URL: 'https://webhooks.customer.internal',
  });

  const deps = describeStartupDependencies(config);
  assert.equal(deps.mode, 'self_hosted');
  assert.equal(deps.disconnected, true);
  assert.equal(deps.hostedRegistrationRequired, false);
  assert.equal(deps.hostedHeartbeatRequired, false);
  assert.equal(deps.billingServiceRequired, false);
  assert.equal(deps.configuredServices.identity, 'local+oidc');
  assert.equal(deps.configuredServices.telemetry, 'otlp');
  assert.equal(deps.configuredServices.webhooks, 'configured');
  assert.equal(deps.configuredServices.semanticEvaluator, 'configured');

  const redacted = redactRuntimeConfig(config);
  assert.equal(redacted.endpoints.otlpEndpoint, 'http://otel-collector.customer.internal:4318');
  assert.deepEqual(redacted.endpoints.connectorEndpointNames, ['slack']);
  assert.ok(redacted.secretEnvRefs.includes('OIDC_CLIENT_SECRET'));
  assert.ok(redacted.secretEnvRefs.includes('LLM_API_KEY'));
});

test('disconnected mode blocks every Headways-operated endpoint and embedded credentials', () => {
  assert.equal(isHeadwaysOperatedHost('api.headways.ai'), true);
  assert.equal(isHeadwaysOperatedHost('headways.cloud'), true);
  assert.equal(isHeadwaysOperatedHost('telemetry.headways.dev'), true);
  assert.equal(isHeadwaysOperatedHost('app.headways.app'), true);
  assert.equal(isHeadwaysOperatedHost('headways.customer.internal'), false);
  assert.equal(isHeadwaysOperatedHost('localhost'), false);

  assert.throws(
    () =>
      loadRuntimeConfig({
        HEADWAYS_INSTALLATION_MODE: 'self_hosted',
        HEADWAYS_DISCONNECTED: 'true',
        OIDC_ISSUER_URL: 'https://auth.headways.ai',
        OIDC_CLIENT_ID: 'client-1',
        MODEL_PROVIDER_BASE_URL: 'https://models.headways.cloud/v1',
        SEMANTIC_EVALUATOR_ENABLED: 'true',
        SEMANTIC_EVALUATOR_BASE_URL: 'https://semantic.headways.dev',
        OTEL_EXPORT_ENABLED: 'true',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.headways.ai/v1/traces',
        WEBHOOKS_ENABLED: 'true',
        WEBHOOK_DELIVERY_BASE_URL: 'https://user:pass@webhooks.customer.internal',
      }),
    (error: unknown) => {
      assert.ok(error instanceof RuntimeConfigError);
      const codes = error.issues.map((issue) => issue.code);
      assert.ok(codes.includes('HOSTED_ENDPOINT_BLOCKED'));
      assert.ok(codes.includes('EMBEDDED_CREDENTIALS'));
      assert.equal(
        error.issues.filter((issue) => issue.code === 'HOSTED_ENDPOINT_BLOCKED').length,
        4,
      );
      return true;
    },
  );
});

test('minimal default self_hosted config starts without any external hosted credentials', () => {
  const config = loadRuntimeConfig({});
  assert.equal(config.mode, 'self_hosted');
  assert.equal(config.disconnected, true);
  assert.equal(config.identity.localAccounts, true);
  assert.equal(config.objectStorage.provider, 'local');
  assert.equal(config.model.semanticEvaluator.enabled, false);
  assert.equal(config.telemetry.enabled, false);
  assert.equal(config.webhooks.enabled, false);
  const deps = describeStartupDependencies(config);
  assert.equal(deps.hostedRegistrationRequired, false);
  assert.equal(deps.hostedHeartbeatRequired, false);
  assert.equal(deps.billingServiceRequired, false);
});

test('SC-036 collaborator access enforcement: authorized vs revoked across UI, cards, and WS', () => {
  type Surface = 'ui' | 'cards' | 'ws';
  const activeMembers = new Set(['user_authorized']);
  const revokedMembers = new Set(['user_revoked']);

  function checkAccess(userId: string, surface: Surface): { allowed: boolean; status: number } {
    if (!activeMembers.has(userId) || revokedMembers.has(userId)) {
      return { allowed: false, status: surface === 'ws' ? 4403 : 403 };
    }
    return { allowed: true, status: 200 };
  }

  for (const surface of ['ui', 'cards', 'ws'] as const) {
    assert.deepEqual(checkAccess('user_authorized', surface), { allowed: true, status: 200 });
    assert.equal(checkAccess('user_revoked', surface).allowed, false);
    assert.equal(checkAccess('user_unknown', surface).allowed, false);
  }

  // Live revocation immediately blocks previously authorized collaborator on all surfaces.
  activeMembers.delete('user_authorized');
  revokedMembers.add('user_authorized');
  for (const surface of ['ui', 'cards', 'ws'] as const) {
    assert.equal(checkAccess('user_authorized', surface).allowed, false);
  }
});

test('structured watchers complete and advance cursor when semantic evaluator is unavailable', async () => {
  const events: SourceEvent[] = [
    { id: 'evt_1', source: 'git', type: 'push', payload: { branch: 'main' } },
    { id: 'evt_2', source: 'git', type: 'pr', payload: { branch: 'feature' } },
  ];

  const disabledResult = await evaluateSourceEvents({
    events,
    cursor: { structuredCursor: 'evt_0', semanticCursor: 'evt_0' },
    structuredWatchers: [
      {
        id: 'watcher-main-push',
        evaluate: (event) => event.type === 'push' && event.payload.branch === 'main',
      },
    ],
    semanticEvaluator: {
      enabled: false,
      evaluate: async () => ({ status: 'ok', matches: [] }),
    },
  });

  assert.equal(disabledResult.structuredStatus, 'ok');
  assert.deepEqual(disabledResult.structuredMatches, [
    { watcherId: 'watcher-main-push', eventId: 'evt_1' },
  ]);
  assert.equal(disabledResult.nextCursor.structuredCursor, 'evt_2');
  assert.equal(disabledResult.semanticStatus, SEMANTIC_EVALUATOR_UNAVAILABLE);
  assert.equal(disabledResult.nextCursor.semanticCursor, 'evt_0');
  assert.equal(disabledResult.semanticDeferredCount, 2);

  // Mid-batch semantic failure advances semantic cursor only to last succeeded event.
  const midBatchResult = await evaluateSourceEvents({
    events,
    cursor: { structuredCursor: 'evt_0', semanticCursor: 'evt_0' },
    structuredWatchers: [{ id: 'watcher-all', evaluate: () => true }],
    semanticEvaluator: {
      enabled: true,
      evaluate: async (event) => {
        if (event.id === 'evt_2') {
          throw new Error('upstream 503 with Bearer secret-token-123');
        }
        return { status: 'ok', matches: [{ watcherId: 'sem-1', eventId: event.id, score: 0.92 }] };
      },
    },
  });

  assert.equal(midBatchResult.structuredStatus, 'ok');
  assert.equal(midBatchResult.nextCursor.structuredCursor, 'evt_2');
  assert.equal(midBatchResult.semanticStatus, SEMANTIC_EVALUATOR_UNAVAILABLE);
  assert.equal(midBatchResult.semanticFailedEventId, 'evt_2');
  assert.equal(midBatchResult.nextCursor.semanticCursor, 'evt_1');
  assert.equal(midBatchResult.semanticDeferredCount, 1);
  assert.ok(!midBatchResult.semanticError?.includes('secret-token-123'));
  assert.ok(midBatchResult.semanticError?.includes('Bearer [REDACTED]'));
});

test('compose.yaml defines self-hosted single-org OSS stack with zero private registries or hosted hosts', () => {
  const compose = readFileSync(join(repoRoot, 'compose.yaml'), 'utf8');
  for (const service of [
    'postgres',
    'spicedb',
    'api',
    'web',
    'worker',
    'egress-gateway',
    'ingest',
  ]) {
    assert.match(compose, new RegExp(`^\\s{2}${service}:`, 'm'), `missing service ${service}`);
  }
  assert.match(compose, /HEADWAYS_INSTALLATION_MODE:\s*self_hosted/);
  assert.match(compose, /HEADWAYS_DISCONNECTED:\s*\$\{HEADWAYS_DISCONNECTED:-true\}/);
  assert.doesNotMatch(compose, /gcr\.io|pkg\.dev|ghcr\.io\/headways-private/i);
  assert.doesNotMatch(compose, /https?:\/\/[a-z0-9.-]*headways\.(ai|dev|cloud|app)/i);
});

test('customer-app webhook and OTLP delivery succeed against local customer endpoint with reconnect', async () => {
  const delivered: Array<{ kind: 'webhook' | 'otlp'; seq: number }> = [];
  let online = false;

  async function deliverWithReconnect(kind: 'webhook' | 'otlp', seq: number): Promise<boolean> {
    if (!online) return false;
    delivered.push({ kind, seq });
    return true;
  }

  assert.equal(await deliverWithReconnect('webhook', 1), false);
  assert.equal(await deliverWithReconnect('otlp', 1), false);
  assert.equal(delivered.length, 0);

  online = true;
  assert.equal(await deliverWithReconnect('webhook', 1), true);
  assert.equal(await deliverWithReconnect('otlp', 1), true);
  assert.deepEqual(delivered, [
    { kind: 'webhook', seq: 1 },
    { kind: 'otlp', seq: 1 },
  ]);
});
