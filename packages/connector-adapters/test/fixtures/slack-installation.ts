export const slackFixtureIdentity = {
  appId: 'A000000001',
  otherAppId: 'A000000002',
  workspaceId: 'T000000001',
  botId: 'B000000001',
  botUserId: 'U000000001',
  personalUserId: 'U000000002',
} as const;

export const slackFixtureSecrets = {
  botToken: 'xoxb-headways-fixture-only-not-a-real-token',
  userToken: 'xoxp-headways-fixture-only-not-a-real-token',
  refreshToken: 'xoxe-headways-fixture-only-not-a-real-token',
  signingSecret: 'headways-fixture-only-signing-secret',
  clientSecret: 'headways-fixture-only-client-secret',
  code: 'headways-fixture-only-authorization-code',
} as const;

export const slackFixtureBotScopes = ['app_mentions:read', 'chat:write', 'channels:read'] as const;

const oauthBot = {
  ok: true,
  token_type: 'bot',
  access_token: slackFixtureSecrets.botToken,
  app_id: slackFixtureIdentity.appId,
  bot_user_id: slackFixtureIdentity.botUserId,
  team: { id: slackFixtureIdentity.workspaceId, name: 'Fixture workspace' },
  scope: slackFixtureBotScopes.join(','),
  is_enterprise_install: false,
  enterprise: null,
  authed_user: {
    id: slackFixtureIdentity.personalUserId,
    token_type: 'user',
    access_token: slackFixtureSecrets.userToken,
    scope: 'channels:history,users:read',
  },
} as const;

const botIdentity = {
  ok: true,
  bot: {
    id: slackFixtureIdentity.botId,
    user_id: slackFixtureIdentity.botUserId,
    app_id: slackFixtureIdentity.appId,
    name: 'Fixture bot',
  },
} as const;

export const slackInstallationFixtures = {
  oauthBot,
  oauthPersonal: {
    ok: true,
    app_id: slackFixtureIdentity.appId,
    team: { id: slackFixtureIdentity.workspaceId },
    authed_user: oauthBot.authed_user,
  },
  oauthDenied: { ok: false, error: 'access_denied' },
  oauthRotatingBot: {
    ...oauthBot,
    refresh_token: slackFixtureSecrets.refreshToken,
    expires_in: 43_200,
  },
  oauthEnterprise: {
    ...oauthBot,
    team: null,
    is_enterprise_install: true,
    enterprise: { id: 'E000000001' },
  },
  authTestBotWithoutAppId: {
    ok: true,
    team_id: slackFixtureIdentity.workspaceId,
    user_id: slackFixtureIdentity.botUserId,
    bot_id: slackFixtureIdentity.botId,
    url: 'https://fixture-workspace.invalid/',
  },
  authTestUser: {
    ok: true,
    team_id: slackFixtureIdentity.workspaceId,
    user_id: slackFixtureIdentity.personalUserId,
  },
  botsInfo: botIdentity,
  botsInfoWrongApp: {
    ...botIdentity,
    bot: { ...botIdentity.bot, app_id: slackFixtureIdentity.otherAppId },
  },
  manualScopeHeaders: {
    'x-oauth-scopes': [...slackFixtureBotScopes, 'users:read'].join(','),
    'x-accepted-oauth-scopes': 'groups:read',
  },
  missingScopeHeaders: { 'x-accepted-oauth-scopes': 'users:read,groups:read' },
  missingScope: {
    status: 200,
    body: { ok: false, error: 'missing_scope', needed: 'groups:read', provided: 'channels:read' },
  },
  urlVerification: {
    type: 'url_verification',
    challenge: 'headways-fixture-only-challenge',
  },
  mention: {
    type: 'event_callback',
    api_app_id: slackFixtureIdentity.appId,
    team_id: slackFixtureIdentity.workspaceId,
    event_id: 'Ev000000001',
    event: {
      type: 'app_mention',
      user: slackFixtureIdentity.personalUserId,
      channel: 'C000000001',
      ts: '1793923200.000001',
      text: '<@U000000001> headways-fixture-only-message',
    },
  },
  rateLimited: {
    status: 429,
    headers: { 'retry-after': '2' },
    body: { ok: false, error: 'ratelimited' },
  },
  ambiguousTransport: {
    kind: 'timeout_after_submission',
    providerOutcomeKnown: false,
    diagnostic: 'headways-fixture-only-transport-timeout',
  },
} as const;
