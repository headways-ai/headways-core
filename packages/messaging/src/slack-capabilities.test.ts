import { describe, expect, it } from 'vitest';
import {
  SLACK_OPERATIONS,
  SLACK_SETUP_REQUIRED_SCOPES,
  evaluateSlackCapabilities,
  runtimeAllowedScopes,
  slackDiscoveryChannelTypes,
  slackSetupReadiness,
  type SlackCapabilityInput,
  type SlackOperation,
} from './slack-capabilities.js';
import { evaluateBindingReadiness, evaluateSlackMessagingReadiness } from './readiness.js';

const grants = [
  'app_mentions:read',
  'chat:write',
  'channels:read',
  'channels:history',
  'groups:read',
  'im:history',
  'im:write',
  'users:read',
];

const noCeilings = { connectionCeiling: null, orgCeiling: null };

function capabilityInput(overrides: Partial<SlackCapabilityInput> = {}): SlackCapabilityInput {
  return {
    operation: 'activate',
    runtimeAllowedScopes: grants,
    eventRouteVerified: true,
    connectionStatus: 'active',
    consumers: ['messaging'],
    variantEnabled: true,
    ...overrides,
  };
}

function without(scope: string): string[] {
  return grants.filter((candidate) => candidate !== scope);
}

describe('Slack operation matrix', () => {
  it('allows every operation when its own requirements are present', () => {
    for (const operation of SLACK_OPERATIONS) {
      expect(
        evaluateSlackCapabilities(capabilityInput({ operation })),
        `operation ${operation}`,
      ).toEqual({ allowed: true });
    }
  });

  it('denies each operation on its own required runtime scope', () => {
    const cases: Array<[SlackOperation, string]> = [
      ['activate', 'app_mentions:read'],
      ['activate', 'chat:write'],
      ['activate', 'channels:read'],
      ['activate', 'channels:history'],
      ['activate', 'im:history'],
      ['activate', 'im:write'],
      ['admit_mention', 'app_mentions:read'],
      ['admit_mention', 'channels:history'],
      ['admit_mention', 'chat:write'],
      ['send_reply', 'chat:write'],
      ['send_notice', 'chat:write'],
      ['discover_public', 'channels:read'],
      ['discover_private', 'channels:read'],
      ['discover_private', 'groups:read'],
      ['validate_manual', 'users:read'],
    ];
    for (const [operation, scope] of cases) {
      expect(
        evaluateSlackCapabilities(
          capabilityInput({ operation, runtimeAllowedScopes: without(scope) }),
        ),
        `${operation} without ${scope}`,
      ).toEqual({ allowed: false, missingScopes: [scope], reason: 'missing_scope' });
    }
  });

  it('needs the full setup scope set to activate channel messaging', () => {
    expect(
      evaluateSlackCapabilities(capabilityInput({ runtimeAllowedScopes: ['chat:write'] })),
    ).toEqual({
      allowed: false,
      missingScopes: [
        'app_mentions:read',
        'channels:read',
        'channels:history',
        'im:history',
        'im:write',
      ],
      reason: 'missing_scope',
    });
  });
});

describe('requested versus runtime-allowed scopes', () => {
  it('a requested-only edit lowers the next consent without changing runtime allowed scopes', () => {
    const granted = ['chat:write', 'channels:read'];
    const runtime = runtimeAllowedScopes({ grantedScopes: granted, ...noCeilings });
    const nextConsent = (requested: readonly string[]) =>
      requested.filter((scope) => !granted.includes(scope));

    const consentBefore = nextConsent(['app_mentions:read', 'chat:write', 'channels:read']);
    const consentAfter = nextConsent(['chat:write', 'channels:read']);

    expect(consentBefore).toEqual(['app_mentions:read']);
    expect(consentAfter).toEqual([]);
    expect(runtime).toEqual(['chat:write', 'channels:read']);
    expect(
      evaluateSlackCapabilities(
        capabilityInput({ operation: 'send_reply', runtimeAllowedScopes: runtime }),
      ),
    ).toEqual({ allowed: true });
  });

  it('an explicit ceiling reduction blocks an allowed operation immediately, without touching grants', () => {
    const granted = [...grants];
    const before = runtimeAllowedScopes({ grantedScopes: granted, ...noCeilings });
    expect(evaluateSlackCapabilities(capabilityInput({ runtimeAllowedScopes: before }))).toEqual({
      allowed: true,
    });

    const after = runtimeAllowedScopes({
      grantedScopes: granted,
      connectionCeiling: null,
      orgCeiling: [
        'chat:write',
        'channels:read',
        'channels:history',
        'groups:read',
        'im:history',
        'im:write',
        'users:read',
      ],
    });
    expect(granted).toContain('app_mentions:read');
    expect(evaluateSlackCapabilities(capabilityInput({ runtimeAllowedScopes: after }))).toEqual({
      allowed: false,
      missingScopes: ['app_mentions:read'],
      reason: 'missing_scope',
    });
    expect(
      evaluateSlackCapabilities(
        capabilityInput({ operation: 'send_reply', runtimeAllowedScopes: after }),
      ),
    ).toEqual({ allowed: true });
  });

  it('fails closed on missing or unknown grant evidence', () => {
    expect(runtimeAllowedScopes({ grantedScopes: [], ...noCeilings })).toEqual([]);
    expect(
      evaluateSlackCapabilities(
        capabilityInput({ operation: 'send_reply', runtimeAllowedScopes: [] }),
      ),
    ).toEqual({ allowed: false, missingScopes: ['chat:write'], reason: 'missing_scope' });

    const unknownEvidence = runtimeAllowedScopes({
      grantedScopes: ['app_mentions:read', 'chat:write:surprise'],
      ...noCeilings,
    });
    expect(
      evaluateSlackCapabilities(
        capabilityInput({ operation: 'send_reply', runtimeAllowedScopes: unknownEvidence }),
      ),
    ).toEqual({ allowed: false, missingScopes: ['chat:write'], reason: 'missing_scope' });
  });
});

describe('channel discovery types', () => {
  it('requests only public channels by default', () => {
    expect(
      slackDiscoveryChannelTypes({
        runtimeAllowedScopes: SLACK_SETUP_REQUIRED_SCOPES,
        grantedScopes: SLACK_SETUP_REQUIRED_SCOPES,
      }),
    ).toEqual(['public_channel']);
    expect(
      slackDiscoveryChannelTypes({
        runtimeAllowedScopes: grants,
        grantedScopes: without('groups:read'),
      }),
    ).toEqual(['public_channel']);
  });

  it('adds private channels only when groups:read is granted and locally allowed', () => {
    expect(
      slackDiscoveryChannelTypes({ runtimeAllowedScopes: grants, grantedScopes: grants }),
    ).toEqual(['public_channel', 'private_channel']);
    expect(
      slackDiscoveryChannelTypes({
        runtimeAllowedScopes: without('groups:read'),
        grantedScopes: grants,
      }),
    ).toEqual(['public_channel']);
  });
});

describe('runtime gates beyond scopes', () => {
  it('a missing event proof no longer blocks any operation', () => {
    for (const operation of ['activate', 'admit_mention', 'send_reply', 'send_notice'] as const) {
      expect(
        evaluateSlackCapabilities(capabilityInput({ operation, eventRouteVerified: false })),
        `operation ${operation}`,
      ).toEqual({ allowed: true });
    }
  });

  it('never blocks setup-only manual validation, which stays available to restore proof', () => {
    expect(
      evaluateSlackCapabilities(
        capabilityInput({ operation: 'validate_manual', eventRouteVerified: false }),
      ),
    ).toEqual({ allowed: true });
  });

  it('a missing messaging consumer blocks activation and sends but not manual validation', () => {
    for (const operation of ['activate', 'admit_mention', 'send_reply', 'send_notice'] as const) {
      expect(
        evaluateSlackCapabilities(capabilityInput({ operation, consumers: ['data_sync'] })),
      ).toEqual({ allowed: false, missingScopes: [], reason: 'messaging_consumer_missing' });
    }
    expect(
      evaluateSlackCapabilities(capabilityInput({ operation: 'validate_manual', consumers: [] })),
    ).toEqual({ allowed: true });
  });

  it('an inactive or disabled variant cannot serve any messaging operation', () => {
    expect(
      evaluateSlackCapabilities(capabilityInput({ connectionStatus: 'needs_relink' })),
    ).toEqual({ allowed: false, missingScopes: [], reason: 'connection_inactive' });
    expect(evaluateSlackCapabilities(capabilityInput({ variantEnabled: false }))).toEqual({
      allowed: false,
      missingScopes: [],
      reason: 'connection_inactive',
    });
  });
});

describe('setup readiness', () => {
  it('summarises the full channel-messaging setup', () => {
    expect(slackSetupReadiness(capabilityInput())).toEqual({ ready: true });
    expect(
      slackSetupReadiness(capabilityInput({ runtimeAllowedScopes: without('chat:write') })),
    ).toEqual({ ready: false, missingScopes: ['chat:write'], reasons: ['missing_scope'] });
  });
});

describe('Slack messaging readiness', () => {
  const readinessInput = {
    connectionStatus: 'active',
    revokedAt: null,
    variantEnabled: true,
    consumers: ['messaging'],
    grantedScopes: grants,
    ...noCeilings,
    eventProofCurrent: true,
  };

  it('is ready when grants, ceilings and current proof all pass', () => {
    expect(evaluateSlackMessagingReadiness(readinessInput)).toEqual({ ready: true });
  });

  it('a stale proof leaves readiness untouched — it is recorded, not gating', () => {
    expect(
      evaluateSlackMessagingReadiness({
        ...readinessInput,
        eventProofCurrent: false,
        proofReason: 'EVENT_ROUTE_UNVERIFIED',
      }),
    ).toEqual({ ready: true });
  });

  it('reports a locally blocked grant separately from a missing grant', () => {
    expect(
      evaluateSlackMessagingReadiness({
        ...readinessInput,
        connectionCeiling: [
          'chat:write',
          'channels:read',
          'channels:history',
          'groups:read',
          'im:history',
          'im:write',
          'users:read',
        ],
      }),
    ).toEqual({
      ready: false,
      reasons: ['scope_ceiling_blocked'],
      missingScopes: ['app_mentions:read'],
    });
    expect(
      evaluateSlackMessagingReadiness({
        ...readinessInput,
        grantedScopes: ['chat:write'],
      }),
    ).toEqual({
      ready: false,
      reasons: ['missing_scope'],
      missingScopes: [
        'app_mentions:read',
        'channels:read',
        'channels:history',
        'im:history',
        'im:write',
      ],
    });
  });

  it('a revoked row is unready even when its other evidence is intact', () => {
    expect(
      evaluateSlackMessagingReadiness({
        ...readinessInput,
        revokedAt: '2026-11-05T00:00:00.000Z',
      }),
    ).toEqual({
      ready: false,
      reasons: ['connection_inactive'],
      missingScopes: [],
    });
  });
});

describe('non-Slack readiness', () => {
  const routine = {
    publishedVersionId: 'rv-1',
    runWorkstreamId: 'ws-1',
    workstreamArchived: false,
  };
  const channel = { id: 'C1', name: 'support', isPrivate: false, isMember: true };

  it('keeps the existing binding readiness results unchanged', () => {
    expect(
      evaluateBindingReadiness({
        connectionStatus: 'active',
        consumers: ['messaging'],
        routine,
        channel,
      }),
    ).toEqual({ ready: true, availability: 'available' });
    expect(
      evaluateBindingReadiness({
        connectionStatus: 'needs_relink',
        consumers: ['messaging'],
        routine,
        channel,
      }),
    ).toEqual({ ready: false, availability: 'unavailable', reason: 'connection_inactive' });
    expect(
      evaluateBindingReadiness({
        connectionStatus: 'active',
        consumers: ['data_sync'],
        routine,
        channel,
      }),
    ).toEqual({
      ready: false,
      availability: 'unavailable',
      reason: 'messaging_consumer_missing',
    });
  });
});
