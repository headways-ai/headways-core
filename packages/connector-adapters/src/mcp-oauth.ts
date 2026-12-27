/**
 * Remote-MCP OAuth 2.1 client helpers — DB-free, like `oauth.ts`. A vendor MCP
 * endpoint is an OAuth 2.0 Protected Resource (RFC 9728): discover its
 * resource + authorization-server metadata, dynamically register a client
 * (RFC 7591), then run a PKCE authorization-code flow.
 *
 * Callers own persistence: cache the discovered metadata + registered client
 * (re-registering each connect leaks client records) and the per-connection
 * PKCE verifier.
 */
import { createHash, randomBytes } from 'node:crypto';

/** Normalized metadata needed to drive the PKCE flow against an MCP endpoint. */
export type McpAuthMetadata = {
  /** The resource indicator (RFC 8707) — the canonical MCP endpoint URL. */
  resource: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** RFC 7591 dynamic client registration endpoint, when the AS supports it. */
  registrationEndpoint?: string;
  scopesSupported: string[];
  /** Whether the AS advertises S256 PKCE (we require it). */
  supportsS256: boolean;
};

function origin(url: string): string {
  return new URL(url).origin;
}

async function fetchJson(
  url: string,
  f: typeof fetch,
  init?: RequestInit,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await f(url, { ...init, headers: { accept: 'application/json', ...init?.headers } });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Discover OAuth metadata for an MCP endpoint. Tries the protected-resource
 * document (RFC 9728) to find the authorization server, then that server's
 * metadata (RFC 8414, with the OIDC fallback). `mcpUrl` is the MCP endpoint
 * (the resource the token must be bound to).
 */
export async function discoverMcpAuth(
  mcpUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<McpAuthMetadata | null> {
  const o = origin(mcpUrl);

  // RFC 9728: protected-resource metadata. Path-suffixed form first, then root.
  const prUrls = [
    `${o}/.well-known/oauth-protected-resource${new URL(mcpUrl).pathname}`.replace(/\/$/, ''),
    `${o}/.well-known/oauth-protected-resource`,
  ];
  let resource = mcpUrl;
  let authServers: string[] = [];
  let scopesSupported: string[] = [];
  for (const u of prUrls) {
    const pr = await fetchJson(u, fetchImpl);
    if (pr) {
      resource = typeof pr.resource === 'string' ? pr.resource : mcpUrl;
      authServers = Array.isArray(pr.authorization_servers)
        ? (pr.authorization_servers as string[])
        : [];
      scopesSupported = Array.isArray(pr.scopes_supported) ? (pr.scopes_supported as string[]) : [];
      break;
    }
  }

  // Fall back to treating the MCP origin itself as the authorization server
  // (some servers co-locate /authorize + /token without a PR document).
  const asBase = authServers[0] ?? o;
  const asUrls = [
    `${asBase.replace(/\/$/, '')}/.well-known/oauth-authorization-server`,
    `${asBase.replace(/\/$/, '')}/.well-known/openid-configuration`,
  ];
  let as: Record<string, unknown> | null = null;
  for (const u of asUrls) {
    as = await fetchJson(u, fetchImpl);
    if (as) break;
  }
  if (!as) return null;

  const authorizationEndpoint = as.authorization_endpoint as string | undefined;
  const tokenEndpoint = as.token_endpoint as string | undefined;
  const registrationEndpoint = as.registration_endpoint as string | undefined;
  if (!authorizationEndpoint || !tokenEndpoint) return null;
  // The endpoints come from a discovery document; never let one downgrade to a
  // plaintext (or attacker-redirectable) scheme before we post a code/verifier.
  const https = (u: string | undefined) => !u || u.startsWith('https://');
  if (!https(authorizationEndpoint) || !https(tokenEndpoint) || !https(registrationEndpoint)) {
    return null;
  }

  const methods = Array.isArray(as.code_challenge_methods_supported)
    ? (as.code_challenge_methods_supported as string[])
    : [];
  return {
    resource,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint,
    scopesSupported:
      scopesSupported.length > 0
        ? scopesSupported
        : Array.isArray(as.scopes_supported)
          ? (as.scopes_supported as string[])
          : [],
    // Absent metadata defaults to true: OAuth 2.1 mandates S256, and several MCP
    // servers omit the field while still requiring PKCE.
    supportsS256: methods.length === 0 || methods.includes('S256'),
  };
}

export type RegisteredMcpClient = {
  clientId: string;
  /** Present only for confidential clients; public PKCE clients get none. */
  clientSecret?: string;
};

/**
 * Dynamic Client Registration (RFC 7591). Registers a client for the MCP
 * authorization server and returns its credentials. Register ONCE per connector
 * and cache — re-registering each connect leaks client records.
 */
export async function registerMcpClient(args: {
  registrationEndpoint: string;
  redirectUri: string;
  clientName: string;
  scopes?: string[];
  fetchImpl?: typeof fetch;
}): Promise<RegisteredMcpClient> {
  const f = args.fetchImpl ?? fetch;
  const res = await f(args.registrationEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      client_name: args.clientName,
      redirect_uris: [args.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none', // public client; PKCE is the proof
      ...(args.scopes && args.scopes.length ? { scope: args.scopes.join(' ') } : {}),
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    client_id?: string;
    client_secret?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !body.client_id) {
    throw new Error(
      `MCP dynamic client registration failed (${res.status}): ${body.error ?? res.statusText} ${body.error_description ?? ''}`.trim(),
    );
  }
  return { clientId: body.client_id, clientSecret: body.client_secret };
}

/** A PKCE verifier/challenge pair (S256). The verifier is the secret. */
export type Pkce = { verifier: string; challenge: string };

export function generatePkce(): Pkce {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}
