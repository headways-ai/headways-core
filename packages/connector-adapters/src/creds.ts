import { readSlackDefaultApp } from './slack-app-config.js';

/**
 * OAuth client-credential resolution, shared by the connect flow (apps/api) and
 * the egress gateway's lazy token refresh. Both need to find the client id +
 * secret for a connector to talk to its token endpoint; duplicating this risks
 * drifting on the Google login-client fallbacks, so it lives here.
 *
 * DB-free by design: the caller supplies `resolveSecret` (its bound
 * `getSecret`), so this package stays off a `@headways/auth` (→ `@headways/db`)
 * dependency.
 */

export type ResolveSecret = (orgId: string, secretRef: string) => Promise<string | null>;

// Google connectors all share ONE OAuth client, so a single `__GOOGLE` env pair
// can back all of them instead of repeating the value per key.
const GOOGLE_CONNECTOR_KEYS = new Set([
  'gmail',
  'google-calendar',
  'google-drive',
  'google-docs',
  'google-sheets',
  'google-slides',
]);

// Microsoft connectors share ONE Entra app, so a single `__MICROSOFT` env pair backs
// all of them (Teams/Outlook/SharePoint) instead of repeating the value per key.
const MICROSOFT_CONNECTOR_KEYS = new Set(['teams', 'outlook', 'sharepoint']);

// Last-resort fallback for Google connectors: the Better-Auth login client
// (GOOGLE_CLIENT_ID/SECRET). Lets local dev reuse the one dev Google client with no
// extra vars. Dev-only in practice — prod always sets OAUTH_CLIENT_*__GOOGLE (so this
// never triggers) and the prod API has no GOOGLE_CLIENT_* at all.
const GOOGLE_LOGIN_FALLBACK_ENV: Record<string, string> = {
  OAUTH_CLIENT_ID: 'GOOGLE_CLIENT_ID',
  OAUTH_CLIENT_SECRET: 'GOOGLE_CLIENT_SECRET',
};

/**
 * Read an env var by connector key. Google connectors fall back to the shared
 * `__GOOGLE` var, then to the login client (GOOGLE_CLIENT_ID/SECRET); Microsoft
 * connectors (Teams/Outlook/SharePoint) share one Entra app via `__MICROSOFT`.
 */
export function envForConnector(prefix: string, connectorKey: string): string | undefined {
  const perKey = process.env[`${prefix}__${connectorKey.toUpperCase().replace(/-/g, '_')}`];
  if (perKey) return perKey;
  if (GOOGLE_CONNECTOR_KEYS.has(connectorKey)) {
    const fallbackVar = GOOGLE_LOGIN_FALLBACK_ENV[prefix];
    return process.env[`${prefix}__GOOGLE`] ?? (fallbackVar ? process.env[fallbackVar] : undefined);
  }
  if (MICROSOFT_CONNECTOR_KEYS.has(connectorKey)) return process.env[`${prefix}__MICROSOFT`];
  return undefined;
}

export type ClientCredConnector = {
  defaultClientId: string | null;
  allowClientIdOverride: boolean;
};

// `slack` and `slack-org` share one app, so both must resolve the same whole pair.
const SLACK_CONNECTOR_KEYS = new Set(['slack', 'slack-org']);

type SlackConfigOverride = {
  slackAppSource?: unknown;
  clientId?: unknown;
  clientSecretRef?: unknown;
};

function slackAppSource(configOverride: unknown): unknown {
  return (configOverride as SlackConfigOverride | null | undefined)?.slackAppSource;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Resolve Slack's client credentials as one complete pair from one source; halves never mix. */
export async function resolveSlackClientCreds(
  resolveSecret: ResolveSecret,
  orgId: string,
  configOverride: unknown,
): Promise<{ clientId: string; clientSecret: string } | null> {
  const source = slackAppSource(configOverride);

  if (source === 'byo') {
    const override = (configOverride ?? {}) as SlackConfigOverride;
    const clientId = nonEmptyString(override.clientId);
    const clientSecretRef = nonEmptyString(override.clientSecretRef);
    if (!clientId || !clientSecretRef) return null;
    const clientSecret = nonEmptyString(await resolveSecret(orgId, clientSecretRef));
    return clientSecret ? { clientId, clientSecret } : null;
  }

  if (source === undefined || source === null || source === 'headways') {
    const parsed = readSlackDefaultApp(process.env);
    return parsed.ok
      ? { clientId: parsed.app.clientId, clientSecret: parsed.app.clientSecret }
      : null;
  }

  return null;
}

/**
 * Resolve the OAuth client credentials for a connector's consent + token exchange.
 * Client id and secret resolve INDEPENDENTLY, each falling through: per-org override
 * (honored only when the connector allows it) → env (`OAUTH_CLIENT_{ID,SECRET}__<KEY>`,
 * shared `__GOOGLE`, then a Google-only login-client fallback for dev) → legacy
 * `Connector.defaultClientId` (client id only). Resolving the two halves independently
 * keeps the common case working: an org may override just the client id and still use
 * the platform secret. The per-org secret is a `secret_ref` into the separate store,
 * never inline; it is decrypted here because the code→token exchange that consumes it
 * runs in this handler. Slack is the exception: its app pair resolves whole, below.
 */
export async function resolveClientCreds(
  resolveSecret: ResolveSecret,
  orgId: string,
  connectorKey: string,
  connector: ClientCredConnector,
  configOverride: unknown,
): Promise<{ clientId: string; clientSecret: string } | null> {
  if (SLACK_CONNECTOR_KEYS.has(connectorKey)) {
    // A rejected BYO app must not silently become the platform app.
    if (!connector.allowClientIdOverride && slackAppSource(configOverride) === 'byo') return null;
    return resolveSlackClientCreds(
      resolveSecret,
      orgId,
      connector.allowClientIdOverride ? configOverride : undefined,
    );
  }

  const override = (connector.allowClientIdOverride ? (configOverride ?? {}) : {}) as {
    clientId?: string;
    clientSecretRef?: string;
  };

  const clientId =
    override.clientId ??
    envForConnector('OAUTH_CLIENT_ID', connectorKey) ??
    connector.defaultClientId ??
    undefined;

  const clientSecret = override.clientSecretRef
    ? ((await resolveSecret(orgId, override.clientSecretRef)) ?? undefined)
    : envForConnector('OAUTH_CLIENT_SECRET', connectorKey);

  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}
