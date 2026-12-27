/**
 * Slack OAuth v2 installation parsing.
 *
 * The org installation and a personal sender link are different credentials:
 * an org installation must yield the *bot* token plus workspace/app identity,
 * while a personal link keeps its user token for that person only. Mixing them
 * would let an org connection act as the admin who installed it.
 */

export type SlackOrgInstallation = {
  botToken: string;
  botUserId: string | null;
  appId: string;
  workspaceId: string;
  workspaceName: string | null;
  scopes: string[];
  /** Admin who authorized the install; never their user token. */
  installerUserId: string | null;
};

export type SlackPersonalIdentity = {
  userToken: string;
  workspaceId: string;
  externalUserId: string;
  scopes: string[];
};

export type SlackOAuthFailure =
  | 'unparseable_response'
  | 'oauth_error'
  | 'wrong_token_kind'
  | 'app_mismatch'
  | 'workspace_mismatch'
  | 'missing_identity';

export type SlackOAuthResult<T> = { ok: true; value: T } | { ok: false; reason: SlackOAuthFailure };

type RawSlackOAuth = {
  ok?: unknown;
  error?: unknown;
  access_token?: unknown;
  scope?: unknown;
  bot_user_id?: unknown;
  app_id?: unknown;
  team?: unknown;
  authed_user?: unknown;
};

function parseBody(body: string): RawSlackOAuth | null {
  try {
    const raw: unknown = JSON.parse(body);
    return raw !== null && typeof raw === 'object' ? (raw as RawSlackOAuth) : null;
  } catch {
    return null;
  }
}

function scopes(value: unknown): string[] {
  return typeof value === 'string'
    ? value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

/** Parse an organization installation; a user token here is a hard error. */
export function parseSlackOrgInstallation(
  body: string,
  expected: { appId?: string; workspaceId?: string } = {},
): SlackOAuthResult<SlackOrgInstallation> {
  const parsed = parseBody(body);
  if (!parsed) return { ok: false, reason: 'unparseable_response' };
  if (parsed.ok !== true) return { ok: false, reason: 'oauth_error' };

  const botToken = parsed.access_token;
  if (typeof botToken !== 'string' || !botToken.startsWith('xoxb-')) {
    return { ok: false, reason: 'wrong_token_kind' };
  }
  const team = (parsed.team ?? {}) as { id?: unknown; name?: unknown };
  if (typeof team.id !== 'string' || team.id.length === 0) {
    return { ok: false, reason: 'missing_identity' };
  }
  if (typeof parsed.app_id !== 'string' || parsed.app_id.length === 0) {
    return { ok: false, reason: 'missing_identity' };
  }
  if (expected.appId && parsed.app_id !== expected.appId) {
    return { ok: false, reason: 'app_mismatch' };
  }
  if (expected.workspaceId && team.id !== expected.workspaceId) {
    return { ok: false, reason: 'workspace_mismatch' };
  }

  const authedUser = (parsed.authed_user ?? {}) as { id?: unknown };
  return {
    ok: true,
    value: {
      botToken,
      botUserId: typeof parsed.bot_user_id === 'string' ? parsed.bot_user_id : null,
      appId: parsed.app_id,
      workspaceId: team.id,
      workspaceName: typeof team.name === 'string' ? team.name : null,
      scopes: scopes(parsed.scope),
      installerUserId: typeof authedUser.id === 'string' ? authedUser.id : null,
    },
  };
}

/**
 * Parse a personal Slack link. It must carry the *user* token and the exact
 * workspace/user identity; an org bot token is rejected so the two credential
 * kinds cannot be confused.
 */
export function parseSlackPersonalIdentity(
  body: string,
  expected: { workspaceId?: string } = {},
): SlackOAuthResult<SlackPersonalIdentity> {
  const parsed = parseBody(body);
  if (!parsed) return { ok: false, reason: 'unparseable_response' };
  if (parsed.ok !== true) return { ok: false, reason: 'oauth_error' };

  const authedUser = (parsed.authed_user ?? {}) as {
    id?: unknown;
    access_token?: unknown;
    scope?: unknown;
  };
  const userToken = authedUser.access_token;
  if (typeof userToken !== 'string' || !userToken.startsWith('xoxp-')) {
    return { ok: false, reason: 'wrong_token_kind' };
  }
  const team = (parsed.team ?? {}) as { id?: unknown };
  if (typeof team.id !== 'string' || typeof authedUser.id !== 'string') {
    return { ok: false, reason: 'missing_identity' };
  }
  if (expected.workspaceId && team.id !== expected.workspaceId) {
    return { ok: false, reason: 'workspace_mismatch' };
  }
  return {
    ok: true,
    value: {
      userToken,
      workspaceId: team.id,
      externalUserId: authedUser.id,
      scopes: scopes(authedUser.scope ?? parsed.scope),
    },
  };
}
