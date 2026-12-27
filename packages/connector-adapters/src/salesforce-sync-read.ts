/**
 * Trusted Salesforce read transport for Data Sync (v1). Only the worker holds
 * the credential: these helpers mint the JWT access token in memory and speak
 * the three allow-listed REST reads — Describe, Get Updated, Query.
 *
 * Every request is built from the selected connection's instance host and the
 * pinned API version. Continuation URLs are accepted only when they stay on
 * that host under `/services/data/`, redirects are refused outright, and no
 * provider body text ever reaches an error message.
 */
import { buildSalesforceAssertion } from './salesforce.js';
import {
  SALESFORCE_DEFAULT_API_VERSION,
  SALESFORCE_SYNC_REQUEST_TIMEOUT_MS,
} from './salesforce-sync-limits.js';

export type SalesforceReadErrorCode =
  | 'SOURCE_ACCESS_DENIED'
  | 'SOURCE_CONNECTION_UNAVAILABLE'
  | 'SOURCE_RATE_LIMITED'
  | 'SOURCE_TIMEOUT'
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_RESPONSE_INVALID'
  | 'SOURCE_WINDOW_TOO_DENSE'
  | 'QUERY_INVALID'
  | 'QUERY_UNSUPPORTED';

export class SalesforceReadError extends Error {
  readonly code: SalesforceReadErrorCode;
  readonly retryable: boolean;

  constructor(code: SalesforceReadErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'SalesforceReadError';
    this.code = code;
    this.retryable = retryable;
  }
}

export function isSalesforceReadError(err: unknown): err is SalesforceReadError {
  return err instanceof SalesforceReadError;
}

export type SalesforceSyncConnection = {
  /** Instance host from the connection (`acme.my.salesforce.com`). */
  instanceHost: string;
  /** Salesforce login host used when no My Domain is configured. */
  loginHost?: 'login' | 'test';
  /** Optional My Domain host — also the JWT audience. */
  loginDomain?: string;
  apiVersion?: string;
};

export type SalesforceDescribeField = {
  name: string;
  type: string;
  queryable: boolean;
  filterable: boolean;
  calculated: boolean;
  /** Objects a reference field points at; empty for anything not a lookup. */
  referenceTo: string[];
  /** Parent relationship name (`Account` for `AccountId`); null when not a lookup. */
  relationshipName: string | null;
};

export type SalesforceObjectDescribe = {
  name: string;
  queryable: boolean;
  replicateable: boolean;
  fields: SalesforceDescribeField[];
};

export type SalesforceIdentity = {
  organizationId: string;
  userId: string;
  username: string;
};

export type SalesforceGetUpdatedResult = {
  ids: string[];
  /** Provider coverage for the requested window; the only safe watermark. */
  latestDateCovered: string;
};

export type SalesforceSyncReader = {
  readonly apiVersion: string;
  readonly instanceHost: string;
  describeObject(object: string): Promise<SalesforceObjectDescribe>;
  /** Drain every Query page for a bounded SOQL statement. */
  queryRecords(soql: string, options?: { maxPages?: number }): Promise<Record<string, unknown>[]>;
  queryFirst(soql: string): Promise<Record<string, unknown> | null>;
  getUpdated(
    object: string,
    startIso: string,
    endIso: string,
    options?: { requireCoverage?: boolean },
  ): Promise<SalesforceGetUpdatedResult>;
  getIdentity(): Promise<SalesforceIdentity>;
};

const OBJECT_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const SALESFORCE_HOST = /^[A-Za-z0-9.-]+\.salesforce\.com$/;
const API_VERSION = /^v\d+\.\d+$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})$/;

function invalid(message: string): never {
  throw new SalesforceReadError('SOURCE_RESPONSE_INVALID', message);
}

function assertHost(raw: string, what: string): string {
  const host = raw
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (!SALESFORCE_HOST.test(host)) {
    throw new SalesforceReadError(
      'SOURCE_CONNECTION_UNAVAILABLE',
      `${what} is not a Salesforce host`,
    );
  }
  return host;
}

function assertObject(value: string): string {
  if (!OBJECT_NAME.test(value)) invalid('object name is not a Salesforce API name');
  return value;
}

function assertApiVersion(value: string): string {
  if (!API_VERSION.test(value)) invalid('API version is not a pinned Salesforce version');
  return value;
}

function assertIsoInstant(value: string, what: string): string {
  if (!ISO_INSTANT.test(value) || Number.isNaN(Date.parse(value))) {
    invalid(`${what} is not an ISO instant`);
  }
  return value;
}

function isSalesforceRecordId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{15,18}$/.test(value);
}

/** Allow-listed Salesforce error codes → the public category. */
function classifyQueryError(providerCode: string | null): SalesforceReadError {
  switch (providerCode) {
    case 'INVALID_TYPE':
    case 'INVALID_FIELD':
    case 'INVALID_FIELD_FOR_INSERT_UPDATE':
    case 'INVALID_QUERY_FILTER_OPERATOR':
    case 'INVALID_FILTER_VALUE':
    case 'INVALID_DATE':
    case 'MALFORMED_QUERY':
    case 'INVALID_QUERY_LOCATOR':
      return new SalesforceReadError('QUERY_INVALID', 'Salesforce rejected the query');
    case 'INSUFFICIENT_ACCESS':
    case 'INSUFFICIENT_ACCESS_OR_READONLY':
    case 'API_DISABLED_FOR_ORG':
      return new SalesforceReadError('SOURCE_ACCESS_DENIED', 'the integration user cannot read it');
    case 'REQUEST_LIMIT_EXCEEDED':
    case 'API_CURRENTLY_DISABLED':
      return new SalesforceReadError('SOURCE_RATE_LIMITED', 'Salesforce is throttling reads', true);
    // The replication feed refused the window as too large. Not retryable as-is:
    // the caller narrows the span, the same way it handles its own id cap.
    case 'EXCEEDED_ID_LIMIT':
      return new SalesforceReadError(
        'SOURCE_WINDOW_TOO_DENSE',
        'Salesforce returned more changes than one window can carry',
      );
    default:
      return new SalesforceReadError('SOURCE_UNAVAILABLE', 'Salesforce returned an error', true);
  }
}

type FetchLike = typeof fetch;

export type SalesforceSyncReaderOptions = {
  connection: SalesforceSyncConnection;
  accessToken: string;
  /** Injectable transport — worker-direct in prod, a fake in tests. */
  fetchImpl?: FetchLike;
  /** Charged once per physical attempt, before the request is sent. */
  charge?: () => Promise<void>;
  /** Absolute wall-clock deadline for the whole read (Check's 10 seconds). */
  deadlineMs?: number;
  /** Per-request socket ceiling. */
  timeoutMs?: number;
};

/**
 * Build a reader bound to one selected connection. Nothing about the target
 * host, version, or credential is taken from query text.
 */
export function createSalesforceSyncReader(
  options: SalesforceSyncReaderOptions,
): SalesforceSyncReader {
  const instanceHost = assertHost(options.connection.instanceHost, 'the connection instance');
  const apiVersion = assertApiVersion(
    options.connection.apiVersion ?? SALESFORCE_DEFAULT_API_VERSION,
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = `https://${instanceHost}/services/data/${apiVersion}`;
  const timeoutMs = options.timeoutMs ?? SALESFORCE_SYNC_REQUEST_TIMEOUT_MS;
  const describes = new Map<string, Promise<SalesforceObjectDescribe>>();

  function remainingMs(): number | null {
    if (options.deadlineMs == null) return null;
    return options.deadlineMs - Date.now();
  }

  async function call(
    url: string,
    init: { method: 'GET'; allowContinuation: boolean },
  ): Promise<Record<string, unknown>> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      invalid('request target is not a URL');
    }
    if (parsed.protocol !== 'https:' || parsed.host !== instanceHost) {
      invalid('request target left the connection instance');
    }
    const allowListed =
      parsed.pathname === '/services/oauth2/userinfo' ||
      parsed.pathname.startsWith(`/services/data/${apiVersion}/`);
    if (!allowListed) invalid('request target is not an allow-listed Salesforce path');
    if (init.allowContinuation && !parsed.pathname.startsWith('/services/data/')) {
      invalid('continuation target is not a Salesforce data path');
    }

    const left = remainingMs();
    if (left != null && left <= 0) {
      throw new SalesforceReadError('SOURCE_TIMEOUT', 'the Salesforce read deadline expired', true);
    }
    if (options.charge) await options.charge();

    let res: Response;
    try {
      res = await fetchImpl(parsed.toString(), {
        method: init.method,
        // Any redirect is a transport change Headways never asked for; refusing
        // them also keeps the bearer token from following a Location header.
        redirect: 'manual',
        signal: AbortSignal.timeout(
          left != null ? Math.max(1, Math.min(timeoutMs, left)) : timeoutMs,
        ),
        headers: { accept: 'application/json', authorization: `Bearer ${options.accessToken}` },
      });
    } catch (err) {
      const name = (err as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new SalesforceReadError('SOURCE_TIMEOUT', 'the Salesforce read timed out', true);
      }
      throw new SalesforceReadError(
        'SOURCE_UNAVAILABLE',
        'the Salesforce request could not be sent',
        true,
      );
    }

    if (res.status >= 300 && res.status < 400) {
      invalid('Salesforce returned a redirect; the read was refused');
    }
    const body = (await res.json().catch(() => null)) as unknown;
    if (res.status === 401) {
      throw new SalesforceReadError(
        'SOURCE_CONNECTION_UNAVAILABLE',
        'the Salesforce credential was rejected',
      );
    }
    if (res.status === 403) {
      throw new SalesforceReadError(
        'SOURCE_ACCESS_DENIED',
        'the integration user is not permitted to read this',
      );
    }
    if (res.status === 429) {
      throw new SalesforceReadError('SOURCE_RATE_LIMITED', 'Salesforce is throttling reads', true);
    }
    if (!res.ok) {
      const providerCode =
        Array.isArray(body) && body.length > 0 && typeof body[0] === 'object' && body[0] !== null
          ? (((body[0] as { errorCode?: unknown }).errorCode as string | undefined) ?? null)
          : typeof body === 'object' && body !== null
            ? (((body as { errorCode?: unknown }).errorCode as string | undefined) ?? null)
            : null;
      if (res.status === 400) throw classifyQueryError(providerCode);
      throw new SalesforceReadError('SOURCE_UNAVAILABLE', 'Salesforce returned an error', true);
    }
    if (body === null || typeof body !== 'object') {
      invalid('Salesforce returned a non-object body');
    }
    return body as Record<string, unknown>;
  }

  return {
    apiVersion,
    instanceHost,

    describeObject(object) {
      const name = assertObject(object);
      // Describe is per-run metadata: one call per object serves the resolver, the
      // field check, and every page, and a failed call is not cached.
      const key = name.toLowerCase();
      const cached = describes.get(key);
      if (cached) return cached;
      const opening = (async (): Promise<SalesforceObjectDescribe> => {
        const body = await call(`${base}/sobjects/${name}/describe`, {
          method: 'GET',
          allowContinuation: false,
        });
        const fields = Array.isArray(body.fields) ? body.fields : null;
        if (!fields) invalid('describe response has no field list');
        return {
          name: typeof body.name === 'string' ? body.name : name,
          queryable: body.queryable === true,
          replicateable: body.replicateable === true,
          fields: fields.map((raw) => {
            const field = (raw ?? {}) as Record<string, unknown>;
            if (typeof field.name !== 'string') invalid('describe field has no name');
            return {
              name: field.name,
              type: typeof field.type === 'string' ? field.type : '',
              // Salesforce field describe reports `filterable` but no `queryable`;
              // only an explicit false means the field cannot be selected.
              queryable: field.queryable !== false,
              filterable: field.filterable === true,
              calculated: field.calculated === true || field.calculatedFormula != null,
              referenceTo: Array.isArray(field.referenceTo)
                ? field.referenceTo.filter((entry): entry is string => typeof entry === 'string')
                : [],
              relationshipName:
                typeof field.relationshipName === 'string' && field.relationshipName
                  ? field.relationshipName
                  : null,
            };
          }),
        };
      })();
      describes.set(key, opening);
      opening.catch(() => describes.delete(key));
      return opening;
    },

    async queryRecords(soql, queryOptions = {}) {
      const maxPages = queryOptions.maxPages ?? 50;
      const records: Record<string, unknown>[] = [];
      let next: string | null = `${base}/query?${new URLSearchParams({ q: soql })}`;
      let continuation = false;
      for (let page = 0; page < maxPages; page += 1) {
        if (!next) invalid('query paging lost its target');
        const body = await call(next, { method: 'GET', allowContinuation: continuation });
        if (Array.isArray(body.records)) {
          for (const record of body.records) {
            if (record && typeof record === 'object')
              records.push(record as Record<string, unknown>);
          }
        }
        const nextRecordsUrl = body.nextRecordsUrl;
        if (body.done === true || nextRecordsUrl == null) return records;
        if (typeof nextRecordsUrl !== 'string') invalid('query nextRecordsUrl is not a string');
        // Salesforce returns a path-relative locator; resolve against the host.
        next = nextRecordsUrl.startsWith('/')
          ? `https://${instanceHost}${nextRecordsUrl}`
          : nextRecordsUrl;
        continuation = true;
      }
      throw new SalesforceReadError(
        'SOURCE_UNAVAILABLE',
        'query paging exceeded its page cap',
        true,
      );
    },

    async queryFirst(soql) {
      const records = await this.queryRecords(soql, { maxPages: 1 });
      return records[0] ?? null;
    },

    async getUpdated(object, startIso, endIso, readOptions = {}) {
      const name = assertObject(object);
      assertIsoInstant(startIso, 'the window start');
      assertIsoInstant(endIso, 'the window end');
      const params = new URLSearchParams({ start: startIso, end: endIso });
      const body = await call(`${base}/sobjects/${name}/updated/?${params}`, {
        method: 'GET',
        allowContinuation: false,
      });
      const ids = Array.isArray(body.ids) ? body.ids.filter(isSalesforceRecordId) : null;
      if (!ids) invalid('Get Updated response has no id list');
      const latestDateCovered = body.latestDateCovered;
      if (typeof latestDateCovered !== 'string') {
        invalid('Get Updated response has no latestDateCovered');
      }
      assertIsoInstant(latestDateCovered, 'latestDateCovered');
      const covered = Date.parse(latestDateCovered);
      // A coverage earlier than the requested window says the provider has not
      // replicated that far yet — retryable, and never a reason to move on.
      // A reachability probe or a baseline read takes the covered point as-is.
      if ((readOptions.requireCoverage ?? true) && covered < Date.parse(startIso)) {
        throw new SalesforceReadError(
          'SOURCE_UNAVAILABLE',
          'Salesforce replication has not covered the requested window yet',
          true,
        );
      }
      return {
        ids,
        latestDateCovered: new Date(covered).toISOString(),
      };
    },

    async getIdentity() {
      const body = await call(`https://${instanceHost}/services/oauth2/userinfo`, {
        method: 'GET',
        allowContinuation: false,
      });
      const organizationId = body.organization_id;
      const userId = body.user_id;
      const username = body.preferred_username;
      if (typeof organizationId !== 'string' || !organizationId) {
        invalid('userinfo has no organization_id');
      }
      if (typeof userId !== 'string' || !userId) invalid('userinfo has no user_id');
      return {
        organizationId,
        userId,
        username: typeof username === 'string' ? username : '',
      };
    },
  };
}

export type SalesforceTokenMintArgs = {
  /** Connected App consumer key — the JWT `iss`. */
  clientId: string;
  /** Pre-authorized integration username — the JWT `sub`. */
  subject: string;
  privateKey: string;
  loginHost: 'login' | 'test';
  loginDomain?: string;
  fetchImpl?: FetchLike;
  nowMs?: number;
};

/**
 * Mint an access token with the JWT bearer flow. The token lives only in the
 * caller's memory; the returned instance URL is re-validated by the caller.
 */
export async function mintSalesforceAccessToken(
  args: SalesforceTokenMintArgs,
): Promise<{ accessToken: string; instanceUrl: string }> {
  const loginDomain = args.loginDomain
    ? assertHost(args.loginDomain, 'the My Domain')
    : `${args.loginHost}.salesforce.com`;
  const fetchImpl = args.fetchImpl ?? fetch;
  const assertion = buildSalesforceAssertion({
    clientId: args.clientId,
    subject: args.subject,
    loginHost: args.loginHost,
    loginDomain: args.loginDomain,
    privateKey: args.privateKey,
    nowMs: args.nowMs,
  });
  let res: Response;
  try {
    res = await fetchImpl(`https://${loginDomain}/services/oauth2/token`, {
      method: 'POST',
      redirect: 'manual',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(SALESFORCE_SYNC_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new SalesforceReadError(
      'SOURCE_UNAVAILABLE',
      'the Salesforce token endpoint could not be reached',
      true,
    );
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    throw new SalesforceReadError(
      'SOURCE_CONNECTION_UNAVAILABLE',
      'Salesforce rejected the credential',
    );
  }
  const accessToken = body.access_token;
  const instanceUrl = body.instance_url;
  if (typeof accessToken !== 'string' || !accessToken || typeof instanceUrl !== 'string') {
    throw new SalesforceReadError(
      'SOURCE_CONNECTION_UNAVAILABLE',
      'Salesforce returned no usable credential',
    );
  }
  let host: string;
  try {
    host = new URL(instanceUrl).host;
  } catch {
    throw new SalesforceReadError(
      'SOURCE_RESPONSE_INVALID',
      'Salesforce returned a bad instance URL',
    );
  }
  assertHost(host, 'the Salesforce instance');
  return { accessToken, instanceUrl };
}
