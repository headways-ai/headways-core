import { generateKeyPairSync, createVerify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildSalesforceRequest,
  buildSalesforceAssertion,
  type SalesforceCall,
} from './salesforce.js';

const HOST = 'acme.my.salesforce.com';
const BASE = `https://${HOST}/services/data/v62.0`;

describe('buildSalesforceRequest — REST op shapes', () => {
  it('soql_query GETs /query with the encoded q param', () => {
    const req = buildSalesforceRequest({ op: 'soql_query', query: 'SELECT Id FROM Account' }, HOST);
    expect(req.method).toBe('GET');
    const url = new URL(req.url);
    expect(url.pathname).toBe('/services/data/v62.0/query');
    expect(url.searchParams.get('q')).toBe('SELECT Id FROM Account');
  });

  it('soql_query percent-encodes a query that would otherwise inject a param', () => {
    const req = buildSalesforceRequest(
      { op: 'soql_query', query: "SELECT Id FROM Account WHERE Name = 'a&b=c'" },
      HOST,
    );
    // The raw `&` never becomes a second query param.
    const url = new URL(req.url);
    expect(url.searchParams.get('q')).toBe("SELECT Id FROM Account WHERE Name = 'a&b=c'");
    expect(url.searchParams.getAll('q')).toHaveLength(1);
  });

  it('sosl_search GETs /search with the encoded q param', () => {
    const req = buildSalesforceRequest({ op: 'sosl_search', search: 'FIND {Acme}' }, HOST);
    expect(req.method).toBe('GET');
    const url = new URL(req.url);
    expect(url.pathname).toBe('/services/data/v62.0/search');
    expect(url.searchParams.get('q')).toBe('FIND {Acme}');
  });

  it('soql_continue GETs a nextRecordsUrl under the connection instance', () => {
    const next = `https://${HOST}/services/data/v62.0/query/01g00000ABC-2000`;
    const req = buildSalesforceRequest({ op: 'soql_continue', nextRecordsUrl: next }, HOST);
    expect(req.method).toBe('GET');
    expect(req.url).toBe(next);
  });

  it('record_get GETs /sobjects/{object}/{id} with optional fields', () => {
    const req = buildSalesforceRequest(
      { op: 'record_get', object: 'Account', id: '001000000000001AAA', fields: ['Id', 'Name'] },
      HOST,
    );
    const url = new URL(req.url);
    expect(url.pathname).toBe('/services/data/v62.0/sobjects/Account/001000000000001AAA');
    expect(url.searchParams.get('fields')).toBe('Id,Name');
  });

  it('record_create POSTs a JSON body to /sobjects/{object}', () => {
    const req = buildSalesforceRequest(
      { op: 'record_create', object: 'Task', values: { Subject: 'follow up' } },
      HOST,
    );
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`${BASE}/sobjects/Task`);
    expect(req.headers['content-type']).toBe('application/json');
    expect(JSON.parse(req.body!)).toEqual({ Subject: 'follow up' });
  });

  it('record_update PATCHes /sobjects/{object}/{id}', () => {
    const req = buildSalesforceRequest(
      { op: 'record_update', object: 'Task', id: '001000000000001AAA', values: { Subject: 'x' } },
      HOST,
    );
    expect(req.method).toBe('PATCH');
    expect(req.url).toBe(`${BASE}/sobjects/Task/001000000000001AAA`);
  });

  it('record_delete DELETEs /sobjects/{object}/{id}', () => {
    const req = buildSalesforceRequest(
      { op: 'record_delete', object: 'Task', id: '001000000000001AAA' },
      HOST,
    );
    expect(req.method).toBe('DELETE');
    expect(req.url).toBe(`${BASE}/sobjects/Task/001000000000001AAA`);
  });

  it('describe_object GETs /sobjects/{object}/describe', () => {
    const req = buildSalesforceRequest({ op: 'describe_object', object: 'Account' }, HOST);
    expect(req.method).toBe('GET');
    expect(req.url).toBe(`${BASE}/sobjects/Account/describe`);
  });

  it('list_objects GETs /sobjects', () => {
    const req = buildSalesforceRequest({ op: 'list_objects' }, HOST);
    expect(req.method).toBe('GET');
    expect(req.url).toBe(`${BASE}/sobjects`);
  });

  it('flow_invoke POSTs a Flow input array to /actions/custom/flow/{apiName}', () => {
    const req = buildSalesforceRequest(
      { op: 'flow_invoke', flowApiName: 'My_Flow', inputs: { who: 'acct' } },
      HOST,
    );
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`${BASE}/actions/custom/flow/My_Flow`);
    expect(JSON.parse(req.body!)).toEqual({ inputs: [{ who: 'acct' }] });
  });

  it('apex_list GETs the custom apex discovery endpoint', () => {
    const req = buildSalesforceRequest({ op: 'apex_list' }, HOST);
    expect(req.method).toBe('GET');
    expect(req.url).toBe(`${BASE}/actions/custom/apex`);
  });

  it('apex_invoke POSTs to /actions/custom/apex/{className}', () => {
    const req = buildSalesforceRequest(
      { op: 'apex_invoke', className: 'MyAction', inputs: { x: 1 } },
      HOST,
    );
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`${BASE}/actions/custom/apex/MyAction`);
    expect(JSON.parse(req.body!)).toEqual({ inputs: [{ x: 1 }] });
  });

  it('honors a per-connection apiVersion override', () => {
    const req = buildSalesforceRequest({ op: 'list_objects' }, HOST, 'v60.0');
    expect(req.url).toBe(`https://${HOST}/services/data/v60.0/sobjects`);
  });
});

describe('buildSalesforceRequest — injection guards', () => {
  it('rejects an object name with path structure', () => {
    expect(() =>
      buildSalesforceRequest(
        { op: 'describe_object', object: 'Account/../../secrets' } as SalesforceCall,
        HOST,
      ),
    ).toThrow(/invalid salesforce object/);
  });

  it('rejects an object name with query structure', () => {
    expect(() =>
      buildSalesforceRequest({ op: 'record_create', object: 'A?x=y' } as SalesforceCall, HOST),
    ).toThrow(/invalid salesforce object/);
  });

  it('rejects a record id outside the Salesforce id charset', () => {
    expect(() =>
      buildSalesforceRequest(
        { op: 'record_get', object: 'Account', id: '../../x' } as SalesforceCall,
        HOST,
      ),
    ).toThrow(/invalid salesforce record id/);
  });

  it('rejects a nextRecordsUrl at a different host (paging hijack)', () => {
    expect(() =>
      buildSalesforceRequest(
        { op: 'soql_continue', nextRecordsUrl: 'https://evil.example.com/services/data/v62.0/x' },
        HOST,
      ),
    ).toThrow(/nextRecordsUrl/);
  });

  it('rejects a nextRecordsUrl off the data path', () => {
    expect(() =>
      buildSalesforceRequest(
        { op: 'soql_continue', nextRecordsUrl: `https://${HOST}/other` },
        HOST,
      ),
    ).toThrow(/nextRecordsUrl/);
  });

  it('rejects a non-https nextRecordsUrl', () => {
    expect(() =>
      buildSalesforceRequest(
        { op: 'soql_continue', nextRecordsUrl: `http://${HOST}/services/data/v62.0/x` },
        HOST,
      ),
    ).toThrow(/nextRecordsUrl/);
  });

  it('rejects a malformed instance host', () => {
    expect(() => buildSalesforceRequest({ op: 'list_objects' }, 'evil.com/path')).toThrow(
      /instance host/,
    );
  });
});

describe('buildSalesforceAssertion — JWT signer', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

  it('emits an RS256 assertion with the contract claim shape', () => {
    const nowMs = 1_700_000_000_000;
    const jwt = buildSalesforceAssertion({
      clientId: '3MVG9consumer',
      subject: 'integration@acme.com',
      loginHost: 'login',
      privateKey: pem,
      nowMs,
    });
    const [h, p, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(payload).toMatchObject({
      iss: '3MVG9consumer',
      sub: 'integration@acme.com',
      aud: 'https://login.salesforce.com',
      exp: Math.floor(nowMs / 1000) + 180,
    });
    expect(typeof payload.jti).toBe('string');
    expect(payload.jti.length).toBeGreaterThan(0);
    expect(s.length).toBeGreaterThan(0);
  });

  it('uses a fresh jti per assertion', () => {
    const mint = () =>
      JSON.parse(
        Buffer.from(
          buildSalesforceAssertion({
            clientId: 'cid',
            subject: 'user',
            loginHost: 'login',
            privateKey: pem,
            nowMs: Date.now(),
          }).split('.')[1]!,
          'base64url',
        ).toString(),
      ).jti;
    expect(mint()).not.toBe(mint());
  });

  it('signed with the private key and verifies against the public key', () => {
    const jwt = buildSalesforceAssertion({
      clientId: 'cid',
      subject: 'user',
      loginHost: 'test',
      privateKey: pem,
      nowMs: Date.now(),
    });
    const [h, p, s] = jwt.split('.');
    const ok = createVerify('RSA-SHA256')
      .update(`${h}.${p}`)
      .verify(publicKey, Buffer.from(s, 'base64url'));
    expect(ok).toBe(true);
  });

  it('points the audience at the sandbox token host for loginHost=test', () => {
    const jwt = buildSalesforceAssertion({
      clientId: 'cid',
      subject: 'user',
      loginHost: 'test',
      privateKey: pem,
      nowMs: Date.now(),
    });
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    expect(payload.aud).toBe('https://test.salesforce.com');
  });

  it('uses the My Domain as the audience when supplied', () => {
    const jwt = buildSalesforceAssertion({
      clientId: 'cid',
      subject: 'user',
      loginHost: 'test',
      loginDomain: 'acme--uat.sandbox.my.salesforce.com',
      privateKey: pem,
      nowMs: Date.now(),
    });
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    expect(payload.aud).toBe('https://acme--uat.sandbox.my.salesforce.com');
  });

  it('caps exp at now + ttlSeconds (default 3 min)', () => {
    const nowMs = 1_700_000_000_000;
    const jwt = buildSalesforceAssertion({
      clientId: 'cid',
      subject: 'user',
      loginHost: 'login',
      privateKey: pem,
      ttlSeconds: 120,
      nowMs,
    });
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    expect(payload.exp).toBe(Math.floor(nowMs / 1000) + 120);
  });

  it('rejects a malformed PEM key', () => {
    expect(() =>
      buildSalesforceAssertion({
        clientId: 'cid',
        subject: 'user',
        loginHost: 'login',
        privateKey: 'not-a-pem',
        nowMs: Date.now(),
      }),
    ).toThrow();
  });
});
