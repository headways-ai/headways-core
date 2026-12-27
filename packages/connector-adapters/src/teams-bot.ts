/**
 * Microsoft Teams bot surface: activity parsing, mention extraction,
 * inbound token validation and the Bot Connector request shape.
 *
 * This module is transport-free. It never holds a credential, never fetches on
 * import, and never decides authorization — it turns a provider envelope into
 * bounded facts and one outbound request description.
 */

export type TeamsSurface = 'channel' | 'personal';

export const TEAMS_BOT_ISSUER = 'https://api.botframework.com';
export const TEAMS_BOT_OPENID_METADATA_URL =
  'https://login.botframework.com/v1/.well-known/openid-configuration';
export const TEAMS_MAX_CLOCK_SKEW_SECONDS = 300;
export const TEAMS_ACTIVITY_MAX_TEXT_CHARS = 8_000;

export type TeamsConversationType = 'channel' | 'personal' | 'groupChat' | 'unknown';

export type TeamsParsedAuthor = {
  teamsUserId: string | null;
  /** Directory object identifier — the only identity input allowed for linking. */
  aadObjectId: string | null;
  displayName: string | null;
  isBot: boolean;
};

export type TeamsConversationReference = {
  /** Verified address the connector posts to; never caller-supplied. */
  serviceUrl: string;
  conversationId: string;
  conversationType: TeamsConversationType;
  tenantId: string | null;
  teamId: string | null;
  channelId: string | null;
  /** Thread root: the activity id a reply attaches to. */
  threadRootId: string | null;
  /** Display names Teams sends with channel activities. */
  channelName: string | null;
  teamName: string | null;
};

export type TeamsParsedMessage = {
  kind: 'message';
  surface: TeamsSurface;
  activityId: string;
  conversationType: TeamsConversationType;
  conversation: TeamsConversationReference;
  author: TeamsParsedAuthor;
  botAppId: string | null;
  text: string;
  mentionsApp: boolean;
  mentionFacts: Array<{ id: string; name: string | null }>;
  replyToId: string | null;
  receivedAt: string;
};

export type TeamsParsedLifecycle = {
  kind: 'lifecycle';
  action: 'add' | 'remove' | 'unknown';
  tenantId: string | null;
  conversationId: string | null;
  author: TeamsParsedAuthor;
};

export type TeamsIgnoredActivity = {
  kind: 'ignored';
  reason: 'activity_type' | 'unsupported_surface' | 'missing_identity';
};

export type TeamsParseResult = TeamsParsedMessage | TeamsParsedLifecycle | TeamsIgnoredActivity;

/** Any parsed activity, including one that is deliberately not a prompt. */
export type TeamsParsedActivity = TeamsParseResult;

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** Bot Framework identifies a bot recipient as `28:<app id>`. */
export function normalizeBotId(value: string | null): string | null {
  if (!value) return null;
  return value.startsWith('28:') ? value.slice(3) : value;
}

/** Remove `<at>…</at>` markup and collapse whitespace; never re-order content. */
export function normalizeTeamsText(raw: string): string {
  return raw
    .replace(/<at[^>]*>[\s\S]*?<\/at>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TEAMS_ACTIVITY_MAX_TEXT_CHARS);
}

function conversationTypeOf(
  conversation: Raw | null,
  channelData: Raw | null,
): TeamsConversationType {
  const declared = asString(conversation?.conversationType);
  if (declared === 'channel' || declared === 'personal') return declared;
  if (declared === 'groupChat') return 'groupChat';
  if (channelData?.team || channelData?.channel) return 'channel';
  return 'unknown';
}

function mentionEntities(raw: Raw): Array<{ id: string; name: string | null }> {
  const entities = Array.isArray(raw.entities) ? raw.entities : [];
  const facts: Array<{ id: string; name: string | null }> = [];
  for (const entity of entities) {
    const record = asRecord(entity);
    if (!record || record.type !== 'mention') continue;
    const mentioned = asRecord(record.mentioned);
    const id = asString(mentioned?.id);
    if (!id) continue;
    facts.push({ id, name: asString(mentioned?.name) });
  }
  return facts;
}

/**
 * Parse one Bot Framework activity. Anything that is not a human message on a
 * supported surface is classified, not guessed: lifecycle events update
 * metadata, edits/deletes/reactions/typing are ignored.
 */
export function parseTeamsActivity(raw: unknown): TeamsParseResult {
  const activity = asRecord(raw);
  if (!activity) return { kind: 'ignored', reason: 'missing_identity' };

  const type = asString(activity.type);
  const from = asRecord(activity.from);
  const author: TeamsParsedAuthor = {
    teamsUserId: asString(from?.id),
    aadObjectId: asString(from?.aadObjectId),
    displayName: asString(from?.name),
    isBot: from?.role === 'bot' || from?.role === 'botframework',
  };

  if (type === 'installationUpdate') {
    const action = asString(activity.action);
    return {
      kind: 'lifecycle',
      action: action === 'add' ? 'add' : action === 'remove' ? 'remove' : 'unknown',
      tenantId: asString(asRecord(asRecord(activity.channelData)?.tenant)?.id),
      conversationId: asString(asRecord(activity.conversation)?.id),
      author,
    };
  }

  if (type !== 'message') return { kind: 'ignored', reason: 'activity_type' };

  const activityId = asString(activity.id);
  const serviceUrl = asString(activity.serviceUrl);
  const conversation = asRecord(activity.conversation);
  const conversationId = asString(conversation?.id);
  if (!activityId || !serviceUrl || !conversationId) {
    return { kind: 'ignored', reason: 'missing_identity' };
  }

  const channelData = asRecord(activity.channelData);
  const conversationType = conversationTypeOf(conversation, channelData);
  if (conversationType === 'groupChat' || conversationType === 'unknown') {
    return { kind: 'ignored', reason: 'unsupported_surface' };
  }

  const tenant = asString(conversation?.tenantId) ?? asString(asRecord(channelData?.tenant)?.id);
  const teamId = asString(asRecord(channelData?.team)?.id);
  const teamName = asString(asRecord(channelData?.team)?.name);
  const channelId = asString(asRecord(channelData?.channel)?.id);
  const channelName = asString(asRecord(channelData?.channel)?.name);
  if (conversationType === 'channel' && (!tenant || !teamId || !channelId)) {
    return { kind: 'ignored', reason: 'missing_identity' };
  }

  const botAppId = normalizeBotId(asString(asRecord(activity.recipient)?.id));
  const mentions = mentionEntities(activity);
  const mentionsApp = mentions.some((mention) => normalizeBotId(mention.id) === botAppId);

  const replyToId = asString(activity.replyToId);
  // Teams web sometimes omits replyToId on thread replies and only marks the
  // thread in the conversation id (`19:…@thread.tacv2;messageid=<root>`).
  const conversationRoot = /;messageid=([^;]+)/i.exec(conversationId)?.[1] ?? null;
  const text = normalizeTeamsText(asString(activity.text) ?? '');

  return {
    kind: 'message',
    surface: conversationType === 'channel' ? 'channel' : 'personal',
    activityId,
    conversationType,
    conversation: {
      serviceUrl,
      conversationId,
      conversationType,
      tenantId: tenant ?? null,
      teamId: teamId ?? null,
      channelId: channelId ?? null,
      threadRootId: replyToId ?? conversationRoot ?? activityId,
      channelName: channelName ?? null,
      teamName: teamName ?? null,
    },
    author,
    botAppId,
    text,
    mentionsApp,
    mentionFacts: mentions,
    replyToId,
    receivedAt: asString(activity.timestamp) ?? new Date(0).toISOString(),
  };
}

/** Empty mention or greeting-only turn: guidance, never a run. */
export function isGuidanceOnly(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  if (!trimmed) return true;
  return /^(hi|hello|hey|help|ping|thanks|thank you|good (morning|afternoon|evening))[\s!.,?]*$/.test(
    trimmed,
  );
}

// ── Inbound token validation ────────────────────────────────────────────────

export type TeamsTokenClaims = {
  aud: string | null;
  iss: string | null;
  exp: number | null;
  nbf: number | null;
  appid: string | null;
  serviceurl: string | null;
  tid: string | null;
};

export type TeamsTokenFailure =
  | 'missing_authorization'
  | 'malformed_token'
  | 'unknown_key'
  | 'bad_signature'
  | 'wrong_issuer'
  | 'wrong_audience'
  | 'expired'
  | 'not_yet_valid'
  | 'service_url_mismatch'
  | 'unknown_application'
  | 'wrong_tenant';

export type TeamsTokenValidation =
  | { ok: true; claims: TeamsTokenClaims }
  | { ok: false; reason: TeamsTokenFailure };

type JwtParts = {
  header: Record<string, unknown>;
  claims: TeamsTokenClaims;
  signingInput: Uint8Array;
  signature: Uint8Array;
};

function decodeBase64Url(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    return Uint8Array.from(Buffer.from(padded, 'base64'));
  } catch {
    return null;
  }
}

export function decodeTeamsTokenHeader(token: string): Record<string, unknown> | null {
  const part = token.split('.')[0];
  if (!part) return null;
  const bytes = decodeBase64Url(part);
  if (!bytes) return null;
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function decodeToken(token: string): JwtParts | null {
  const segments = token.split('.');
  if (segments.length !== 3) return null;
  const [rawHeader, rawClaims, rawSignature] = segments as [string, string, string];
  const headerBytes = decodeBase64Url(rawHeader);
  const claimsBytes = decodeBase64Url(rawClaims);
  const signature = decodeBase64Url(rawSignature);
  if (!headerBytes || !claimsBytes || !signature) return null;
  let header: Record<string, unknown>;
  let payload: Raw;
  try {
    header = JSON.parse(Buffer.from(headerBytes).toString('utf8')) as Record<string, unknown>;
    payload = JSON.parse(Buffer.from(claimsBytes).toString('utf8')) as Raw;
  } catch {
    return null;
  }
  const numeric = (value: unknown): number | null => (typeof value === 'number' ? value : null);
  return {
    header,
    claims: {
      aud: asString(payload.aud),
      iss: asString(payload.iss),
      exp: numeric(payload.exp),
      nbf: numeric(payload.nbf),
      appid: asString(payload.appid),
      serviceurl: asString(payload.serviceurl),
      tid: asString(payload.tid),
    },
    signingInput: Uint8Array.from(Buffer.from(`${rawHeader}.${rawClaims}`, 'utf8')),
    signature,
  };
}

/** Single-tenant service URLs end with the tenant id: /amer/<tenantId>/. */
function serviceUrlTenant(serviceUrl: string | null): string | null {
  if (!serviceUrl) return null;
  try {
    const last = new URL(serviceUrl).pathname.split('/').filter(Boolean).at(-1);
    return last && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(last)
      ? last.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

export type TeamsSignatureVerifier = (input: {
  keyId: string | null;
  signingInput: Uint8Array;
  signature: Uint8Array;
}) => Promise<boolean>;

/**
 * Validate a Bot Framework bearer token. Signature verification is injected so
 * the decision rules stay testable without a network or a key store; the
 * production verifier resolves published JWKS keys (see `createJwksVerifier`).
 */
export async function validateTeamsBotToken(input: {
  authorization: string | null;
  allowedAppIds: readonly string[];
  expectedAppId?: string | null;
  /** Tenant the payload names. A token minted for another tenant must not admit it. */
  expectedTenantId?: string | null;
  verifySignature: TeamsSignatureVerifier;
  now?: Date;
  maxClockSkewSeconds?: number;
  expectedServiceUrl?: string | null;
}): Promise<TeamsTokenValidation> {
  const header = input.authorization;
  if (!header) return { ok: false, reason: 'missing_authorization' };
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return { ok: false, reason: 'malformed_token' };

  const decoded = decodeToken(match[1] as string);
  if (!decoded) return { ok: false, reason: 'malformed_token' };

  const keyId = asString(decoded.header.kid);
  const alg = asString(decoded.header.alg);
  if (alg !== 'RS256') return { ok: false, reason: 'malformed_token' };

  const signatureOk = await input
    .verifySignature({
      keyId,
      signingInput: decoded.signingInput,
      signature: decoded.signature,
    })
    .catch(() => false);
  if (!signatureOk) return { ok: false, reason: keyId ? 'bad_signature' : 'unknown_key' };

  const { claims } = decoded;
  if (claims.iss !== TEAMS_BOT_ISSUER) return { ok: false, reason: 'wrong_issuer' };

  const allowed = new Set(input.allowedAppIds);
  const audienceOk = claims.aud !== null && allowed.has(claims.aud);
  const applicationOk = claims.appid === null || allowed.has(claims.appid);
  if (!audienceOk) return { ok: false, reason: 'wrong_audience' };
  if (!applicationOk) return { ok: false, reason: 'unknown_application' };
  if (input.expectedAppId && claims.aud !== input.expectedAppId) {
    return { ok: false, reason: 'unknown_application' };
  }
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const skew = input.maxClockSkewSeconds ?? TEAMS_MAX_CLOCK_SKEW_SECONDS;
  if (claims.exp === null) return { ok: false, reason: 'malformed_token' };
  if (claims.exp + skew < nowSeconds) return { ok: false, reason: 'expired' };
  if (claims.nbf !== null && claims.nbf - skew > nowSeconds) {
    return { ok: false, reason: 'not_yet_valid' };
  }

  if (
    input.expectedServiceUrl &&
    (!claims.serviceurl ||
      claims.serviceurl.replace(/\/$/, '') !== input.expectedServiceUrl.replace(/\/$/, ''))
  ) {
    return { ok: false, reason: 'service_url_mismatch' };
  }

  if (input.expectedTenantId) {
    // Single-tenant Bot Framework tokens omit `tid`; their service URL names
    // the tenant, and the service-URL check above already pinned it to the
    // activity. A multi-tenant token asserts `tid`, and that claim wins.
    const assertedTenant = claims.tid?.toLowerCase() ?? serviceUrlTenant(claims.serviceurl);
    if (assertedTenant !== input.expectedTenantId.toLowerCase()) {
      return { ok: false, reason: 'wrong_tenant' };
    }
  }

  return { ok: true, claims };
}

export type TeamsJwksFetcher = (url: string) => Promise<{
  status: number;
  json: () => Promise<unknown>;
}>;

type Jwk = { kid?: unknown; kty?: unknown; n?: unknown; e?: unknown; alg?: unknown };

const jwksCache = new Map<string, { keys: Jwk[]; fetchedAt: number }>();
const JWKS_TTL_MS = 60 * 60 * 1000;

/**
 * Production verifier: resolve the published key set through the Bot Framework
 * OpenID metadata document, cache it, and verify RS256 with WebCrypto.
 */
export function createJwksVerifier(options?: {
  fetchImpl?: TeamsJwksFetcher;
  metadataUrl?: string;
  now?: () => number;
}): TeamsSignatureVerifier {
  const fetchImpl: TeamsJwksFetcher =
    options?.fetchImpl ?? ((url) => fetch(url) as unknown as ReturnType<TeamsJwksFetcher>);
  const metadataUrl = options?.metadataUrl ?? TEAMS_BOT_OPENID_METADATA_URL;
  const now = options?.now ?? (() => Date.now());

  async function loadKeys(): Promise<Jwk[]> {
    const cached = jwksCache.get(metadataUrl);
    if (cached && now() - cached.fetchedAt < JWKS_TTL_MS) return cached.keys;

    const metadataResponse = await fetchImpl(metadataUrl);
    if (metadataResponse.status !== 200) return [];
    const metadata = (await metadataResponse.json()) as { jwks_uri?: unknown };
    const jwksUri = asString(metadata.jwks_uri);
    if (!jwksUri) return [];

    const keysResponse = await fetchImpl(jwksUri);
    if (keysResponse.status !== 200) return [];
    const body = (await keysResponse.json()) as { keys?: unknown };
    const keys = Array.isArray(body.keys) ? (body.keys as Jwk[]) : [];
    jwksCache.set(metadataUrl, { keys, fetchedAt: now() });
    return keys;
  }

  return async ({ keyId, signingInput, signature }) => {
    const keys = await loadKeys();
    const candidates = keyId ? keys.filter((key) => key.kid === keyId) : keys;
    for (const jwk of candidates) {
      if (jwk.kty !== 'RSA' || typeof jwk.n !== 'string' || typeof jwk.e !== 'string') continue;
      const key = await crypto.subtle.importKey(
        'jwk',
        { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      const ok = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        key,
        new Uint8Array(signature),
        new Uint8Array(signingInput),
      );
      if (ok) return true;
    }
    return false;
  };
}

// ── Outbound Bot Connector ───────────────────────────────────────────────────

export type TeamsMention = {
  /** Teams user id (`29:…`) or directory object id. */
  id: string;
  name: string;
};

/** A structured mention, so a non-member is omitted rather than plain text. */
export function buildTeamsMentionEntity(mention: TeamsMention): {
  type: 'mention';
  text: string;
  mentioned: { id: string; name: string };
} {
  return {
    type: 'mention',
    text: `<at>${mention.name}</at>`,
    mentioned: { id: mention.id, name: mention.name },
  };
}

export function buildTeamsSendRequest(input: {
  serviceUrl: string;
  conversationId: string;
  /** When set, the post is a reply inside this thread. */
  replyToActivityId?: string | null;
  text: string;
  mentions?: readonly TeamsMention[];
}): { method: 'POST'; url: string; body: string } {
  const base = input.serviceUrl.endsWith('/') ? input.serviceUrl : `${input.serviceUrl}/`;
  const conversation = encodeURIComponent(input.conversationId);
  const url = input.replyToActivityId
    ? `${base}v3/conversations/${conversation}/activities/${encodeURIComponent(input.replyToActivityId)}`
    : `${base}v3/conversations/${conversation}/activities`;

  const mentions = input.mentions ?? [];
  const body: Record<string, unknown> = {
    type: 'message',
    text: mentions.length
      ? `${mentions.map((mention) => `<at>${mention.name}</at>`).join(' ')} ${input.text}`.trim()
      : input.text,
  };
  if (mentions.length) body.entities = mentions.map(buildTeamsMentionEntity);
  return { method: 'POST', url, body: JSON.stringify(body) };
}

export type TeamsSendOutcome =
  | { kind: 'posted'; activityId: string }
  | { kind: 'rate_limited'; retryAfterSeconds: number | null }
  | { kind: 'rejected'; reason: string }
  | { kind: 'ambiguous'; reason: string };

/** The provider-returned activity id is the only proof a post landed. */
export function parseTeamsSendResult(input: {
  status: number;
  body: string;
  retryAfterSeconds?: number | null;
}): TeamsSendOutcome {
  if (input.status === 429) {
    return { kind: 'rate_limited', retryAfterSeconds: input.retryAfterSeconds ?? null };
  }
  if (input.status === 401 || input.status === 403) {
    return { kind: 'rejected', reason: 'unauthorized' };
  }
  if (input.status === 404) return { kind: 'rejected', reason: 'not_found' };
  if (input.status >= 500) return { kind: 'ambiguous', reason: `provider_${input.status}` };
  if (input.status >= 400) {
    let code = 'rejected';
    try {
      const parsed = JSON.parse(input.body) as { error?: { code?: unknown } };
      if (typeof parsed.error?.code === 'string') code = parsed.error.code;
    } catch {
      // Provider error bodies are best-effort; the status is authoritative.
    }
    return { kind: 'rejected', reason: code };
  }

  try {
    const parsed = JSON.parse(input.body) as { id?: unknown };
    if (typeof parsed.id === 'string' && parsed.id.length > 0) {
      return { kind: 'posted', activityId: parsed.id };
    }
  } catch {
    // Fall through: a 2xx without an identifier is not proof of a post.
  }
  return { kind: 'ambiguous', reason: 'missing_activity_id' };
}

/** Bot Connector posts are authenticated with a worker-only bearer token. */
export function withTeamsBotAuthorization(
  request: { method: string; url: string; body: string },
  token: string,
): { method: string; url: string; headers: Record<string, string>; body: string } {
  return {
    method: request.method,
    url: request.url,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: request.body,
  };
}

/**
 * Create the bot's 1:1 conversation with a known tenant member. Teams only
 * allows this when the app is installed for that person; a refusal is final,
 * not something a retry can fix.
 */
export function buildTeamsCreateConversationRequest(input: {
  serviceUrl: string;
  botAppId: string;
  tenantId: string;
  memberObjectId: string;
}): { method: 'POST'; url: string; body: string } {
  const botAppId = input.botAppId.trim();
  const tenantId = input.tenantId.trim();
  const memberObjectId = input.memberObjectId.trim();
  if (!botAppId || !tenantId || !memberObjectId) {
    throw new Error('Teams conversation creation needs a verified bot, tenant and member');
  }
  const base = input.serviceUrl.endsWith('/') ? input.serviceUrl : `${input.serviceUrl}/`;
  const body: Record<string, unknown> = {
    bot: { id: botAppId },
    isGroup: false,
    members: [{ id: memberObjectId }],
    tenantId,
    channelData: { tenant: { id: tenantId } },
  };
  return { method: 'POST', url: `${base}v3/conversations`, body: JSON.stringify(body) };
}

export type TeamsCreateConversationOutcome =
  | { kind: 'created'; conversationId: string }
  | { kind: 'rejected'; reason: string }
  | { kind: 'rate_limited'; retryAfterSeconds: number | null }
  | { kind: 'ambiguous'; reason: string };

export function parseTeamsCreateConversationResult(input: {
  status: number;
  body: string;
  retryAfterSeconds?: number | null;
}): TeamsCreateConversationOutcome {
  if (input.status === 429) {
    return { kind: 'rate_limited', retryAfterSeconds: input.retryAfterSeconds ?? null };
  }
  if (input.status === 401 || input.status === 403) {
    return { kind: 'rejected', reason: 'unauthorized' };
  }
  if (input.status === 404) return { kind: 'rejected', reason: 'not_found' };
  if (input.status >= 500) return { kind: 'ambiguous', reason: `provider_${input.status}` };
  if (input.status >= 400) {
    let code = 'rejected';
    try {
      const parsed = JSON.parse(input.body) as { error?: { code?: unknown } };
      if (typeof parsed.error?.code === 'string') code = parsed.error.code;
    } catch {
      // Provider error bodies are best-effort; the status is authoritative.
    }
    return { kind: 'rejected', reason: code };
  }
  try {
    const parsed = JSON.parse(input.body) as { id?: unknown };
    if (typeof parsed.id === 'string' && parsed.id.length > 0) {
      return { kind: 'created', conversationId: parsed.id };
    }
  } catch {
    // Fall through: a 2xx without a conversation id is not addressable.
  }
  return { kind: 'ambiguous', reason: 'missing_conversation_id' };
}
