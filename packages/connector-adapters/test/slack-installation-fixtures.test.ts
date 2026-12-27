import { describe, expect, it } from 'vitest';
import {
  slackFixtureBotScopes,
  slackFixtureIdentity,
  slackFixtureSecrets,
  slackInstallationFixtures,
} from './fixtures/slack-installation.js';

const credentialKeys = new Set([
  'access_token',
  'refresh_token',
  'botToken',
  'userToken',
  'refreshToken',
  'signingSecret',
  'clientSecret',
  'code',
]);

function credentialValues(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, nested]) => {
    if (credentialKeys.has(key)) {
      expect(typeof nested).toBe('string');
      return [String(nested)];
    }
    return credentialValues(nested);
  });
}

describe('sanitized Slack installation fixtures', () => {
  it('uses explicit fixture-only markers for every credential-like value', () => {
    const values = credentialValues({ secrets: slackFixtureSecrets, slackInstallationFixtures });
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(value).toContain('headways-fixture-only-');
  });

  it('keeps bot and nested personal identities, tokens and grants distinguishable', () => {
    const bot = slackInstallationFixtures.oauthBot;
    expect(bot.access_token).toBe(slackFixtureSecrets.botToken);
    expect(bot.authed_user.access_token).toBe(slackFixtureSecrets.userToken);
    expect(bot.access_token).not.toBe(bot.authed_user.access_token);
    expect(bot.bot_user_id).not.toBe(bot.authed_user.id);
    expect(bot.scope.split(',')).toEqual(slackFixtureBotScopes);
    expect(bot.authed_user.scope).not.toBe(bot.scope);
    expect(bot.scope.split(',')).not.toContain('groups:read');
    expect(bot.scope.split(',')).not.toContain('users:read');
  });

  it('does not invent app evidence in auth.test or grants in accepted-scope headers', () => {
    const fixtures = slackInstallationFixtures;
    expect(fixtures.authTestBotWithoutAppId).not.toHaveProperty('app_id');
    expect(fixtures.botsInfo.bot.app_id).toBe(slackFixtureIdentity.appId);
    expect(fixtures.botsInfoWrongApp.bot.app_id).not.toBe(slackFixtureIdentity.appId);
    expect(fixtures.manualScopeHeaders['x-oauth-scopes'].split(',')).not.toContain('groups:read');
    expect(fixtures.manualScopeHeaders['x-accepted-oauth-scopes']).toBe('groups:read');
    expect(fixtures.missingScopeHeaders).not.toHaveProperty('x-oauth-scopes');
  });

  it('represents a challenge before any installation or workspace is known', () => {
    expect(slackInstallationFixtures.urlVerification).toEqual({
      type: 'url_verification',
      challenge: 'headways-fixture-only-challenge',
    });
  });

  it('retains rotating-token and enterprise evidence so validators can reject explicitly', () => {
    expect(slackInstallationFixtures.oauthRotatingBot.refresh_token).toBe(
      slackFixtureSecrets.refreshToken,
    );
    expect(slackInstallationFixtures.oauthRotatingBot.expires_in).toBeGreaterThan(0);
    expect(slackInstallationFixtures.oauthEnterprise.team).toBeNull();
    expect(slackInstallationFixtures.oauthEnterprise.is_enterprise_install).toBe(true);
  });

  it('represents rate limiting and uncertain submission without a fabricated outcome', () => {
    expect(slackInstallationFixtures.rateLimited).toMatchObject({
      status: 429,
      headers: { 'retry-after': '2' },
    });
    expect(slackInstallationFixtures.ambiguousTransport.providerOutcomeKnown).toBe(false);
    expect(slackInstallationFixtures.ambiguousTransport).not.toHaveProperty('access_token');
    expect(slackInstallationFixtures.ambiguousTransport).not.toHaveProperty('posted');
  });
});
