import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { discoverMcpAuth, registerMcpClient, generatePkce } from './mcp-oauth.js';
import { buildAuthorizeUrl, exchangeAuthCode } from './oauth.js';

/** A fetch stub routing by URL → JSON body (or 404 when absent). */
function router(routes: Record<string, unknown>): typeof fetch {
  return (async (url: string) => {
    const key = Object.keys(routes).find((k) => String(url).startsWith(k));
    if (!key) return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
    return { ok: true, status: 200, json: async () => routes[key] } as unknown as Response;
  }) as unknown as typeof fetch;
}

describe('discoverMcpAuth', () => {
  it('resolves resource + endpoints from protected-resource → authz-server metadata', async () => {
    const f = router({
      'https://mcp.notion.com/.well-known/oauth-protected-resource': {
        resource: 'https://mcp.notion.com/mcp',
        authorization_servers: ['https://mcp.notion.com'],
        scopes_supported: ['read', 'write'],
      },
      'https://mcp.notion.com/.well-known/oauth-authorization-server': {
        authorization_endpoint: 'https://mcp.notion.com/authorize',
        token_endpoint: 'https://mcp.notion.com/token',
        registration_endpoint: 'https://mcp.notion.com/register',
        code_challenge_methods_supported: ['S256'],
      },
    });
    const md = await discoverMcpAuth('https://mcp.notion.com/mcp', f);
    expect(md).not.toBeNull();
    expect(md!.resource).toBe('https://mcp.notion.com/mcp');
    expect(md!.authorizationEndpoint).toBe('https://mcp.notion.com/authorize');
    expect(md!.tokenEndpoint).toBe('https://mcp.notion.com/token');
    expect(md!.registrationEndpoint).toBe('https://mcp.notion.com/register');
    expect(md!.scopesSupported).toEqual(['read', 'write']);
    expect(md!.supportsS256).toBe(true);
  });

  it('returns null when the authorization server has no token endpoint', async () => {
    const f = router({
      'https://mcp.x.com/.well-known/oauth-protected-resource': {
        authorization_servers: ['https://mcp.x.com'],
      },
      'https://mcp.x.com/.well-known/oauth-authorization-server': {
        authorization_endpoint: 'https://mcp.x.com/authorize',
      },
    });
    expect(await discoverMcpAuth('https://mcp.x.com/mcp', f)).toBeNull();
  });
});

describe('registerMcpClient (RFC 7591 DCR)', () => {
  it('registers a public client and returns its id', async () => {
    const f = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      expect(body.token_endpoint_auth_method).toBe('none');
      expect(body.redirect_uris).toEqual(['http://localhost:3001/v1/connections/oauth/callback']);
      return { ok: true, status: 201, json: async () => ({ client_id: 'dcr-client-123' }) } as unknown as Response;
    }) as unknown as typeof fetch;
    const client = await registerMcpClient({
      registrationEndpoint: 'https://mcp.notion.com/register',
      redirectUri: 'http://localhost:3001/v1/connections/oauth/callback',
      clientName: 'Headways',
      fetchImpl: f,
    });
    expect(client.clientId).toBe('dcr-client-123');
    expect(client.clientSecret).toBeUndefined();
  });

  it('throws on a registration error', async () => {
    const f = (async () =>
      ({ ok: false, status: 400, statusText: 'Bad Request', json: async () => ({ error: 'invalid_redirect_uri' }) }) as unknown as Response) as unknown as typeof fetch;
    await expect(
      registerMcpClient({
        registrationEndpoint: 'https://mcp.notion.com/register',
        redirectUri: 'http://x',
        clientName: 'Headways',
        fetchImpl: f,
      }),
    ).rejects.toThrow(/invalid_redirect_uri/);
  });
});

describe('PKCE end-to-end shape', () => {
  it('challenge is the S256 of the verifier and flows through authorize+exchange', async () => {
    const { verifier, challenge } = generatePkce();
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge);

    const url = new URL(
      buildAuthorizeUrl({
        authorizeUrl: 'https://mcp.notion.com/authorize',
        clientId: 'dcr-client-123',
        redirectUri: 'http://localhost:3001/v1/connections/oauth/callback',
        scopes: ['read', 'write'],
        state: 'signed',
        codeChallenge: challenge,
        resource: 'https://mcp.notion.com/mcp',
      }),
    );
    expect(url.searchParams.get('code_challenge')).toBe(challenge);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('resource')).toBe('https://mcp.notion.com/mcp');

    // Public client: token request carries client_id + code_verifier + resource,
    // and NO client_secret / Basic header.
    let sentBody = '';
    let sentAuth: string | undefined;
    const f = (async (_u: string, init: RequestInit) => {
      sentBody = String(init.body);
      sentAuth = (init.headers as Record<string, string>)?.authorization;
      return { ok: true, status: 200, json: async () => ({ access_token: 'mcp-tok', token_type: 'bearer' }) } as unknown as Response;
    }) as unknown as typeof fetch;
    const tokens = await exchangeAuthCode({
      tokenUrl: 'https://mcp.notion.com/token',
      clientId: 'dcr-client-123',
      code: 'auth-code',
      redirectUri: 'http://localhost:3001/v1/connections/oauth/callback',
      codeVerifier: verifier,
      resource: 'https://mcp.notion.com/mcp',
      fetchImpl: f,
    });
    expect(tokens.accessToken).toBe('mcp-tok');
    expect(sentAuth).toBeUndefined();
    const params = new URLSearchParams(sentBody);
    expect(params.get('client_id')).toBe('dcr-client-123');
    expect(params.get('client_secret')).toBeNull();
    expect(params.get('code_verifier')).toBe(verifier);
    expect(params.get('resource')).toBe('https://mcp.notion.com/mcp');
  });
});
