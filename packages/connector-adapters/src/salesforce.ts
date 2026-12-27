import { createSign, randomUUID } from 'node:crypto';
import type { ProviderRequest } from './types.js';

/**
 * Salesforce REST request builders (`https://{instance}/services/data/{v}`) for
 * the personal OAuth connector. The egress gateway injects the bearer token; the
 * runner owns the connection's instance host. Pure (no fetch, no credential) —
 * the same shape as gmail.ts / sharepoint.ts.
 *
 * The REST version is a config value (`configTemplate.apiVersion`, seeded
 * `v62.0`) so a Salesforce version retirement is a config bump, not a code
 * change. The org-variant JWT assertion signer lives here too, but the org
 * credential is exercised only by the validating mint at save time (FR-016).
 */

/** Default pinned REST API version; overridable per connection from config. */
export const SALESFORCE_DEFAULT_API_VERSION = 'v62.0';

// Object / flow / Apex API names: start with a letter, then word chars. Rejects
// path/query structure so a malformed name can't traverse to another endpoint.
const SALESFORCE_API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
// Salesforce record ids are 15- or 18-char case-sensitive alphanumeric. No path
// or query structure characters — a crafted id can't escape the sobject path.
const SALESFORCE_ID = /^[A-Za-z0-9]{15,18}$/;

function assertApiName(value: string, what: string): string {
  if (!SALESFORCE_API_NAME.test(value)) {
    throw new Error(`invalid salesforce ${what}: ${JSON.stringify(value)}`);
  }
  return value;
}

function assertRecordId(value: string): string {
  if (!SALESFORCE_ID.test(value)) {
    throw new Error(`invalid salesforce record id: ${JSON.stringify(value)}`);
  }
  return value;
}

// The connection's `instanceKey` is a bare host (`acme.my.salesforce.com`). A
// scheme prefix is tolerated for callers that pass a full URL, but anything with
// path/query structure is refused so the host can't be steered.
function normalizeInstanceHost(instance: string): string {
  const host = instance.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!host || !/^[A-Za-z0-9.-]+$/.test(host)) {
    throw new Error(`invalid salesforce instance host: ${JSON.stringify(instance)}`);
  }
  return host;
}

/**
 * Every op in `CONNECTOR_OPERATION_CATALOG['salesforce']`. `object` is a
 * Salesforce API name; `id` a Salesforce record id; `query`/`search` are encoded
 * query params only, never spliced into the path.
 */
export type SalesforceCall =
  | { op: 'soql_query'; query: string }
  | { op: 'soql_continue'; nextRecordsUrl: string }
  | { op: 'sosl_search'; search: string }
  | { op: 'record_get'; object: string; id: string; fields?: string[] }
  | { op: 'record_create'; object: string; values?: Record<string, unknown> }
  | { op: 'record_update'; object: string; id: string; values?: Record<string, unknown> }
  | { op: 'record_delete'; object: string; id: string }
  | { op: 'describe_object'; object: string }
  | { op: 'list_objects' }
  | { op: 'flow_invoke'; flowApiName: string; inputs?: Record<string, unknown> }
  | { op: 'apex_list' }
  | { op: 'apex_invoke'; className: string; inputs?: Record<string, unknown> };

/**
 * Build a Salesforce REST request for the egress gateway. `instance` is the
 * connection's `instanceKey` — the instance host from the token response.
 */
export function buildSalesforceRequest(
  call: SalesforceCall,
  instance: string,
  apiVersion: string = SALESFORCE_DEFAULT_API_VERSION,
): ProviderRequest {
  const host = normalizeInstanceHost(instance);
  const base = `https://${host}`;
  const data = `${base}/services/data/${apiVersion}`;

  switch (call.op) {
    case 'soql_query':
      return {
        method: 'GET',
        url: `${data}/query?${new URLSearchParams({ q: call.query })}`,
        headers: {},
      };
    case 'sosl_search':
      return {
        method: 'GET',
        url: `${data}/search?${new URLSearchParams({ q: call.search })}`,
        headers: {},
      };
    case 'soql_continue': {
      // The prior response's `nextRecordsUrl` is a full URL. Accept it only when
      // it points at THIS connection's instance host and the data path — a
      // hijacked paging URL can't steer the gateway at another org.
      let u: URL;
      try {
        u = new URL(call.nextRecordsUrl);
      } catch {
        throw new Error(
          `invalid salesforce nextRecordsUrl: ${JSON.stringify(call.nextRecordsUrl)}`,
        );
      }
      if (u.protocol !== 'https:' || u.host !== host || !u.pathname.startsWith('/services/data/')) {
        throw new Error(
          'salesforce nextRecordsUrl must be an https URL under the connection instance and /services/data/',
        );
      }
      return { method: 'GET', url: u.toString(), headers: {} };
    }
    case 'record_get': {
      const fields = call.fields?.length
        ? `?${new URLSearchParams({ fields: call.fields.join(',') })}`
        : '';
      return {
        method: 'GET',
        url: `${data}/sobjects/${assertApiName(call.object, 'object')}/${assertRecordId(call.id)}${fields}`,
        headers: {},
      };
    }
    case 'record_create':
      return {
        method: 'POST',
        url: `${data}/sobjects/${assertApiName(call.object, 'object')}`,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(call.values ?? {}),
      };
    case 'record_update':
      return {
        method: 'PATCH',
        url: `${data}/sobjects/${assertApiName(call.object, 'object')}/${assertRecordId(call.id)}`,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(call.values ?? {}),
      };
    case 'record_delete':
      return {
        method: 'DELETE',
        url: `${data}/sobjects/${assertApiName(call.object, 'object')}/${assertRecordId(call.id)}`,
        headers: {},
      };
    case 'describe_object':
      return {
        method: 'GET',
        url: `${data}/sobjects/${assertApiName(call.object, 'object')}/describe`,
        headers: {},
      };
    case 'list_objects':
      return { method: 'GET', url: `${data}/sobjects`, headers: {} };
    case 'flow_invoke':
      return {
        method: 'POST',
        url: `${data}/actions/custom/flow/${assertApiName(call.flowApiName, 'flow API name')}`,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inputs: [call.inputs ?? {}] }),
      };
    case 'apex_list':
      return { method: 'GET', url: `${data}/actions/custom/apex`, headers: {} };
    case 'apex_invoke':
      return {
        method: 'POST',
        url: `${data}/actions/custom/apex/${assertApiName(call.className, 'class name')}`,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inputs: [call.inputs ?? {}] }),
      };
  }
}

export type SalesforceLoginHost = 'login' | 'test';

export type SalesforceAssertionArgs = {
  /** Connected App consumer key — the JWT `iss`. */
  clientId: string;
  /** The pre-authorized integration username — the JWT `sub`. */
  subject: string;
  loginHost: SalesforceLoginHost;
  /** Optional My Domain host; overrides `loginHost` for the JWT `aud`. */
  loginDomain?: string;
  /** PEM RSA private key matching the certificate uploaded to the Connected App. */
  privateKey: string;
  /** Assertion lifetime in seconds; Salesforce caps at 5 min, default 3. */
  ttlSeconds?: number;
  /** Injected for tests; defaults to Date.now(). */
  nowMs?: number;
};

/**
 * Build an RS256-signed JWT assertion for Salesforce's JWT Bearer flow
 * (`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`). Node `crypto` only
 * — no new dependency. A malformed PEM key throws from `sign()`.
 */
export function buildSalesforceAssertion(args: SalesforceAssertionArgs): string {
  const nowSec = Math.floor((args.nowMs ?? Date.now()) / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const audienceHost = args.loginDomain ?? `${args.loginHost}.salesforce.com`;
  if (!/^[A-Za-z0-9.-]+\.salesforce\.com$/.test(audienceHost)) {
    throw new Error(`invalid salesforce login domain: ${JSON.stringify(audienceHost)}`);
  }
  const payload = {
    iss: args.clientId,
    sub: args.subject,
    aud: `https://${audienceHost}`,
    exp: nowSec + (args.ttlSeconds ?? 180),
    // Unique replay id; Salesforce ignores it, but IdPs that check `jti` won't.
    jti: randomUUID(),
  };
  const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const signingInput = `${encode(header)}.${encode(payload)}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(args.privateKey).toString('base64url');
  return `${signingInput}.${signature}`;
}
