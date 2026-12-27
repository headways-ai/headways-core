import { describe, expect, it } from 'vitest';
import { parseSlackOrgInstallation, parseSlackPersonalIdentity } from './slack-install.js';

const orgBody = {
  ok: true,
  access_token: 'xoxb-bot-token',
  token_type: 'bot',
  scope: 'app_mentions:read,chat:write,channels:read',
  bot_user_id: 'U-BOT',
  app_id: 'A-1',
  team: { id: 'T-1', name: 'Acme' },
  authed_user: { id: 'U-ADMIN', token: 'xoxp-admin-token' },
};

describe('org installation parsing', () => {
  it('returns the bot credential and workspace/app identity', () => {
    const result = parseSlackOrgInstallation(JSON.stringify(orgBody));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      botToken: 'xoxb-bot-token',
      botUserId: 'U-BOT',
      appId: 'A-1',
      workspaceId: 'T-1',
      workspaceName: 'Acme',
      scopes: ['app_mentions:read', 'chat:write', 'channels:read'],
      installerUserId: 'U-ADMIN',
    });
    // The installer's personal token is never part of the installation.
    expect(JSON.stringify(result)).not.toContain('xoxp-admin-token');
  });

  it('rejects ok:false, a user token and missing identity', () => {
    expect(
      parseSlackOrgInstallation(JSON.stringify({ ok: false, error: 'access_denied' })),
    ).toEqual({
      ok: false,
      reason: 'oauth_error',
    });
    expect(
      parseSlackOrgInstallation(JSON.stringify({ ...orgBody, access_token: 'xoxp-user-token' })),
    ).toEqual({ ok: false, reason: 'wrong_token_kind' });
    expect(parseSlackOrgInstallation(JSON.stringify({ ...orgBody, team: undefined }))).toEqual({
      ok: false,
      reason: 'missing_identity',
    });
    expect(parseSlackOrgInstallation('<html>')).toEqual({
      ok: false,
      reason: 'unparseable_response',
    });
  });

  it('enforces expected app and workspace claims', () => {
    expect(parseSlackOrgInstallation(JSON.stringify(orgBody), { appId: 'A-OTHER' })).toEqual({
      ok: false,
      reason: 'app_mismatch',
    });
    expect(parseSlackOrgInstallation(JSON.stringify(orgBody), { workspaceId: 'T-OTHER' })).toEqual({
      ok: false,
      reason: 'workspace_mismatch',
    });
    expect(
      parseSlackOrgInstallation(JSON.stringify(orgBody), { appId: 'A-1', workspaceId: 'T-1' }).ok,
    ).toBe(true);
  });
});

describe('personal identity parsing', () => {
  const personalBody = {
    ok: true,
    team: { id: 'T-1' },
    authed_user: { id: 'U-1', access_token: 'xoxp-user-token', scope: 'identity.basic' },
  };

  it('keeps the workspace-qualified user identity', () => {
    expect(parseSlackPersonalIdentity(JSON.stringify(personalBody))).toEqual({
      ok: true,
      value: {
        userToken: 'xoxp-user-token',
        workspaceId: 'T-1',
        externalUserId: 'U-1',
        scopes: ['identity.basic'],
      },
    });
  });

  it('rejects a bot token where a personal link is expected', () => {
    expect(
      parseSlackPersonalIdentity(
        JSON.stringify({ ...personalBody, authed_user: { id: 'U-1', access_token: 'xoxb-bot' } }),
      ),
    ).toEqual({ ok: false, reason: 'wrong_token_kind' });
  });

  it('enforces the expected workspace', () => {
    expect(
      parseSlackPersonalIdentity(JSON.stringify(personalBody), { workspaceId: 'T-OTHER' }),
    ).toEqual({ ok: false, reason: 'workspace_mismatch' });
  });
});
