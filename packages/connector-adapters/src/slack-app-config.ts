import { createHash } from 'node:crypto';
import { slackAppId, uuid } from '@headways/workspace-types';
import type { SlackProofContext } from '@headways/workspace-types';

export const SLACK_DEFAULT_APP_ENV_KEYS = {
  clientId: 'SLACK_MESSAGING_CLIENT_ID',
  clientSecret: 'SLACK_MESSAGING_CLIENT_SECRET',
  appId: 'SLACK_MESSAGING_APP_ID',
  signingSecret: 'SLACK_MESSAGING_SIGNING_SECRET',
  deploymentRevision: 'SLACK_APP_DEPLOYMENT_REVISION',
  verifiedRevision: 'SLACK_APP_EVENT_VERIFIED_REVISION',
  legacyClientId: 'OAUTH_CLIENT_ID__SLACK',
  legacyClientSecret: 'OAUTH_CLIENT_SECRET__SLACK',
  publicApiUrl: 'PUBLIC_API_URL',
  apiBaseUrl: 'API_BASE_URL',
} as const;

export const SLACK_DEFAULT_EVENT_RECEIVER_PATH = '/v1/connectors/slack/events';

export type SlackDefaultAppDescriptor = {
  source: 'headways';
  clientId: string;
  clientSecret: string;
  appId: string;
  signingSecret: string;
  deploymentRevision: string;
  verifiedRevision: string;
};

export type SlackDefaultAppParseFailure =
  | 'unconfigured'
  | 'incomplete'
  | 'mixed_app_tuple'
  | 'invalid_revision';

export type SlackDefaultAppParseResult =
  | { ok: true; app: SlackDefaultAppDescriptor }
  | { ok: false; reason: SlackDefaultAppParseFailure; missing?: string[] };

export type SlackDefaultAppReadiness =
  | { ready: true }
  | {
      ready: false;
      reason: 'deployment_revision_missing' | 'event_route_unverified';
    };

const CREDENTIAL_ENV_KEYS = [
  SLACK_DEFAULT_APP_ENV_KEYS.clientId,
  SLACK_DEFAULT_APP_ENV_KEYS.clientSecret,
  SLACK_DEFAULT_APP_ENV_KEYS.appId,
  SLACK_DEFAULT_APP_ENV_KEYS.signingSecret,
] as const;

const RECEIVER_PATH_PATTERN = /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/;
const ROUTE_SELECTOR_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

function readEnvValue(env: NodeJS.ProcessEnv, name: string): string | null {
  const raw = env[name];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeRevision(raw: string): string | null {
  return uuid.safeParse(raw).success ? raw.toLowerCase() : null;
}

function normalizeReceiverPath(value: string): string | null {
  const withoutTrailingSlash = value.endsWith('/') ? value.slice(0, -1) : value;
  return RECEIVER_PATH_PATTERN.test(withoutTrailingSlash) ? withoutTrailingSlash : null;
}

function normalizePublicApiOrigin(value: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname !== '' && parsed.pathname !== '/') return null;
  return parsed.origin;
}

function normalizeEventUrl(value: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  const origin = normalizePublicApiOrigin(parsed.origin);
  if (!origin) return null;
  if (parsed.search || parsed.hash) return null;
  const path = normalizeReceiverPath(parsed.pathname);
  if (!path) return null;
  return `${origin}${path}`;
}

export function readSlackDefaultApp(
  env: NodeJS.ProcessEnv = process.env,
): SlackDefaultAppParseResult {
  const clientId = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.clientId);
  const clientSecret = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.clientSecret);
  const appId = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.appId);
  const signingSecret = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.signingSecret);
  const legacyClientId = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.legacyClientId);
  const legacyClientSecret = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.legacyClientSecret);

  // The legacy bot-install path reads the same SLACK_MESSAGING_* pair, so a differing
  // OAUTH_CLIENT_*__SLACK pair would otherwise be silently swapped in for one flow.
  if (
    (legacyClientId !== null && clientId !== null && legacyClientId !== clientId) ||
    (legacyClientSecret !== null && clientSecret !== null && legacyClientSecret !== clientSecret)
  ) {
    return { ok: false, reason: 'mixed_app_tuple' };
  }

  const credentials = [
    { name: SLACK_DEFAULT_APP_ENV_KEYS.clientId, value: clientId },
    { name: SLACK_DEFAULT_APP_ENV_KEYS.clientSecret, value: clientSecret },
    { name: SLACK_DEFAULT_APP_ENV_KEYS.appId, value: appId },
    { name: SLACK_DEFAULT_APP_ENV_KEYS.signingSecret, value: signingSecret },
  ];
  const missing = credentials
    .filter((credential) => credential.value === null)
    .map((credential) => credential.name);

  if (missing.length === CREDENTIAL_ENV_KEYS.length) return { ok: false, reason: 'unconfigured' };
  if (missing.length > 0) return { ok: false, reason: 'incomplete', missing };
  if (!clientId || !clientSecret || !appId || !signingSecret) {
    return { ok: false, reason: 'incomplete', missing };
  }
  if (!slackAppId.safeParse(appId).success) {
    return { ok: false, reason: 'incomplete', missing: [SLACK_DEFAULT_APP_ENV_KEYS.appId] };
  }

  const deploymentRevision = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.deploymentRevision);
  const verifiedRevision = readEnvValue(env, SLACK_DEFAULT_APP_ENV_KEYS.verifiedRevision);
  const deployment = deploymentRevision === null ? '' : normalizeRevision(deploymentRevision);
  const verified = verifiedRevision === null ? '' : normalizeRevision(verifiedRevision);
  if (deployment === null || verified === null) return { ok: false, reason: 'invalid_revision' };

  return {
    ok: true,
    app: {
      source: 'headways',
      clientId,
      clientSecret,
      appId,
      signingSecret,
      deploymentRevision: deployment,
      verifiedRevision: verified,
    },
  };
}

export function slackDefaultAppBotReady(app: SlackDefaultAppDescriptor): SlackDefaultAppReadiness {
  const deployment = normalizeRevision(app.deploymentRevision);
  const verified = normalizeRevision(app.verifiedRevision);
  if (!deployment || !verified) return { ready: false, reason: 'deployment_revision_missing' };
  if (deployment !== verified) return { ready: false, reason: 'event_route_unverified' };
  return { ready: true };
}

export function slackCanonicalEventUrl(input: {
  publicApiOrigin: string;
  receiverPath?: string;
  selector?: string | null;
}): string | null {
  const origin = normalizePublicApiOrigin(input.publicApiOrigin);
  if (!origin) return null;
  const receiverPath = normalizeReceiverPath(
    input.receiverPath ?? SLACK_DEFAULT_EVENT_RECEIVER_PATH,
  );
  if (!receiverPath) return null;
  const selector = input.selector ?? null;
  if (selector === null || selector === '') return `${origin}${receiverPath}`;
  if (!ROUTE_SELECTOR_PATTERN.test(selector)) return null;
  return `${origin}${receiverPath}/${selector}`;
}

export function slackReceiverFingerprint(url: string): string {
  return createHash('sha256').update(url, 'utf8').digest('hex');
}

export function slackDefaultEventProofContext(
  app: SlackDefaultAppDescriptor,
  canonicalUrl: string,
): SlackProofContext | null {
  if (!app.clientId || !app.clientSecret || !app.appId || !app.signingSecret) return null;
  if (!slackAppId.safeParse(app.appId).success) return null;
  const deploymentRevision = normalizeRevision(app.deploymentRevision);
  if (!deploymentRevision) return null;
  const normalizedUrl = normalizeEventUrl(canonicalUrl);
  if (!normalizedUrl) return null;
  return {
    source: 'headways',
    deploymentRevision,
    receiverFingerprint: slackReceiverFingerprint(normalizedUrl),
  };
}

export function readSlackPublicApiOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  for (const key of [
    SLACK_DEFAULT_APP_ENV_KEYS.publicApiUrl,
    SLACK_DEFAULT_APP_ENV_KEYS.apiBaseUrl,
  ]) {
    const value = readEnvValue(env, key);
    if (value === null) continue;
    const origin = normalizePublicApiOrigin(value);
    if (origin) return origin;
  }
  return null;
}
