import { describe, expect, it } from 'vitest';
import {
  slackFixtureBotScopes,
  slackFixtureIdentity,
  slackFixtureSecrets,
  slackInstallationFixtures,
} from './fixtures/slack-installation.js';
import { validateSlackManualBot } from '../src/slack-manual-install.js';

type FakeSpec =
  | { kind: 'response'; status?: number; headers?: Record<string, string>; body: unknown }
  | { kind: 'throw' };

function slackFetch(plan: { authTest?: FakeSpec; botsInfo?: FakeSpec }) {
  const calls: { api: string; body: string }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const api = new URL(String(input)).pathname.replace('/api/', '');
    calls.push({ api, body: String(init?.body ?? '') });
    const spec =
      api === 'auth.test' ? plan.authTest : api === 'bots.info' ? plan.botsInfo : undefined;
    if (!spec) throw new Error(`unexpected ${api}`);
    if (spec.kind === 'throw') throw new Error('fixture transport failure');
    return new Response(typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body), {
      status: spec.status ?? 200,
      headers: spec.headers,
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function headers(overrides: Record<string, string> = {}) {
  return { ...slackInstallationFixtures.manualScopeHeaders, ...overrides };
}

function validate(plan: Parameters<typeof slackFetch>[0], overrides: Record<string, unknown> = {}) {
  const fake = slackFetch(plan);
  return {
    ...fake,
    result: validateSlackManualBot({
      botToken: slackFixtureSecrets.botToken,
      expectedAppId: slackFixtureIdentity.appId,
      fetch: fake.fetchImpl,
      ...overrides,
    }),
  };
}

const authTestOk: FakeSpec = {
  kind: 'response',
  headers: headers(),
  body: slackInstallationFixtures.authTestBotWithoutAppId,
};

const botsInfoOk: FakeSpec = { kind: 'response', body: slackInstallationFixtures.botsInfo };

describe('validateSlackManualBot', () => {
  it('proves app identity through bots.info when auth.test omits app_id', async () => {
    const { result, calls } = validate({ authTest: authTestOk, botsInfo: botsInfoOk });
    const validation = await result;

    expect(validation).toEqual({
      ok: true,
      identity: {
        appId: slackFixtureIdentity.appId,
        workspaceId: slackFixtureIdentity.workspaceId,
        workspaceName: null,
        botId: slackFixtureIdentity.botId,
        botUserId: slackFixtureIdentity.botUserId,
        grantedScopes: ['app_mentions:read', 'chat:write', 'channels:read', 'users:read'],
      },
    });
    expect(calls.map((call) => call.api)).toEqual(['auth.test', 'bots.info']);
    expect(calls[1]!.body).toBe(`bot=${slackFixtureIdentity.botId}`);
  });

  it('takes grants only from x-oauth-scopes, never from x-accepted-oauth-scopes', async () => {
    const { result } = validate({ authTest: authTestOk, botsInfo: botsInfoOk });
    const validation = await result;
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.identity.grantedScopes).not.toContain('groups:read');
    expect(validation.identity.grantedScopes).toContain('users:read');
  });

  it('never returns the token in any field', async () => {
    const { result } = validate({ authTest: authTestOk, botsInfo: botsInfoOk });
    const validation = await result;
    expect(JSON.stringify(validation)).not.toContain(slackFixtureSecrets.botToken);
    expect(JSON.stringify(validation)).not.toContain('xoxb-');
  });

  it('reports APP_MISMATCH when bots.info names a different app', async () => {
    const { result } = validate({
      authTest: authTestOk,
      botsInfo: { kind: 'response', body: slackInstallationFixtures.botsInfoWrongApp },
    });
    expect(await result).toEqual({ ok: false, reason: 'APP_MISMATCH' });
  });

  it('reports APP_IDENTITY_UNVERIFIABLE when users:read is missing and does not call bots.info', async () => {
    const { result, calls } = validate({
      authTest: {
        kind: 'response',
        headers: { 'x-oauth-scopes': slackFixtureBotScopes.join(',') },
        body: slackInstallationFixtures.authTestBotWithoutAppId,
      },
      botsInfo: botsInfoOk,
    });
    expect(await result).toEqual({ ok: false, reason: 'APP_IDENTITY_UNVERIFIABLE' });
    expect(calls.map((call) => call.api)).toEqual(['auth.test']);
  });

  it('fails closed with MISSING_SCOPES when the grants header is absent', async () => {
    const { result, calls } = validate({
      authTest: {
        kind: 'response',
        headers: slackInstallationFixtures.missingScopeHeaders,
        body: slackInstallationFixtures.authTestBotWithoutAppId,
      },
      botsInfo: botsInfoOk,
    });
    expect(await result).toEqual({ ok: false, reason: 'MISSING_SCOPES' });
    expect(calls.map((call) => call.api)).toEqual(['auth.test']);
  });

  it('fails closed with MISSING_SCOPES when the grants header is malformed', async () => {
    const { result } = validate({
      authTest: {
        kind: 'response',
        headers: { 'x-oauth-scopes': 'users:read, not a scope!, ' },
        body: slackInstallationFixtures.authTestBotWithoutAppId,
      },
      botsInfo: botsInfoOk,
    });
    expect(await result).toEqual({ ok: false, reason: 'MISSING_SCOPES' });
  });

  it('rejects an xoxp user token as an unsupported installation context', async () => {
    const { result, calls } = validate(
      { authTest: authTestOk, botsInfo: botsInfoOk },
      { botToken: slackFixtureSecrets.userToken },
    );
    expect(await result).toEqual({ ok: false, reason: 'UNSUPPORTED_INSTALLATION_CONTEXT' });
    expect(calls).toHaveLength(0);
  });

  it('rejects rotating tokens by shape and by explicit refresh evidence', async () => {
    const shaped = validate(
      { authTest: authTestOk, botsInfo: botsInfoOk },
      { botToken: slackFixtureSecrets.refreshToken },
    );
    expect(await shaped.result).toEqual({ ok: false, reason: 'UNSUPPORTED_TOKEN_ROTATION' });
    expect(shaped.calls).toHaveLength(0);

    const evidenced = validate({
      authTest: {
        kind: 'response',
        headers: headers(),
        body: slackInstallationFixtures.oauthRotatingBot,
      },
      botsInfo: botsInfoOk,
    });
    expect(await evidenced.result).toEqual({ ok: false, reason: 'UNSUPPORTED_TOKEN_ROTATION' });
  });

  it('rejects enterprise-wide or teamless contexts explicitly', async () => {
    const { result } = validate({
      authTest: {
        kind: 'response',
        headers: headers(),
        body: { ...slackInstallationFixtures.oauthEnterprise, team_id: null },
      },
      botsInfo: botsInfoOk,
    });
    expect(await result).toEqual({ ok: false, reason: 'UNSUPPORTED_INSTALLATION_CONTEXT' });
  });

  it('rejects a different pinned workspace', async () => {
    const { result } = validate(
      { authTest: authTestOk, botsInfo: botsInfoOk },
      { expectedWorkspaceId: 'T-OTHER-WORKSPACE' },
    );
    expect(await result).toEqual({ ok: false, reason: 'WORKSPACE_MISMATCH' });
  });

  it('rejects a token that is not a bot identity despite auth.test succeeding', async () => {
    const { result, calls } = validate(
      {
        authTest: {
          kind: 'response',
          headers: headers(),
          body: slackInstallationFixtures.authTestUser,
        },
        botsInfo: botsInfoOk,
      },
      { botToken: 'xoxb-fixture-token-shaped-but-no-bot-id' },
    );
    expect(await result).toEqual({ ok: false, reason: 'INVALID_BOT_TOKEN' });
    expect(calls.map((call) => call.api)).toEqual(['auth.test']);
  });

  it('maps auth.test ok:false to INVALID_BOT_TOKEN without retrying', async () => {
    const { result, calls } = validate({
      authTest: {
        kind: 'response',
        headers: headers(),
        body: { ok: false, error: 'invalid_auth' },
      },
      botsInfo: botsInfoOk,
    });
    expect(await result).toEqual({ ok: false, reason: 'INVALID_BOT_TOKEN' });
    expect(calls).toHaveLength(1);
  });

  it('maps provider 5xx and transport failures to PROVIDER_UNAVAILABLE without retrying', async () => {
    const serverError = validate({
      authTest: {
        kind: 'response',
        status: 503,
        body: { ok: false, error: 'service_unavailable' },
      },
      botsInfo: botsInfoOk,
    });
    expect(await serverError.result).toEqual({ ok: false, reason: 'PROVIDER_UNAVAILABLE' });
    expect(serverError.calls).toHaveLength(1);

    const transport = validate({ authTest: { kind: 'throw' }, botsInfo: botsInfoOk });
    expect(await transport.result).toEqual({ ok: false, reason: 'PROVIDER_UNAVAILABLE' });
    expect(transport.calls).toHaveLength(1);

    const infoDown = validate({
      authTest: authTestOk,
      botsInfo: { kind: 'response', status: 500, body: { ok: false, error: 'fatal_error' } },
    });
    expect(await infoDown.result).toEqual({ ok: false, reason: 'PROVIDER_UNAVAILABLE' });
  });

  it('maps bots.info missing_scope and inconsistent identity to APP_IDENTITY_UNVERIFIABLE', async () => {
    const denied = validate({
      authTest: authTestOk,
      botsInfo: {
        kind: 'response',
        headers: headers(),
        body: { ok: false, error: 'missing_scope', needed: 'users:read' },
      },
    });
    expect(await denied.result).toEqual({ ok: false, reason: 'APP_IDENTITY_UNVERIFIABLE' });

    const inconsistent = validate({
      authTest: authTestOk,
      botsInfo: {
        kind: 'response',
        body: {
          ...slackInstallationFixtures.botsInfo,
          bot: { ...slackInstallationFixtures.botsInfo.bot, user_id: 'U-OTHER' },
        },
      },
    });
    expect(await inconsistent.result).toEqual({ ok: false, reason: 'APP_IDENTITY_UNVERIFIABLE' });
  });

  it('requires a pinned app id rather than trusting the caller', async () => {
    const { result, calls } = validate(
      { authTest: authTestOk, botsInfo: botsInfoOk },
      { expectedAppId: '' },
    );
    expect(await result).toEqual({ ok: false, reason: 'APP_IDENTITY_UNVERIFIABLE' });
    expect(calls).toHaveLength(0);
  });
});
