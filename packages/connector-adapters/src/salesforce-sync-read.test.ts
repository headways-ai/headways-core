/**
 * Restricted Salesforce read transport. Pins the exact request
 * shapes, the connection-scoped locator rules, the deadline, and the sanitized
 * error categories the Check and sync paths depend on.
 */
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createSalesforceSyncReader,
  isSalesforceReadError,
  mintSalesforceAccessToken,
  SalesforceReadError,
} from './salesforce-sync-read.js';

const HOST = 'acme.my.salesforce.com';
const { privateKey: TEST_PRIVATE_KEY } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_PEM = TEST_PRIVATE_KEY.export({ type: 'pkcs8', format: 'pem' }).toString();
const BASE = `https://${HOST}/services/data/v62.0`;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function reader(
  fetchImpl: typeof fetch,
  overrides: Partial<Parameters<typeof createSalesforceSyncReader>[0]> = {},
) {
  return createSalesforceSyncReader({
    connection: { instanceHost: HOST, loginHost: 'login' },
    accessToken: 'tok',
    fetchImpl,
    ...overrides,
  });
}

async function codeOf(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (err) {
    if (isSalesforceReadError(err)) return err.code;
    throw err;
  }
  throw new Error('expected a SalesforceReadError');
}

describe('createSalesforceSyncReader — fixed routes', () => {
  it('describes the object at the instance/version-scoped path', async () => {
    const calls: string[] = [];
    const r = reader((async (url: string) => {
      calls.push(url);
      return jsonResponse({
        name: 'Account',
        queryable: true,
        replicateable: true,
        fields: [
          { name: 'Id', type: 'id', queryable: true, filterable: true },
          { name: 'Name', type: 'string', queryable: true, filterable: true },
          { name: 'Formula__c', type: 'string', calculatedFormula: 'x' },
        ],
      });
    }) as typeof fetch);
    const describe = await r.describeObject('Account');
    expect(calls).toEqual([`${BASE}/sobjects/Account/describe`]);
    expect(describe.queryable).toBe(true);
    expect(describe.replicateable).toBe(true);
    expect(describe.fields.find((f) => f.name === 'Formula__c')?.calculated).toBe(true);
  });

  it('queries with the encoded q parameter', async () => {
    const calls: string[] = [];
    const r = reader((async (url: string) => {
      calls.push(url);
      return jsonResponse({ done: true, records: [{ Id: '001000000000000AAA' }] });
    }) as typeof fetch);
    const records = await r.queryRecords("SELECT Id FROM Account WHERE Name = 'a&b'");
    const url = new URL(calls[0]!);
    expect(url.pathname).toBe('/services/data/v62.0/query');
    expect(url.searchParams.get('q')).toBe("SELECT Id FROM Account WHERE Name = 'a&b'");
    expect(records).toHaveLength(1);
  });

  it('resolves a relative locator on the connection instance and drains it', async () => {
    const calls: string[] = [];
    const r = reader((async (url: string) => {
      calls.push(url);
      if (calls.length === 1) {
        return jsonResponse({
          done: false,
          nextRecordsUrl: '/services/data/v62.0/query/01g-2000',
          records: [{ Id: '001000000000000AAA' }],
        });
      }
      return jsonResponse({ done: true, records: [{ Id: '001000000000000BBB' }] });
    }) as typeof fetch);
    const records = await r.queryRecords('SELECT Id FROM Account');
    expect(calls[1]).toBe(`${BASE}/query/01g-2000`);
    expect(records.map((r) => r.Id)).toEqual(['001000000000000AAA', '001000000000000BBB']);
  });

  it('refuses an absolute continuation that leaves the connection instance', async () => {
    const r = reader((async () =>
      jsonResponse({
        done: false,
        nextRecordsUrl: 'https://evil.example.com/services/data/v62.0/query/01g',
        records: [],
      })) as typeof fetch);
    expect(await codeOf(() => r.queryRecords('SELECT Id FROM Account'))).toBe(
      'SOURCE_RESPONSE_INVALID',
    );
  });

  it('refuses a Salesforce redirect instead of following it', async () => {
    const r = reader(
      (async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://elsewhere.example.com/steal' },
        })) as typeof fetch,
    );
    expect(await codeOf(() => r.describeObject('Account'))).toBe('SOURCE_RESPONSE_INVALID');
  });

  it('requests Get Updated for the exact object and window', async () => {
    const calls: string[] = [];
    const r = reader((async (url: string) => {
      calls.push(url);
      return jsonResponse({
        ids: ['001000000000000AAA'],
        latestDateCovered: '2026-12-01T12:00:00.000+0000',
      });
    }) as typeof fetch);
    const result = await r.getUpdated(
      'Account',
      '2026-12-01T00:00:00.000Z',
      '2026-12-01T13:00:00.000Z',
    );
    const url = new URL(calls[0]!);
    expect(url.pathname).toBe('/services/data/v62.0/sobjects/Account/updated/');
    expect(url.searchParams.get('start')).toBe('2026-12-01T00:00:00.000Z');
    expect(url.searchParams.get('end')).toBe('2026-12-01T13:00:00.000Z');
    expect(result.ids).toEqual(['001000000000000AAA']);
    expect(result.latestDateCovered).toBe('2026-12-01T12:00:00.000Z');
  });

  it('treats coverage that predates the requested window as retryable', async () => {
    const r = reader((async () =>
      jsonResponse({
        ids: [],
        latestDateCovered: '2026-11-01T00:00:00.000Z',
      })) as typeof fetch);
    expect(
      await codeOf(() => r.getUpdated('Account', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')),
    ).toBe('SOURCE_UNAVAILABLE');
  });

  it('reports the attested organization and integration user', async () => {
    const calls: string[] = [];
    const r = reader((async (url: string) => {
      calls.push(url);
      return jsonResponse({
        organization_id: '00D000000000001',
        user_id: '005000000000001',
        preferred_username: 'integration@acme.com',
      });
    }) as typeof fetch);
    const identity = await r.getIdentity();
    expect(calls).toEqual([`https://${HOST}/services/oauth2/userinfo`]);
    expect(identity).toEqual({
      organizationId: '00D000000000001',
      userId: '005000000000001',
      username: 'integration@acme.com',
    });
  });

  it('rejects an instance host that is not Salesforce', () => {
    expect(() =>
      createSalesforceSyncReader({
        connection: { instanceHost: 'evil.example.com' },
        accessToken: 'tok',
        fetchImpl: fetch,
      }),
    ).toThrow(SalesforceReadError);
  });
});

describe('createSalesforceSyncReader — deadlines and budgets', () => {
  it('charges every physical attempt, including continuations', async () => {
    let charges = 0;
    const r = reader(
      (async (url: string) =>
        url.includes('/query/')
          ? jsonResponse({ done: true, records: [] })
          : jsonResponse({
              done: false,
              nextRecordsUrl: '/services/data/v62.0/query/1',
              records: [],
            })) as typeof fetch,
      { charge: async () => void (charges += 1) },
    );
    await r.queryRecords('SELECT Id FROM Account');
    expect(charges).toBe(2);
  });

  it('does not send a request once the deadline has passed', async () => {
    let calls = 0;
    const r = reader(
      (async () => {
        calls += 1;
        return jsonResponse({ fields: [] });
      }) as typeof fetch,
      { deadlineMs: Date.now() - 1 },
    );
    expect(await codeOf(() => r.describeObject('Account'))).toBe('SOURCE_TIMEOUT');
    expect(calls).toBe(0);
  });

  it('maps an aborted fetch to a retryable timeout', async () => {
    const r = reader((async () => {
      throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
    }) as typeof fetch);
    const err = await r.describeObject('Account').catch((e: unknown) => e);
    expect(isSalesforceReadError(err)).toBe(true);
    expect((err as SalesforceReadError).code).toBe('SOURCE_TIMEOUT');
    expect((err as SalesforceReadError).retryable).toBe(true);
  });
});

describe('createSalesforceSyncReader — sanitized failures', () => {
  it('treats a provider window overflow as retryable-by-narrowing, not transient', async () => {
    const r = reader((async () =>
      jsonResponse([{ errorCode: 'EXCEEDED_ID_LIMIT' }], 400)) as unknown as typeof fetch);
    const err = await r
      .getUpdated('Account', '2026-12-01T00:00:00Z', '2026-12-01T00:01:00Z')
      .catch((e: unknown) => e);
    expect(isSalesforceReadError(err)).toBe(true);
    expect((err as SalesforceReadError).code).toBe('SOURCE_WINDOW_TOO_DENSE');
    // Retrying the same window cannot succeed; the caller halves it instead.
    expect((err as SalesforceReadError).retryable).toBe(false);
  });

  it('classifies credentials, access, throttling, query, and availability', async () => {
    const cases: Array<[number, unknown, string]> = [
      [401, [{ errorCode: 'INVALID_SESSION_ID' }], 'SOURCE_CONNECTION_UNAVAILABLE'],
      [403, [{ errorCode: 'INSUFFICIENT_ACCESS' }], 'SOURCE_ACCESS_DENIED'],
      [429, [{ errorCode: 'REQUEST_LIMIT_EXCEEDED' }], 'SOURCE_RATE_LIMITED'],
      [400, [{ errorCode: 'MALFORMED_QUERY', message: 'secret soql' }], 'QUERY_INVALID'],
      [400, [{ errorCode: 'INVALID_TYPE', message: 'secret soql' }], 'QUERY_INVALID'],
      // The replication feed's own ceiling is its own outcome, not "unavailable".
      [400, [{ errorCode: 'EXCEEDED_ID_LIMIT' }], 'SOURCE_WINDOW_TOO_DENSE'],
      [500, { message: 'stack trace' }, 'SOURCE_UNAVAILABLE'],
    ];
    for (const [status, body, expected] of cases) {
      const r = reader((async () => jsonResponse(body, status)) as typeof fetch);
      const err = await r.queryRecords('SELECT Id FROM Account').catch((e: unknown) => e);
      expect(isSalesforceReadError(err)).toBe(true);
      expect((err as SalesforceReadError).code).toBe(expected);
      // Provider text never reaches the message.
      expect((err as SalesforceReadError).message).not.toContain('secret soql');
      expect((err as SalesforceReadError).message).not.toContain('stack trace');
    }
  });
});

describe('mintSalesforceAccessToken', () => {
  it('posts the JWT assertion to the My Domain and returns the instance', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await mintSalesforceAccessToken({
      clientId: 'client',
      subject: 'integration@acme.com',
      privateKey: TEST_PEM,
      loginHost: 'login',
      loginDomain: 'acme.my.salesforce.com',
      fetchImpl: (async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return jsonResponse({
          access_token: 'at',
          instance_url: `https://${HOST}`,
        });
      }) as typeof fetch,
    });
    expect(calls[0]?.url).toBe('https://acme.my.salesforce.com/services/oauth2/token');
    const body = new URLSearchParams(String(calls[0]?.init?.body));
    expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(body.get('assertion')).toBeTruthy();
    expect(result).toEqual({ accessToken: 'at', instanceUrl: `https://${HOST}` });
  });

  it('rejects a non-Salesforce instance URL from the token response', async () => {
    const err = await mintSalesforceAccessToken({
      clientId: 'client',
      subject: 'integration@acme.com',
      privateKey: TEST_PEM,
      loginHost: 'login',
      fetchImpl: (async () =>
        jsonResponse({
          access_token: 'at',
          instance_url: 'https://evil.example.com',
        })) as typeof fetch,
    }).catch((e: unknown) => e);
    expect(isSalesforceReadError(err)).toBe(true);
    expect((err as SalesforceReadError).code).toBe('SOURCE_CONNECTION_UNAVAILABLE');
  });

  it('maps an invalid_grant to a connection failure without echoing the body', async () => {
    const err = await mintSalesforceAccessToken({
      clientId: 'client',
      subject: 'integration@acme.com',
      privateKey: TEST_PEM,
      loginHost: 'test',
      fetchImpl: (async () =>
        jsonResponse(
          { error: 'invalid_grant', error_description: 'user not pre-authorized' },
          400,
        )) as typeof fetch,
    }).catch((e: unknown) => e);
    expect((err as SalesforceReadError).code).toBe('SOURCE_CONNECTION_UNAVAILABLE');
    expect((err as SalesforceReadError).message).not.toContain('pre-authorized');
  });
});
