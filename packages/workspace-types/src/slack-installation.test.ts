import { describe, expect, it } from 'vitest';
import {
  SLACK_VERIFY_SUPPORTED_BODY_BASE64_CHARS,
  parseSlackBotFlow,
  parseSlackPersonalFlow,
  slackBotFlowSchema,
  slackEventProofIsCurrent,
  slackPersonalFlowSchema,
  slackProofContextSchema,
  slackRequestedScopesSchema,
  slackSignatureWithinTolerance,
  slackVerifyRequestSchema,
  slackVerifyResponseSchema,
} from './slack-installation.js';

const flowId = '11111111-1111-4111-8111-111111111111';
const revision = '22222222-2222-4222-8222-222222222222';
const fingerprint = 'a'.repeat(64);
const issuedAt = '2026-11-05T20:00:00.000Z';
const expiresAt = '2026-11-05T20:10:00.000Z';

function botFlow(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    kind: 'slack_bot_install',
    flowId,
    clientRequestId: flowId,
    mode: 'oauth',
    flowStatus: 'issued',
    organizationId: 'org-1',
    connectionId: 'connection-1',
    connectorKey: 'slack-org',
    identity: 'org',
    appSource: 'byo',
    appRevision: revision,
    appId: 'ACUSTOMER',
    clientId: 'customer-client',
    appClientSecretRef: 'fixture-client-secret-ref',
    defaultDeploymentRevision: null,
    requestedScopes: ['app_mentions:read', 'chat:write'],
    expectedWorkspaceId: null,
    replaceConnectionId: null,
    exchangeSecretRef: null,
    candidateSecretRef: null,
    initiatingAdminId: 'admin-1',
    admissionGeneration: '1',
    issuedAt,
    expiresAt,
    diagnostic: null,
    ...overrides,
  };
}

function personalFlow(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    kind: 'slack_personal_oauth',
    flowId,
    clientRequestId: flowId,
    organizationId: 'org-1',
    userId: 'user-1',
    connectionId: 'connection-1',
    connectorKey: 'slack',
    identity: 'personal',
    flowStatus: 'issued',
    issuedAt,
    expiresAt,
    appSource: 'byo',
    appRevision: revision,
    clientId: 'customer-client',
    expectedAppId: null,
    appClientSecretRef: 'fixture-client-secret-ref',
    defaultDeploymentRevision: null,
    redirectUri: 'https://api.example.test/v1/connections/oauth/callback',
    requestedScopes: ['channels:history'],
    returnTo: '/o/acme/connectors/slack',
    returnPath: null,
    orgSlug: 'acme',
    bindNonce: 'fixture-nonce',
    exchangeSecretRef: null,
    candidateSecretRef: null,
    exchangeClaimedAt: null,
    exchangeDeadlineAt: null,
    validatedIdentity: null,
    diagnostic: null,
    completedAt: null,
    ...overrides,
  };
}

describe('Slack bot installation flow schema', () => {
  it('accepts a complete issued flow', () => {
    const parsed = slackBotFlowSchema.safeParse(botFlow());
    expect(parsed.success).toBe(true);
  });

  it.each([
    ['version', { version: 2 }],
    ['kind', { kind: 'slack_personal_oauth' }],
    ['connector key', { connectorKey: 'slack' }],
    ['identity', { identity: 'personal' }],
    ['flow status', { flowStatus: 'completed' }],
    ['generation', { admissionGeneration: '1.5' }],
    ['flow id', { flowId: 'not-a-uuid' }],
    ['app source', { appSource: 'platform' }],
  ])('rejects an unrecognised %s', (_label, override) => {
    expect(slackBotFlowSchema.safeParse(botFlow(override)).success).toBe(false);
  });

  it('treats an untyped legacy flow value as absent rather than guessing fields', () => {
    expect(parseSlackBotFlow(null)).toBeNull();
    expect(parseSlackBotFlow({ flowId, flowStatus: 'issued' })).toBeNull();
    expect(parseSlackBotFlow('issued')).toBeNull();
  });

  it('captures a resolved bot request, never the unresolved default marker', () => {
    const empty = slackBotFlowSchema.parse(botFlow({ requestedScopes: [] }));
    expect(empty.requestedScopes).toEqual([]);
    const defaults = slackBotFlowSchema.safeParse(botFlow({ requestedScopes: null }));
    expect(defaults.success).toBe(false);
  });
});

describe('Slack personal authorization flow schema', () => {
  it('accepts a complete owner flow with no expected app id', () => {
    const parsed = parseSlackPersonalFlow(personalFlow());
    expect(parsed).toMatchObject({ kind: 'slack_personal_oauth', identity: 'personal' });
    expect(parsed?.expectedAppId).toBeNull();
  });

  it.each([
    ['admin-only identity', { identity: 'org' }],
    ['bot connector', { connectorKey: 'slack-org' }],
    ['unknown status', { flowStatus: 'awaiting_events' }],
    ['missing owner', { userId: '' }],
    ['missing redirect', { redirectUri: '' }],
  ])('rejects an invalid personal flow (%s)', (_label, override) => {
    expect(parseSlackPersonalFlow(personalFlow(override))).toBeNull();
  });

  it('carries no secret reference in the typed state allowlist', () => {
    expect(
      slackPersonalFlowSchema.safeParse(personalFlow({ bindNonce: 'fixture-nonce' })).success,
    ).toBe(true);
    expect(Object.keys(personalFlow())).not.toContain('state');
  });
});

describe('Slack scope lists', () => {
  it('accepts null, empty and catalog-shaped lists', () => {
    expect(slackRequestedScopesSchema.safeParse(null).success).toBe(true);
    expect(slackRequestedScopesSchema.safeParse([]).success).toBe(true);
    expect(slackRequestedScopesSchema.safeParse(['app_mentions:read']).success).toBe(true);
  });

  it.each([[''], ['has spaces'], ['<script>'], ['a'.repeat(300)]])(
    'rejects an unusable scope name %s',
    (scope) => {
      expect(slackRequestedScopesSchema.safeParse([scope]).success).toBe(false);
    },
  );

  it('rejects more than the documented maximum', () => {
    const tooMany = Array.from({ length: 201 }, (_, index) => `scope:${index}`);
    expect(slackRequestedScopesSchema.safeParse(tooMany).success).toBe(false);
  });
});

describe('Slack event proof context', () => {
  it('tags the default app with a deployment revision', () => {
    expect(
      slackProofContextSchema.safeParse({
        source: 'headways',
        deploymentRevision: revision,
        receiverFingerprint: fingerprint,
      }).success,
    ).toBe(true);
  });

  it('tags a BYO app with its organization app revision', () => {
    expect(
      slackProofContextSchema.safeParse({
        source: 'byo',
        appRevision: revision,
        receiverFingerprint: fingerprint,
      }).success,
    ).toBe(true);
  });

  it.each([
    [
      'default with an app revision',
      { source: 'headways', appRevision: revision, receiverFingerprint: fingerprint },
    ],
    [
      'byo with a deployment revision',
      { source: 'byo', deploymentRevision: revision, receiverFingerprint: fingerprint },
    ],
    ['unknown source', { source: 'legacy', receiverFingerprint: fingerprint }],
    ['short fingerprint', { source: 'byo', appRevision: revision, receiverFingerprint: 'abc' }],
  ])('rejects %s', (_label, value) => {
    expect(slackProofContextSchema.safeParse(value).success).toBe(false);
  });

  it('accepts proof only for the current revision and receiver', () => {
    const proof = { revision, receiverFingerprint: fingerprint, verifiedAt: issuedAt };
    expect(slackEventProofIsCurrent(proof, { revision, receiverFingerprint: fingerprint })).toBe(
      true,
    );
    expect(
      slackEventProofIsCurrent(proof, {
        revision: '33333333-3333-4333-8333-333333333333',
        receiverFingerprint: fingerprint,
      }),
    ).toBe(false);
    expect(slackEventProofIsCurrent(proof, { revision, receiverFingerprint: 'b'.repeat(64) })).toBe(
      false,
    );
    expect(slackEventProofIsCurrent(null, { revision, receiverFingerprint: fingerprint })).toBe(
      false,
    );
    expect(
      slackEventProofIsCurrent(proof, { revision: null, receiverFingerprint: fingerprint }),
    ).toBe(false);
  });
});

describe('Gateway verification RPC bounds', () => {
  it('accepts a bounded request and response', () => {
    const request = {
      routeSelector: 'connector-1',
      rawBodyBase64: Buffer.from('{}').toString('base64'),
      timestamp: '1793923200',
      signature: `v0=${'a'.repeat(64)}`,
      requestId: 'request-1',
    };
    expect(slackVerifyRequestSchema.safeParse(request).success).toBe(true);
    expect(
      slackVerifyResponseSchema.safeParse({
        verified: true,
        bodySha256: fingerprint,
        configurationRevision: revision,
        proofContext: { source: 'byo', appRevision: revision, receiverFingerprint: fingerprint },
        ownerOrganizationId: 'org-1',
        type: 'url_verification',
        appId: null,
        workspaceId: null,
        challenge: 'fixture-challenge',
      }).success,
    ).toBe(true);
  });

  it('rejects a body envelope past the base64 cap before decoding', () => {
    expect(
      slackVerifyRequestSchema.safeParse({
        routeSelector: 'connector-1',
        rawBodyBase64: 'a'.repeat(SLACK_VERIFY_SUPPORTED_BODY_BASE64_CHARS + 4),
        timestamp: '1793923200',
        signature: `v0=${'a'.repeat(64)}`,
        requestId: 'request-1',
      }).success,
    ).toBe(false);
  });

  it.each([
    ['caller-supplied organization', { organizationId: 'org-2' }],
    ['secret reference', { secretRef: 'fixture-ref' }],
    ['arbitrary fetch url', { url: 'https://evil.example' }],
  ])('refuses to carry a %s through the RPC', (_label, extra) => {
    const parsed = slackVerifyRequestSchema.strict().safeParse({
      routeSelector: 'connector-1',
      rawBodyBase64: Buffer.from('{}').toString('base64'),
      timestamp: '1793923200',
      signature: `v0=${'a'.repeat(64)}`,
      requestId: 'request-1',
      ...extra,
    });
    expect(parsed.success).toBe(false);
  });

  it.each([
    ['timestamp shape', { timestamp: '17:92:32' }],
    ['signature shape', { signature: 'abc' }],
    ['empty selector', { routeSelector: '' }],
  ])('rejects a malformed %s', (_label, override) => {
    expect(
      slackVerifyRequestSchema.safeParse({
        routeSelector: 'connector-1',
        rawBodyBase64: Buffer.from('{}').toString('base64'),
        timestamp: '1793923200',
        signature: `v0=${'a'.repeat(64)}`,
        requestId: 'request-1',
        ...override,
      }).success,
    ).toBe(false);
  });
});

describe('Slack signature tolerance', () => {
  const now = Date.parse('2026-11-05T20:00:00.000Z');

  it.each([
    [0, true],
    [299, true],
    [300, true],
    [301, false],
    [-300, true],
    [-301, false],
  ])('skews of %s seconds are within tolerance: %s', (skew, expected) => {
    const timestamp = String(Math.floor(now / 1000) + skew);
    expect(slackSignatureWithinTolerance(timestamp, now)).toBe(expected);
  });

  it('rejects a non-numeric timestamp', () => {
    expect(slackSignatureWithinTolerance('not-a-time', now)).toBe(false);
  });
});
