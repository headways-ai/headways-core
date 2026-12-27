/**
 * Manual Slack bot validation.
 *
 * A pasted bot token is not an installation. Only the provider can say which
 * app that token belongs to and which permissions were actually granted, so
 * both facts are proven with the same token: `auth.test` for the token's
 * identity and `bots.info` for its app. A caller-supplied app id or a token
 * prefix is never enough.
 */
import { SLACK_SCOPE_PATTERN } from '@headways/workspace-types';

export type SlackManualFailure =
  | 'INVALID_BOT_TOKEN'
  | 'APP_MISMATCH'
  | 'WORKSPACE_MISMATCH'
  | 'MISSING_SCOPES'
  | 'APP_IDENTITY_UNVERIFIABLE'
  | 'UNSUPPORTED_TOKEN_ROTATION'
  | 'UNSUPPORTED_INSTALLATION_CONTEXT'
  | 'PROVIDER_UNAVAILABLE';

export type SlackManualBotIdentity = {
  appId: string;
  workspaceId: string;
  workspaceName: string | null;
  botId: string;
  botUserId: string;
  grantedScopes: string[];
};

export type SlackManualValidation =
  | { ok: true; identity: SlackManualBotIdentity }
  | { ok: false; reason: SlackManualFailure };

const SLACK_API_ORIGIN = 'https://slack.com/api';

const USERS_READ = 'users:read';

function fail(reason: SlackManualFailure): SlackManualValidation {
  return { ok: false, reason };
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Rotation tokens are recognizable by shape and are not supported in v1. */
function tokenShapeFailure(token: string): SlackManualFailure | null {
  if (token.startsWith('xoxe')) return 'UNSUPPORTED_TOKEN_ROTATION';
  if (token.startsWith('xoxp-')) return 'UNSUPPORTED_INSTALLATION_CONTEXT';
  return token.startsWith('xoxb-') ? null : 'INVALID_BOT_TOKEN';
}

/** Grants come only from `x-oauth-scopes`; a missing or malformed list is no evidence. */
function parseGrantedScopes(header: string | null): string[] | null {
  if (header === null) return null;
  const scopes = header
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);
  if (scopes.length === 0) return null;
  return scopes.every((scope) => SLACK_SCOPE_PATTERN.test(scope)) ? scopes : null;
}

type SlackApiCall =
  | { ok: true; body: Record<string, unknown>; scopesHeader: string | null }
  | { ok: false };

async function callSlack(
  fetchImpl: typeof fetch,
  api: string,
  token: string,
  form: Record<string, string>,
): Promise<SlackApiCall> {
  let response: Response;
  try {
    response = await fetchImpl(`${SLACK_API_ORIGIN}/${api}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(form).toString(),
    });
  } catch {
    return { ok: false };
  }
  if (!response.ok) return { ok: false };
  let body: unknown;
  try {
    body = JSON.parse(await response.text());
  } catch {
    return { ok: false };
  }
  if (!body || typeof body !== 'object') return { ok: false };
  return {
    ok: true,
    body: body as Record<string, unknown>,
    scopesHeader: response.headers.get('x-oauth-scopes'),
  };
}

/** Explicit refresh/expiry evidence means this token has a lifecycle v1 lacks. */
function hasRotationEvidence(body: Record<string, unknown>): boolean {
  return (
    nonEmpty(body.refresh_token) !== null ||
    typeof body.expires_in === 'number' ||
    body.token_type === 'rotating'
  );
}

/**
 * Validate a manually supplied bot token. Exactly one identity check and one
 * app check are made: a transport failure is not retried, because a token check
 * that might have succeeded would otherwise be replayed blindly.
 */
export async function validateSlackManualBot(input: {
  botToken: string;
  expectedAppId: string;
  expectedWorkspaceId?: string | null;
  fetch: typeof fetch;
}): Promise<SlackManualValidation> {
  const token = input.botToken.trim();
  if (token.length === 0) return fail('INVALID_BOT_TOKEN');
  if (!input.expectedAppId) return fail('APP_IDENTITY_UNVERIFIABLE');
  const shape = tokenShapeFailure(token);
  if (shape) return fail(shape);

  const auth = await callSlack(input.fetch, 'auth.test', token, {});
  // auth.test may legitimately omit app_id; bots.info below is the app proof.
  if (!auth.ok) return fail('PROVIDER_UNAVAILABLE');
  if (auth.body.ok !== true) return fail('INVALID_BOT_TOKEN');
  if (auth.body.is_enterprise_install === true || nonEmpty(auth.body.enterprise_id) !== null) {
    return fail('UNSUPPORTED_INSTALLATION_CONTEXT');
  }
  if (hasRotationEvidence(auth.body)) return fail('UNSUPPORTED_TOKEN_ROTATION');

  const workspaceId = nonEmpty(auth.body.team_id);
  const botUserId = nonEmpty(auth.body.user_id);
  const botId = nonEmpty(auth.body.bot_id);
  if (!workspaceId) return fail('UNSUPPORTED_INSTALLATION_CONTEXT');
  if (!botUserId || !botId) return fail('INVALID_BOT_TOKEN');
  if (input.expectedWorkspaceId && workspaceId !== input.expectedWorkspaceId) {
    return fail('WORKSPACE_MISMATCH');
  }

  const grantedScopes = parseGrantedScopes(auth.scopesHeader);
  if (!grantedScopes) return fail('MISSING_SCOPES');
  // `users:read` is required to read bots.info; it is a setup requirement, never
  // a scope this validator may add to the bot's defaults.
  if (!grantedScopes.includes(USERS_READ)) return fail('APP_IDENTITY_UNVERIFIABLE');

  const info = await callSlack(input.fetch, 'bots.info', token, { bot: botId });
  if (!info.ok) return fail('PROVIDER_UNAVAILABLE');
  if (info.body.ok !== true) {
    const error = nonEmpty(info.body.error);
    return error === 'invalid_auth' || error === 'not_authed' || error === 'token_revoked'
      ? fail('INVALID_BOT_TOKEN')
      : fail('APP_IDENTITY_UNVERIFIABLE');
  }

  const bot = info.body.bot;
  if (!bot || typeof bot !== 'object') return fail('APP_IDENTITY_UNVERIFIABLE');
  const botInfo = bot as Record<string, unknown>;
  if (nonEmpty(botInfo.id) !== botId || nonEmpty(botInfo.user_id) !== botUserId) {
    return fail('APP_IDENTITY_UNVERIFIABLE');
  }
  const appId = nonEmpty(botInfo.app_id);
  if (!appId) return fail('APP_IDENTITY_UNVERIFIABLE');
  if (appId !== input.expectedAppId) return fail('APP_MISMATCH');

  return {
    ok: true,
    identity: {
      appId,
      workspaceId,
      workspaceName: nonEmpty(auth.body.team),
      botId,
      botUserId,
      grantedScopes,
    },
  };
}
