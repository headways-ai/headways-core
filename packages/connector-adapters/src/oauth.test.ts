import { describe, it, expect } from 'vitest';
import { buildAuthorizeUrl, exchangeAuthCode, refreshAccessToken } from './oauth.js';

function jsonFetch(body: unknown, ok = true): typeof fetch {
  return (async () =>
    ({
      ok,
      status: ok ? 200 : 400,
      statusText: ok ? 'OK' : 'Bad Request',
      json: async () => body,
    }) as unknown as Response) as unknown as typeof fetch;
}

describe('buildAuthorizeUrl', () => {
  it('builds an authorization-code URL with state + scope', () => {
    const url = new URL(
      buildAuthorizeUrl({
        authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        clientId: 'cid',
        redirectUri: 'http://localhost:3001/v1/connections/oauth/callback',
        scopes: ['gmail.readonly', 'calendar.readonly'],
        state: 'signed-state',
        extraParams: { access_type: 'offline', prompt: 'consent' },
      }),
    );
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('cid');
    expect(url.searchParams.get('state')).toBe('signed-state');
    expect(url.searchParams.get('scope')).toBe('gmail.readonly calendar.readonly');
    expect(url.searchParams.get('access_type')).toBe('offline');
  });
});

describe('exchangeAuthCode', () => {
  it('captures the GRANTED scope from the token response + refresh token', async () => {
    const tokens = await exchangeAuthCode({
      tokenUrl: 'https://oauth2.googleapis.com/token',
      clientId: 'cid',
      clientSecret: 'secret',
      code: 'authcode',
      redirectUri: 'http://localhost/cb',
      nowMs: 1_000_000,
      fetchImpl: jsonFetch({
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 3600,
        scope: 'gmail.readonly calendar.readonly',
      }),
    });
    expect(tokens.accessToken).toBe('at');
    expect(tokens.refreshToken).toBe('rt');
    expect(tokens.refreshable).toBe(true);
    expect(tokens.grantedScopes).toEqual(['gmail.readonly', 'calendar.readonly']);
    expect(tokens.expiresAt).toBe(new Date(1_000_000 + 3600 * 1000).toISOString());
  });

  it('captures the id_token when the response includes one (openid scope)', async () => {
    const tokens = await exchangeAuthCode({
      tokenUrl: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',
      clientId: 'cid',
      clientSecret: 'secret',
      code: 'authcode',
      redirectUri: 'http://localhost/cb',
      fetchImpl: jsonFetch({ access_token: 'at', id_token: 'header.payload.sig', scope: 'openid' }),
    });
    expect(tokens.idToken).toBe('header.payload.sig');
  });

  it('leaves idToken undefined when the response has none', async () => {
    const tokens = await exchangeAuthCode({
      tokenUrl: 'https://oauth2.googleapis.com/token',
      clientId: 'cid',
      clientSecret: 'secret',
      code: 'authcode',
      redirectUri: 'http://localhost/cb',
      fetchImpl: jsonFetch({ access_token: 'at' }),
    });
    expect(tokens.idToken).toBeUndefined();
  });

  it('handles a long-lived bearer with no refresh token / no expiry / no scope', async () => {
    const tokens = await exchangeAuthCode({
      tokenUrl: 'https://api.notion.com/v1/oauth/token',
      clientId: 'cid',
      clientSecret: 'secret',
      code: 'authcode',
      redirectUri: 'http://localhost/cb',
      fetchImpl: jsonFetch({ access_token: 'notion-bearer' }),
    });
    expect(tokens.refreshable).toBe(false);
    expect(tokens.expiresAt).toBeNull();
    expect(tokens.grantedScopes).toEqual([]);
  });

  it('sends HTTP Basic client auth + JSON body for Notion (clientAuth/bodyFormat)', async () => {
    let captured: { headers: Record<string, string>; body: unknown } | undefined;
    const captureFetch = (async (_url: string, init: RequestInit) => {
      captured = { headers: init.headers as Record<string, string>, body: init.body };
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ access_token: 'notion-bearer' }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    await exchangeAuthCode({
      tokenUrl: 'https://api.notion.com/v1/oauth/token',
      clientId: 'cid',
      clientSecret: 'secret',
      code: 'authcode',
      redirectUri: 'http://localhost/cb',
      clientAuth: 'basic',
      bodyFormat: 'json',
      fetchImpl: captureFetch,
    });

    const expected = `Basic ${Buffer.from('cid:secret').toString('base64')}`;
    expect(captured?.headers.authorization).toBe(expected);
    expect(captured?.headers['content-type']).toBe('application/json');
    const body = JSON.parse(captured?.body as string);
    expect(body).toMatchObject({ grant_type: 'authorization_code', code: 'authcode' });
    // Creds go in the Basic header, never the body.
    expect(body.client_id).toBeUndefined();
    expect(body.client_secret).toBeUndefined();
  });

  it('reads Slack act-as-user token from authed_user (tokenShape slack-user)', async () => {
    const tokens = await exchangeAuthCode({
      tokenUrl: 'https://slack.com/api/oauth.v2.access',
      clientId: 'cid',
      clientSecret: 'secret',
      code: 'authcode',
      redirectUri: 'http://localhost/cb',
      tokenShape: 'slack-user',
      fetchImpl: jsonFetch({
        ok: true,
        access_token: 'xoxb-bot-token',
        scope: 'commands,chat:write',
        authed_user: { id: 'U123', access_token: 'xoxp-user-token', scope: 'chat:write,channels:read' },
      }),
    });
    expect(tokens.accessToken).toBe('xoxp-user-token');
    expect(tokens.grantedScopes).toEqual(['chat:write', 'channels:read']);
    expect(tokens.inSourceIdentity).toBe('U123');
    expect(tokens.refreshable).toBe(false);
    expect(tokens.expiresAt).toBeNull();
  });

  it('throws on a Slack ok:false response (HTTP 200)', async () => {
    await expect(
      exchangeAuthCode({
        tokenUrl: 'https://slack.com/api/oauth.v2.access',
        clientId: 'cid',
        clientSecret: 'secret',
        code: 'bad',
        redirectUri: 'http://localhost/cb',
        tokenShape: 'slack-user',
        fetchImpl: jsonFetch({ ok: false, error: 'invalid_code' }),
      }),
    ).rejects.toThrow(/Slack OAuth token error: invalid_code/);
  });

  it('throws on an error response', async () => {
    await expect(
      exchangeAuthCode({
        tokenUrl: 't',
        clientId: 'c',
        clientSecret: 's',
        code: 'bad',
        redirectUri: 'r',
        fetchImpl: jsonFetch({ error: 'invalid_grant' }, false),
      }),
    ).rejects.toThrow(/invalid_grant|failed/);
  });
});

describe('refreshAccessToken', () => {
  it('keeps the prior refresh token when the response omits one', async () => {
    const res = await refreshAccessToken({
      tokenUrl: 't',
      clientId: 'c',
      clientSecret: 's',
      refreshToken: 'old-rt',
      fetchImpl: jsonFetch({ access_token: 'new-at', expires_in: 3600 }),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.tokens.accessToken).toBe('new-at');
      expect(res.tokens.refreshToken).toBe('old-rt');
    }
  });

  it('sends HTTP Basic client auth + JSON body for Notion (clientAuth/bodyFormat)', async () => {
    let captured: { headers: Record<string, string>; body: unknown } | undefined;
    const captureFetch = (async (_url: string, init: RequestInit) => {
      captured = { headers: init.headers as Record<string, string>, body: init.body };
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ access_token: 'notion-at', expires_in: 3600 }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const res = await refreshAccessToken({
      tokenUrl: 'https://api.notion.com/v1/oauth/token',
      clientId: 'cid',
      clientSecret: 'secret',
      refreshToken: 'rt',
      clientAuth: 'basic',
      bodyFormat: 'json',
      fetchImpl: captureFetch,
    });

    const expected = `Basic ${Buffer.from('cid:secret').toString('base64')}`;
    expect(captured?.headers.authorization).toBe(expected);
    expect(captured?.headers['content-type']).toBe('application/json');
    const body = JSON.parse(captured?.body as string);
    expect(body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'rt' });
    // Creds go in the Basic header, never the body.
    expect(body.client_id).toBeUndefined();
    expect(body.client_secret).toBeUndefined();
    expect(res.ok).toBe(true);
  });

  it('reports `rejected` (not transient) on a 4xx invalid_grant', async () => {
    const res = await refreshAccessToken({
      tokenUrl: 't',
      clientId: 'c',
      clientSecret: 's',
      refreshToken: 'rt',
      fetchImpl: jsonFetch({ error: 'invalid_grant' }, false),
    });
    expect(res).toEqual({ ok: false, reason: 'rejected' });
  });

  it('reports `transient` (not rejected) on a 5xx', async () => {
    const fetch5xx = (async () =>
      ({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        json: async () => ({}),
      }) as unknown as Response) as unknown as typeof fetch;
    const res = await refreshAccessToken({
      tokenUrl: 't',
      clientId: 'c',
      clientSecret: 's',
      refreshToken: 'rt',
      fetchImpl: fetch5xx,
    });
    expect(res).toEqual({ ok: false, reason: 'transient' });
  });

  it('reports `transient` on a transport failure', async () => {
    const failingFetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const res = await refreshAccessToken({
      tokenUrl: 't',
      clientId: 'c',
      clientSecret: 's',
      refreshToken: 'rt',
      fetchImpl: failingFetch,
    });
    expect(res).toEqual({ ok: false, reason: 'transient' });
  });
});
