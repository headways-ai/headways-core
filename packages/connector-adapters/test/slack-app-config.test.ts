import { describe, expect, it } from 'vitest';
import {
  SLACK_DEFAULT_APP_ENV_KEYS,
  SLACK_DEFAULT_EVENT_RECEIVER_PATH,
  readSlackDefaultApp,
  readSlackPublicApiOrigin,
  slackCanonicalEventUrl,
  slackDefaultAppBotReady,
  slackDefaultEventProofContext,
  slackReceiverFingerprint,
} from '../src/slack-app-config.js';
import type { SlackDefaultAppDescriptor } from '../src/slack-app-config.js';

const CLIENT_ID = 'headways-fixture-client';
const CLIENT_SECRET = 'headways-fixture-client-secret';
const APP_ID = 'A0FIXTUREAPP';
const SIGNING_SECRET = 'headways-fixture-signing-secret';
const DEPLOYMENT_REVISION = '11111111-1111-4111-8111-111111111111';
const OTHER_REVISION = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://api.headways.test';
const RECEIVER_PATH = '/v1/connectors/slack/events';

const SECRET_FIXTURES = [CLIENT_SECRET, SIGNING_SECRET];

function completeEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    [SLACK_DEFAULT_APP_ENV_KEYS.clientId]: CLIENT_ID,
    [SLACK_DEFAULT_APP_ENV_KEYS.clientSecret]: CLIENT_SECRET,
    [SLACK_DEFAULT_APP_ENV_KEYS.appId]: APP_ID,
    [SLACK_DEFAULT_APP_ENV_KEYS.signingSecret]: SIGNING_SECRET,
    [SLACK_DEFAULT_APP_ENV_KEYS.deploymentRevision]: DEPLOYMENT_REVISION,
    [SLACK_DEFAULT_APP_ENV_KEYS.verifiedRevision]: DEPLOYMENT_REVISION,
    ...overrides,
  };
}

function descriptor(overrides: Partial<SlackDefaultAppDescriptor> = {}): SlackDefaultAppDescriptor {
  return {
    source: 'headways',
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    appId: APP_ID,
    signingSecret: SIGNING_SECRET,
    deploymentRevision: DEPLOYMENT_REVISION,
    verifiedRevision: DEPLOYMENT_REVISION,
    ...overrides,
  };
}

function canonicalUrl(selector?: string | null, publicApiOrigin = ORIGIN): string {
  const url = slackCanonicalEventUrl({ publicApiOrigin, selector });
  if (!url) throw new Error('fixture origin did not canonicalize');
  return url;
}

describe('readSlackDefaultApp', () => {
  it('parses a complete default app tuple', () => {
    const result = readSlackDefaultApp(completeEnv());
    expect(result).toEqual({
      ok: true,
      app: {
        source: 'headways',
        clientId: CLIENT_ID,
        clientSecret: CLIENT_SECRET,
        appId: APP_ID,
        signingSecret: SIGNING_SECRET,
        deploymentRevision: DEPLOYMENT_REVISION,
        verifiedRevision: DEPLOYMENT_REVISION,
      },
    });
  });

  it('reports an unconfigured app when none of the four credentials are present', () => {
    expect(readSlackDefaultApp({})).toEqual({ ok: false, reason: 'unconfigured' });
    expect(
      readSlackDefaultApp({
        [SLACK_DEFAULT_APP_ENV_KEYS.deploymentRevision]: DEPLOYMENT_REVISION,
      }),
    ).toEqual({ ok: false, reason: 'unconfigured' });
  });

  it('reports the missing credential names for every partial tuple without leaking values', () => {
    const cases: Array<{ env: NodeJS.ProcessEnv; missing: string[] }> = [
      {
        env: completeEnv({ [SLACK_DEFAULT_APP_ENV_KEYS.clientSecret]: undefined }),
        missing: [SLACK_DEFAULT_APP_ENV_KEYS.clientSecret],
      },
      {
        env: completeEnv({ [SLACK_DEFAULT_APP_ENV_KEYS.signingSecret]: undefined }),
        missing: [SLACK_DEFAULT_APP_ENV_KEYS.signingSecret],
      },
      {
        env: completeEnv({
          [SLACK_DEFAULT_APP_ENV_KEYS.clientSecret]: undefined,
          [SLACK_DEFAULT_APP_ENV_KEYS.signingSecret]: undefined,
        }),
        missing: [
          SLACK_DEFAULT_APP_ENV_KEYS.clientSecret,
          SLACK_DEFAULT_APP_ENV_KEYS.signingSecret,
        ],
      },
      {
        env: {
          [SLACK_DEFAULT_APP_ENV_KEYS.clientId]: CLIENT_ID,
          [SLACK_DEFAULT_APP_ENV_KEYS.clientSecret]: CLIENT_SECRET,
          [SLACK_DEFAULT_APP_ENV_KEYS.appId]: APP_ID,
        },
        missing: [SLACK_DEFAULT_APP_ENV_KEYS.signingSecret],
      },
    ];

    for (const { env, missing } of cases) {
      const result = readSlackDefaultApp(env);
      expect(result).toEqual({ ok: false, reason: 'incomplete', missing });

      const serialized = JSON.stringify(result);
      for (const secret of SECRET_FIXTURES) expect(serialized).not.toContain(secret);
      for (const value of [CLIENT_ID, APP_ID]) expect(serialized).not.toContain(value);
    }
  });

  it('treats blank credentials as absent rather than present with an empty value', () => {
    const result = readSlackDefaultApp(
      completeEnv({ [SLACK_DEFAULT_APP_ENV_KEYS.clientId]: '   ' }),
    );
    expect(result).toEqual({
      ok: false,
      reason: 'incomplete',
      missing: [SLACK_DEFAULT_APP_ENV_KEYS.clientId],
    });
  });

  it('rejects a malformed app id as incomplete and names only that credential', () => {
    for (const appId of ['not-an-app-id', 'B0FIXTUREAPP', 'A']) {
      expect(
        readSlackDefaultApp(completeEnv({ [SLACK_DEFAULT_APP_ENV_KEYS.appId]: appId })),
      ).toEqual({
        ok: false,
        reason: 'incomplete',
        missing: [SLACK_DEFAULT_APP_ENV_KEYS.appId],
      });
    }
  });

  it('rejects a malformed deployment or verified revision', () => {
    for (const key of [
      SLACK_DEFAULT_APP_ENV_KEYS.deploymentRevision,
      SLACK_DEFAULT_APP_ENV_KEYS.verifiedRevision,
    ]) {
      expect(readSlackDefaultApp(completeEnv({ [key]: 'not-a-uuid' }))).toEqual({
        ok: false,
        reason: 'invalid_revision',
      });
    }
  });

  it('allows absent revisions because consent and challenge verification do not need them', () => {
    const result = readSlackDefaultApp(
      completeEnv({
        [SLACK_DEFAULT_APP_ENV_KEYS.deploymentRevision]: undefined,
        [SLACK_DEFAULT_APP_ENV_KEYS.verifiedRevision]: undefined,
      }),
    );
    expect(result).toEqual({
      ok: true,
      app: descriptor({ deploymentRevision: '', verifiedRevision: '' }),
    });
  });

  it('normalizes revision casing to lowercase', () => {
    const result = readSlackDefaultApp(
      completeEnv({
        [SLACK_DEFAULT_APP_ENV_KEYS.deploymentRevision]: DEPLOYMENT_REVISION.toUpperCase(),
        [SLACK_DEFAULT_APP_ENV_KEYS.verifiedRevision]: DEPLOYMENT_REVISION.toUpperCase(),
      }),
    );
    expect(result).toEqual({ ok: true, app: descriptor() });
  });

  it('accepts an identical legacy OAUTH_CLIENT_*__SLACK pair', () => {
    const result = readSlackDefaultApp(
      completeEnv({
        [SLACK_DEFAULT_APP_ENV_KEYS.legacyClientId]: CLIENT_ID,
        [SLACK_DEFAULT_APP_ENV_KEYS.legacyClientSecret]: CLIENT_SECRET,
      }),
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a differing legacy pair as a mixed app tuple', () => {
    expect(
      readSlackDefaultApp(
        completeEnv({ [SLACK_DEFAULT_APP_ENV_KEYS.legacyClientId]: 'other-legacy-client' }),
      ),
    ).toEqual({ ok: false, reason: 'mixed_app_tuple' });
    expect(
      readSlackDefaultApp(
        completeEnv({ [SLACK_DEFAULT_APP_ENV_KEYS.legacyClientSecret]: 'other-legacy-secret' }),
      ),
    ).toEqual({ ok: false, reason: 'mixed_app_tuple' });
  });
});

describe('slackDefaultAppBotReady', () => {
  it('is ready only when both revisions are equal UUIDs', () => {
    expect(slackDefaultAppBotReady(descriptor())).toEqual({ ready: true });
  });

  it('reports deployment_revision_missing when either revision is absent', () => {
    expect(slackDefaultAppBotReady(descriptor({ deploymentRevision: '' }))).toEqual({
      ready: false,
      reason: 'deployment_revision_missing',
    });
    expect(slackDefaultAppBotReady(descriptor({ verifiedRevision: '' }))).toEqual({
      ready: false,
      reason: 'deployment_revision_missing',
    });
  });

  it('reports event_route_unverified when the revisions differ', () => {
    expect(slackDefaultAppBotReady(descriptor({ verifiedRevision: OTHER_REVISION }))).toEqual({
      ready: false,
      reason: 'event_route_unverified',
    });
    expect(slackDefaultAppBotReady(descriptor({ verifiedRevision: 'not-a-uuid' }))).toEqual({
      ready: false,
      reason: 'deployment_revision_missing',
    });
  });

  it('re-evaluates current readiness after the environment mutates', () => {
    const env = completeEnv({
      [SLACK_DEFAULT_APP_ENV_KEYS.verifiedRevision]: undefined,
    });
    const before = readSlackDefaultApp(env);
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    expect(slackDefaultAppBotReady(before.app)).toEqual({
      ready: false,
      reason: 'deployment_revision_missing',
    });

    env[SLACK_DEFAULT_APP_ENV_KEYS.verifiedRevision] = DEPLOYMENT_REVISION;
    const after = readSlackDefaultApp(env);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(slackDefaultAppBotReady(after.app)).toEqual({ ready: true });
    expect(before.app.verifiedRevision).toBe('');
  });

  it('re-evaluates a mutated descriptor without caching the pair', () => {
    const app = descriptor({ verifiedRevision: OTHER_REVISION });
    expect(slackDefaultAppBotReady(app)).toEqual({
      ready: false,
      reason: 'event_route_unverified',
    });
    app.verifiedRevision = DEPLOYMENT_REVISION;
    expect(slackDefaultAppBotReady(app)).toEqual({ ready: true });
  });
});

describe('slackCanonicalEventUrl', () => {
  it('builds the default receiver URL', () => {
    expect(slackCanonicalEventUrl({ publicApiOrigin: ORIGIN })).toBe(`${ORIGIN}${RECEIVER_PATH}`);
  });

  it('appends a selector and honours an explicit receiver path', () => {
    expect(
      slackCanonicalEventUrl({ publicApiOrigin: ORIGIN, selector: 'cm0fixtureselector' }),
    ).toBe(`${ORIGIN}${RECEIVER_PATH}/cm0fixtureselector`);
    expect(
      slackCanonicalEventUrl({
        publicApiOrigin: ORIGIN,
        receiverPath: '/v2/hooks/slack',
        selector: 'cm0fixtureselector',
      }),
    ).toBe(`${ORIGIN}/v2/hooks/slack/cm0fixtureselector`);
  });

  it('treats a null or empty selector as the default route', () => {
    expect(slackCanonicalEventUrl({ publicApiOrigin: ORIGIN, selector: null })).toBe(
      `${ORIGIN}${RECEIVER_PATH}`,
    );
    expect(slackCanonicalEventUrl({ publicApiOrigin: ORIGIN, selector: '' })).toBe(
      `${ORIGIN}${RECEIVER_PATH}`,
    );
  });

  it('normalizes a trailing slash and host casing but never keeps extra path, query or fragment', () => {
    expect(slackCanonicalEventUrl({ publicApiOrigin: `${ORIGIN}/` })).toBe(
      `${ORIGIN}${RECEIVER_PATH}`,
    );
    expect(slackCanonicalEventUrl({ publicApiOrigin: 'HTTPS://API.HEADWAYS.TEST:443' })).toBe(
      `${ORIGIN}${RECEIVER_PATH}`,
    );
    expect(
      slackCanonicalEventUrl({
        publicApiOrigin: ORIGIN,
        receiverPath: `${RECEIVER_PATH}/`,
      }),
    ).toBe(`${ORIGIN}${RECEIVER_PATH}`);
  });

  it('rejects unusable origins and selectors', () => {
    for (const publicApiOrigin of [
      '',
      RECEIVER_PATH,
      'api.headways.test',
      `${ORIGIN}/v1`,
      `${ORIGIN}?a=1`,
      `${ORIGIN}#fragment`,
      'ftp://api.headways.test',
      'https://user:pass@api.headways.test',
    ]) {
      expect(slackCanonicalEventUrl({ publicApiOrigin })).toBeNull();
    }

    for (const selector of ['a/b', 'a b', 'a?b', 'a#b', 'x'.repeat(201)]) {
      expect(slackCanonicalEventUrl({ publicApiOrigin: ORIGIN, selector })).toBeNull();
    }
  });

  it('exposes the default receiver path it mounts', () => {
    expect(SLACK_DEFAULT_EVENT_RECEIVER_PATH).toBe(RECEIVER_PATH);
  });
});

describe('slackReceiverFingerprint', () => {
  it('is 64 lowercase hex characters', () => {
    const fingerprint = slackReceiverFingerprint(canonicalUrl());
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable across equivalent normalized URLs', () => {
    const plain = slackReceiverFingerprint(canonicalUrl());
    const trailingSlash = slackReceiverFingerprint(canonicalUrl(undefined, `${ORIGIN}/`));
    const repeated = slackReceiverFingerprint(canonicalUrl());
    expect(trailingSlash).toBe(plain);
    expect(repeated).toBe(plain);
  });

  it('changes when the selector changes or the origin changes', () => {
    const base = slackReceiverFingerprint(canonicalUrl());
    expect(slackReceiverFingerprint(canonicalUrl('cm0fixtureselector'))).not.toBe(base);
    expect(
      slackReceiverFingerprint(canonicalUrl(undefined, 'https://api.headways.test:8443')),
    ).not.toBe(base);
  });
});

describe('slackDefaultEventProofContext', () => {
  it('tags the headways source and carries the deployment revision and fingerprint', () => {
    const url = canonicalUrl();
    expect(slackDefaultEventProofContext(descriptor(), url)).toEqual({
      source: 'headways',
      deploymentRevision: DEPLOYMENT_REVISION,
      receiverFingerprint: slackReceiverFingerprint(url),
    });
  });

  it('returns null when the deployment revision or the canonical URL is unusable', () => {
    const url = canonicalUrl();
    expect(slackDefaultEventProofContext(descriptor({ deploymentRevision: '' }), url)).toBeNull();
    expect(
      slackDefaultEventProofContext(descriptor({ deploymentRevision: 'not-a-uuid' }), url),
    ).toBeNull();
    expect(slackDefaultEventProofContext(descriptor({ appId: 'not-an-app-id' }), url)).toBeNull();
    expect(slackDefaultEventProofContext(descriptor(), '/v1/connectors/slack/events')).toBeNull();
    expect(
      slackDefaultEventProofContext(descriptor(), `${ORIGIN}/v1/connectors/slack/events?a=1`),
    ).toBeNull();
    expect(slackDefaultEventProofContext(descriptor({ signingSecret: '' }), url)).toBeNull();
  });

  it('does not require the verified revision to build proof context', () => {
    const url = canonicalUrl();
    expect(slackDefaultEventProofContext(descriptor({ verifiedRevision: '' }), url)).toMatchObject({
      source: 'headways',
      deploymentRevision: DEPLOYMENT_REVISION,
    });
  });
});

describe('readSlackPublicApiOrigin', () => {
  it('prefers PUBLIC_API_URL over API_BASE_URL', () => {
    expect(
      readSlackPublicApiOrigin({
        PUBLIC_API_URL: 'https://public.headways.test/',
        API_BASE_URL: 'https://internal.headways.test',
      }),
    ).toBe('https://public.headways.test');
  });

  it('falls back to API_BASE_URL when PUBLIC_API_URL is absent or invalid', () => {
    expect(readSlackPublicApiOrigin({ API_BASE_URL: 'http://api.local:3001/' })).toBe(
      'http://api.local:3001',
    );
    expect(
      readSlackPublicApiOrigin({
        PUBLIC_API_URL: 'not a url',
        API_BASE_URL: 'https://internal.headways.test',
      }),
    ).toBe('https://internal.headways.test');
  });

  it('is null when neither variable is a valid origin', () => {
    expect(readSlackPublicApiOrigin({})).toBeNull();
    expect(
      readSlackPublicApiOrigin({
        PUBLIC_API_URL: 'https://public.headways.test/api',
        API_BASE_URL: 'ftp://internal.headways.test',
      }),
    ).toBeNull();
  });
});
