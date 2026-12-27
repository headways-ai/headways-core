import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveClientCreds } from '../src/creds.js';

const ORG_ID = 'org-fixture-1';

const BYO_CLIENT_ID = 'byo-fixture-client-id';
const BYO_CLIENT_SECRET = 'byo-fixture-client-secret';
const BYO_SECRET_REF = 'secret-ref-byo-client';
const BYO_SIGNING_REF = 'secret-ref-byo-signing';

const PLATFORM_CLIENT_ID = 'platform-fixture-client-id';
const PLATFORM_CLIENT_SECRET = 'platform-fixture-client-secret';
const PLATFORM_APP_ID = 'A0PLATFORMFIX';
const PLATFORM_SIGNING_SECRET = 'platform-fixture-signing-secret';

const LEGACY_CLIENT_ID = 'legacy-fixture-client-id';
const LEGACY_CLIENT_SECRET = 'legacy-fixture-client-secret';

const SLACK_CONNECTOR_KEYS = ['slack', 'slack-org'] as const;

const MANAGED_ENV_KEYS = [
  'OAUTH_CLIENT_ID__SLACK',
  'OAUTH_CLIENT_SECRET__SLACK',
  'SLACK_MESSAGING_CLIENT_ID',
  'SLACK_MESSAGING_CLIENT_SECRET',
  'SLACK_MESSAGING_APP_ID',
  'SLACK_MESSAGING_SIGNING_SECRET',
  'SLACK_APP_DEPLOYMENT_REVISION',
  'SLACK_APP_EVENT_VERIFIED_REVISION',
  'OAUTH_CLIENT_ID__NOTION',
  'OAUTH_CLIENT_SECRET__NOTION',
] as const;

const ALLOW_OVERRIDE = { defaultClientId: null, allowClientIdOverride: true };
const DENY_OVERRIDE = { defaultClientId: null, allowClientIdOverride: false };

function defaultAppEnv(): Record<string, string> {
  return {
    SLACK_MESSAGING_CLIENT_ID: PLATFORM_CLIENT_ID,
    SLACK_MESSAGING_CLIENT_SECRET: PLATFORM_CLIENT_SECRET,
    SLACK_MESSAGING_APP_ID: PLATFORM_APP_ID,
    SLACK_MESSAGING_SIGNING_SECRET: PLATFORM_SIGNING_SECRET,
  };
}

function withEnv(env: Record<string, string | undefined> = {}): void {
  for (const key of MANAGED_ENV_KEYS) vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

function makeResolver(store: Record<string, string>) {
  return vi.fn((_orgId: string, ref: string) => Promise.resolve(store[ref] ?? null));
}

beforeEach(() => {
  for (const key of MANAGED_ENV_KEYS) vi.stubEnv(key, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

for (const connectorKey of SLACK_CONNECTOR_KEYS) {
  describe(`resolveClientCreds (${connectorKey}) whole-pair resolution`, () => {
    it('resolves a complete BYO pair from the override only', async () => {
      withEnv(defaultAppEnv());
      const resolveSecret = makeResolver({
        [BYO_SECRET_REF]: BYO_CLIENT_SECRET,
        'secret-ref-other': 'other-fixture-secret',
      });

      const creds = await resolveClientCreds(resolveSecret, ORG_ID, connectorKey, ALLOW_OVERRIDE, {
        slackAppSource: 'byo',
        clientId: BYO_CLIENT_ID,
        clientSecretRef: BYO_SECRET_REF,
        signingSecretRef: BYO_SIGNING_REF,
      });

      expect(creds).toEqual({ clientId: BYO_CLIENT_ID, clientSecret: BYO_CLIENT_SECRET });
      expect(resolveSecret).toHaveBeenCalledTimes(1);
      expect(resolveSecret).toHaveBeenCalledWith(ORG_ID, BYO_SECRET_REF);
      expect(creds?.clientSecret).not.toBe(PLATFORM_CLIENT_SECRET);
    });

    it('returns null for a BYO id without a secret ref and does not fall through to env', async () => {
      withEnv({
        ...defaultAppEnv(),
        OAUTH_CLIENT_SECRET__SLACK: LEGACY_CLIENT_SECRET,
      });
      const resolveSecret = makeResolver({ [BYO_SECRET_REF]: BYO_CLIENT_SECRET });

      const creds = await resolveClientCreds(resolveSecret, ORG_ID, connectorKey, ALLOW_OVERRIDE, {
        slackAppSource: 'byo',
        clientId: BYO_CLIENT_ID,
      });

      expect(creds).toBeNull();
      expect(resolveSecret).not.toHaveBeenCalled();
    });

    it('returns null when a BYO secret ref has a blank client id', async () => {
      withEnv(defaultAppEnv());
      const resolveSecret = makeResolver({ [BYO_SECRET_REF]: BYO_CLIENT_SECRET });

      const blankId = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        { slackAppSource: 'byo', clientId: '   ', clientSecretRef: BYO_SECRET_REF },
      );
      const absentId = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        { slackAppSource: 'byo', clientSecretRef: BYO_SECRET_REF },
      );

      expect(blankId).toBeNull();
      expect(absentId).toBeNull();
      expect(resolveSecret).not.toHaveBeenCalled();
    });

    it('returns null when the BYO secret reference does not resolve', async () => {
      withEnv(defaultAppEnv());

      const creds = await resolveClientCreds(
        makeResolver({}),
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        { slackAppSource: 'byo', clientId: BYO_CLIENT_ID, clientSecretRef: BYO_SECRET_REF },
      );

      expect(creds).toBeNull();
    });

    it('never picks up platform client ids for a BYO source', async () => {
      withEnv({
        ...defaultAppEnv(),
        OAUTH_CLIENT_ID__SLACK: LEGACY_CLIENT_ID,
        OAUTH_CLIENT_SECRET__SLACK: LEGACY_CLIENT_SECRET,
      });
      const resolveSecret = makeResolver({ [BYO_SECRET_REF]: BYO_CLIENT_SECRET });

      const idFromPlatform = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        { slackAppSource: 'byo', clientSecretRef: BYO_SECRET_REF },
      );
      const secretFromPlatform = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        { slackAppSource: 'byo', clientId: BYO_CLIENT_ID },
      );

      expect(idFromPlatform).toBeNull();
      expect(secretFromPlatform).toBeNull();
    });

    it('resolves the default app tuple and ignores stale BYO override halves', async () => {
      withEnv(defaultAppEnv());
      const resolveSecret = makeResolver({ 'secret-ref-stale': 'stale-fixture-secret' });
      const staleOverride = {
        slackAppSource: 'headways',
        clientId: 'stale-fixture-client-id',
        clientSecretRef: 'secret-ref-stale',
      };

      const explicit = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        staleOverride,
      );
      const implicit = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        { clientId: 'stale-fixture-client-id', clientSecretRef: 'secret-ref-stale' },
      );

      expect(explicit).toEqual({
        clientId: PLATFORM_CLIENT_ID,
        clientSecret: PLATFORM_CLIENT_SECRET,
      });
      expect(implicit).toEqual({
        clientId: PLATFORM_CLIENT_ID,
        clientSecret: PLATFORM_CLIENT_SECRET,
      });
      expect(resolveSecret).not.toHaveBeenCalled();
    });

    it('returns null for a partial default tuple instead of using defaultClientId', async () => {
      withEnv({
        SLACK_MESSAGING_CLIENT_ID: PLATFORM_CLIENT_ID,
        OAUTH_CLIENT_SECRET__SLACK: LEGACY_CLIENT_SECRET,
      });

      const creds = await resolveClientCreds(
        makeResolver({}),
        ORG_ID,
        connectorKey,
        { defaultClientId: 'legacy-fixture-default-client-id', allowClientIdOverride: true },
        { slackAppSource: 'headways' },
      );

      expect(creds).toBeNull();
    });

    it('returns null when a mixed legacy default tuple is present', async () => {
      withEnv({
        ...defaultAppEnv(),
        OAUTH_CLIENT_ID__SLACK: LEGACY_CLIENT_ID,
      });
      const mixedId = await resolveClientCreds(
        makeResolver({}),
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        { slackAppSource: 'headways' },
      );

      withEnv({
        ...defaultAppEnv(),
        OAUTH_CLIENT_SECRET__SLACK: LEGACY_CLIENT_SECRET,
      });
      const mixedSecret = await resolveClientCreds(
        makeResolver({}),
        ORG_ID,
        connectorKey,
        ALLOW_OVERRIDE,
        undefined,
      );

      expect(mixedId).toBeNull();
      expect(mixedSecret).toBeNull();
    });

    it('fails closed when a BYO source is ignored by allowClientIdOverride=false', async () => {
      withEnv(defaultAppEnv());
      const resolveSecret = makeResolver({ [BYO_SECRET_REF]: BYO_CLIENT_SECRET });

      const byoIgnored = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        DENY_OVERRIDE,
        { slackAppSource: 'byo', clientId: BYO_CLIENT_ID, clientSecretRef: BYO_SECRET_REF },
      );
      const defaultStillAllowed = await resolveClientCreds(
        resolveSecret,
        ORG_ID,
        connectorKey,
        DENY_OVERRIDE,
        { slackAppSource: 'headways' },
      );

      expect(byoIgnored).toBeNull();
      expect(defaultStillAllowed).toEqual({
        clientId: PLATFORM_CLIENT_ID,
        clientSecret: PLATFORM_CLIENT_SECRET,
      });
      expect(resolveSecret).not.toHaveBeenCalled();
    });
  });
}

describe('resolveClientCreds non-Slack behaviour', () => {
  it('still honours an override client id with the platform secret', async () => {
    withEnv({ OAUTH_CLIENT_SECRET__NOTION: 'notion-fixture-platform-secret' });

    const creds = await resolveClientCreds(
      makeResolver({}),
      ORG_ID,
      'notion',
      { defaultClientId: 'notion-fixture-default-id', allowClientIdOverride: true },
      { clientId: 'notion-fixture-override-id' },
    );

    expect(creds).toEqual({
      clientId: 'notion-fixture-override-id',
      clientSecret: 'notion-fixture-platform-secret',
    });
  });

  it('keeps independent env/default resolution and null results unchanged', async () => {
    withEnv({
      OAUTH_CLIENT_ID__NOTION: 'notion-fixture-env-id',
      OAUTH_CLIENT_SECRET__NOTION: 'notion-fixture-env-secret',
    });
    const fromEnv = await resolveClientCreds(
      makeResolver({}),
      ORG_ID,
      'notion',
      { defaultClientId: null, allowClientIdOverride: false },
      undefined,
    );

    withEnv({ OAUTH_CLIENT_SECRET__NOTION: 'notion-fixture-env-secret' });
    const fromDefault = await resolveClientCreds(
      makeResolver({}),
      ORG_ID,
      'notion',
      { defaultClientId: 'notion-fixture-default-id', allowClientIdOverride: false },
      undefined,
    );

    withEnv({ OAUTH_CLIENT_ID__NOTION: 'notion-fixture-env-id' });
    const missingSecret = await resolveClientCreds(
      makeResolver({}),
      ORG_ID,
      'notion',
      { defaultClientId: null, allowClientIdOverride: false },
      undefined,
    );

    expect(fromEnv).toEqual({
      clientId: 'notion-fixture-env-id',
      clientSecret: 'notion-fixture-env-secret',
    });
    expect(fromDefault).toEqual({
      clientId: 'notion-fixture-default-id',
      clientSecret: 'notion-fixture-env-secret',
    });
    expect(missingSecret).toBeNull();
  });
});
