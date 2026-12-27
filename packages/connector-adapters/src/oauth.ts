/**
 * Generic OAuth 2.0 helpers (authorize URL, token exchange, refresh).
 *
 * DB-free by design: callers (the API connect flow) resolve connector config +
 * client credentials and pass them in. The token-exchange response's `scope`
 * field is captured as the GRANTED scope — never assume requested == granted.
 */

export type OAuthTokens = {
  accessToken: string;
  refreshToken?: string;
  /** ISO timestamp, or null when the provider returns no expiry (long-lived bearer). */
  expiresAt: string | null;
  /** Granted scopes parsed from the token response. */
  grantedScopes: string[];
  /** Whether a refresh token was issued ("OAuth ⇒ refresh token" is false). */
  refreshable: boolean;
  /**
   * The provider-side identity of the authorizing principal, when the token
   * response carries it (e.g. Slack's `authed_user.id`). Persisted to
   * `Connection.inSourceIdentity` so per-source authz (Slack approval routing)
   * can map an inbound event back to the connection. Undefined for providers
   * whose token response omits it.
   */
  inSourceIdentity?: string;
  /** Slack workspace id from `team.id`, stored as Connection.externalAccountId. */
  externalAccountId?: string;
  /**
   * Raw OIDC ID token, when the token response carries one (requires the
   * `openid` scope). Undefined for providers that don't issue one. Callers
   * decode its claims themselves (e.g. Microsoft's personal-account check) —
   * this package stays provider-agnostic and does no JWT signature verification.
   */
  idToken?: string;
  /**
   * The provider's instance base URL, when the token response carries one
   * (Salesforce's `instance_url`). The connection stores its host as
   * `instanceKey` so multi-instance connectors address the right org.
   */
  instanceUrl?: string;
};

export type BuildAuthorizeUrlArgs = {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  /** Provider-specific extras, e.g. Google's access_type=offline & prompt=consent. */
  extraParams?: Record<string, string>;
  /** PKCE S256 challenge — adds code_challenge + code_challenge_method. */
  codeChallenge?: string;
  /** Resource indicator — the endpoint the issued token is audience-bound to. */
  resource?: string;
};

/** Build a provider authorize URL (authorization-code flow). */
export function buildAuthorizeUrl(args: BuildAuthorizeUrlArgs): string {
  const url = new URL(args.authorizeUrl);
  const params: Record<string, string> = {
    response_type: 'code',
    client_id: args.clientId,
    redirect_uri: args.redirectUri,
    state: args.state,
    ...(args.scopes.length ? { scope: args.scopes.join(' ') } : {}),
    ...(args.codeChallenge
      ? { code_challenge: args.codeChallenge, code_challenge_method: 'S256' }
      : {}),
    ...(args.resource ? { resource: args.resource } : {}),
    ...args.extraParams,
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url.toString();
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  id_token?: string;
  /** Salesforce returns the org's instance base URL here. */
  instance_url?: string;
  error?: string;
  error_description?: string;
  // Slack `oauth.v2.access` fields (see parseSlackUserTokens).
  ok?: boolean;
  authed_user?: { id?: string; access_token?: string; scope?: string };
  team?: { id?: string };
};

/** How to read tokens out of the exchange response. */
export type TokenShape = 'standard' | 'slack-user';

function parseTokens(body: TokenResponse, nowMs: number): OAuthTokens {
  if (body.error || !body.access_token) {
    throw new Error(
      `OAuth token error: ${body.error ?? 'no access_token'} ${body.error_description ?? ''}`.trim(),
    );
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt:
      typeof body.expires_in === 'number'
        ? new Date(nowMs + body.expires_in * 1000).toISOString()
        : null,
    // Granted scope from the response; empty when the provider omits it.
    grantedScopes: body.scope ? body.scope.split(/[\s,]+/).filter(Boolean) : [],
    refreshable: !!body.refresh_token,
    idToken: body.id_token,
    instanceUrl: body.instance_url,
  };
}

/**
 * Slack `oauth.v2.access` returns HTTP 200 even on failure (`ok: false`), and the
 * act-as-user token is nested under `authed_user`, not at the top level. We take
 * the user token (personal connection acts as the member) and capture
 * `authed_user.id` as the in-source identity. Token rotation is not handled —
 * default Slack apps issue non-expiring user tokens, so there is no refresh.
 */
function parseSlackUserTokens(body: TokenResponse, _nowMs: number): OAuthTokens {
  const u = body.authed_user;
  if (body.ok === false || body.error || !u?.access_token) {
    const why = body.error ?? (body.ok === false ? 'ok=false' : 'no authed_user.access_token');
    throw new Error(`Slack OAuth token error: ${why}`);
  }
  return {
    accessToken: u.access_token,
    expiresAt: null,
    grantedScopes: u.scope ? u.scope.split(/[\s,]+/).filter(Boolean) : [],
    refreshable: false,
    inSourceIdentity: u.id,
    externalAccountId: typeof body.team?.id === 'string' ? body.team.id : undefined,
  };
}

export type ExchangeAuthCodeArgs = {
  tokenUrl: string;
  clientId: string;
  /** Omitted for public clients (remote-MCP DCR often issues no secret; PKCE is the proof). */
  clientSecret?: string;
  code: string;
  redirectUri: string;
  /**
   * How client credentials are presented to the token endpoint. 'body' (default)
   * sends them as `client_id`/`client_secret` form/JSON fields; 'basic' sends an
   * HTTP Basic header and omits them from the body. Notion requires 'basic'.
   */
  clientAuth?: 'body' | 'basic';
  /** Request body encoding. 'form' (default) or 'json'. Notion requires 'json'. */
  bodyFormat?: 'form' | 'json';
  /**
   * How to read tokens out of the response. 'standard' (default) reads the
   * top-level OAuth fields; 'slack-user' reads Slack's nested `authed_user`
   * (act-as-user) token from an `oauth.v2.access` response.
   */
  tokenShape?: TokenShape;
  /** PKCE verifier — must be paired with the challenge passed to buildAuthorizeUrl. */
  codeVerifier?: string;
  /** Resource indicator — must match the authorize-time resource. */
  resource?: string;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Injected for tests; defaults to Date.now(). */
  nowMs?: number;
};

/** Exchange an authorization code for tokens (authorization_code grant). */
export async function exchangeAuthCode(args: ExchangeAuthCodeArgs): Promise<OAuthTokens> {
  const f = args.fetchImpl ?? fetch;
  // Basic auth only when a secret exists; a public (PKCE) client authenticates
  // with the verifier alone and sends just client_id in the body.
  const basic = args.clientAuth === 'basic' && !!args.clientSecret;
  const asJson = args.bodyFormat === 'json';

  const fields: Record<string, string> = {
    grant_type: 'authorization_code',
    code: args.code,
    redirect_uri: args.redirectUri,
    ...(basic
      ? {}
      : {
          client_id: args.clientId,
          ...(args.clientSecret ? { client_secret: args.clientSecret } : {}),
        }),
    ...(args.codeVerifier ? { code_verifier: args.codeVerifier } : {}),
    ...(args.resource ? { resource: args.resource } : {}),
  };

  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': asJson ? 'application/json' : 'application/x-www-form-urlencoded',
  };
  if (basic) {
    const cred = Buffer.from(`${args.clientId}:${args.clientSecret}`).toString('base64');
    headers.authorization = `Basic ${cred}`;
  }

  const res = await f(args.tokenUrl, {
    method: 'POST',
    headers,
    body: asJson ? JSON.stringify(fields) : new URLSearchParams(fields),
  });
  const body = (await res.json()) as TokenResponse;
  // Not gated on `res.ok`: Slack signals failure with `ok: false` on an HTTP 200.
  if (args.tokenShape === 'slack-user') {
    return parseSlackUserTokens(body, args.nowMs ?? Date.now());
  }
  if (!res.ok && !body.access_token) {
    throw new Error(
      `OAuth token exchange failed (${res.status}): ${body.error ?? res.statusText}${
        body.error_description ? ` — ${body.error_description}` : ''
      }`,
    );
  }
  return parseTokens(body, args.nowMs ?? Date.now());
}

export type RefreshTokenArgs = {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** How client credentials are presented to the token endpoint. 'body' (default)
   * sends them as form/JSON fields; 'basic' sends an HTTP Basic header and omits
   * them from the body. Notion requires 'basic' (same as the connect exchange). */
  clientAuth?: 'body' | 'basic';
  /** Request body encoding. 'form' (default) or 'json'. Notion requires 'json'. */
  bodyFormat?: 'form' | 'json';
  /** Resource indicator (RFC 8707) — required by remote-MCP token endpoints to
   * bind the refreshed token to the MCP resource. Must match the authorize-time
   * resource. */
  resource?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
};

/** Refresh an access token (refresh_token grant). Mirrors `exchangeAuthCode`'s
 * client-auth/body-format handling so a provider the connect flow special-cases
 * (Notion: Basic + JSON) refreshes the same way instead of being rejected.
 *
 * Returns a discriminated result rather than throwing so the caller can tell a
 * hard rejection (4xx — the refresh token is revoked/invalid; relink) from a
 * transient failure (network error or 5xx — the token endpoint is temporarily
 * unreachable; retry later, don't relink). Conflating the two forces a permanent
 * relink on a transient blip. */
export type RefreshResult =
  | { ok: true; tokens: OAuthTokens }
  | { ok: false; reason: 'rejected' | 'transient' };

export async function refreshAccessToken(args: RefreshTokenArgs): Promise<RefreshResult> {
  const f = args.fetchImpl ?? fetch;
  const basic = args.clientAuth === 'basic' && !!args.clientSecret;
  const asJson = args.bodyFormat === 'json';

  const fields: Record<string, string> = {
    grant_type: 'refresh_token',
    refresh_token: args.refreshToken,
    ...(basic ? {} : { client_id: args.clientId, client_secret: args.clientSecret }),
    ...(args.resource ? { resource: args.resource } : {}),
  };

  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': asJson ? 'application/json' : 'application/x-www-form-urlencoded',
  };
  if (basic) {
    const cred = Buffer.from(`${args.clientId}:${args.clientSecret}`).toString('base64');
    headers.authorization = `Basic ${cred}`;
  }

  let res: Response;
  try {
    res = await f(args.tokenUrl, {
      method: 'POST',
      headers,
      body: asJson ? JSON.stringify(fields) : new URLSearchParams(fields),
    });
  } catch {
    // Transport failure (DNS / connection refused / timeout): not a credential
    // problem — the next call may refresh fine.
    return { ok: false, reason: 'transient' };
  }

  let body: TokenResponse;
  try {
    body = (await res.json()) as TokenResponse;
  } catch {
    // Non-JSON / empty body (e.g. a 5xx error page): treat as transient.
    return { ok: false, reason: res.status < 500 ? 'rejected' : 'transient' };
  }

  if (body.error || !body.access_token) {
    // 4xx invalid_grant = revoked refresh token (relink); 5xx = provider down.
    return { ok: false, reason: res.status < 500 ? 'rejected' : 'transient' };
  }

  const tokens = parseTokens(body, args.nowMs ?? Date.now());
  // A refresh response often omits a new refresh_token; keep the old one.
  if (!tokens.refreshToken) tokens.refreshToken = args.refreshToken;
  return { ok: true, tokens };
}

// --- Legacy stub signatures (kept for the ConnectorAdapter type; unused). ---
export async function exchangeCode(_args: {
  connectorKey: string;
  code: string;
  redirectUri: string;
}): Promise<OAuthTokens> {
  throw new Error('use exchangeAuthCode(...) with explicit token URL + client credentials');
}

export async function refresh(_args: {
  connectorKey: string;
  refreshToken: string;
}): Promise<OAuthTokens> {
  throw new Error('use refreshAccessToken(...) with explicit token URL + client credentials');
}

export async function revoke(_args: { connectorKey: string; token: string }): Promise<void> {
  throw new Error('revoke not implemented');
}
