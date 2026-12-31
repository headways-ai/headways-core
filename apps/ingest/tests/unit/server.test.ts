import { afterEach, describe, expect, it } from 'vitest';
import { computeEventId, EventType, SourceSystem } from '@headways/otel-schema';

import {
  createCoreIngestServer,
  normalize,
  type CoreIngestServerHandle,
} from '../../src/index.js';

function attr(key: string, value: string | number | boolean) {
  if (typeof value === 'string') return { key, value: { stringValue: value } };
  if (typeof value === 'number') return { key, value: { doubleValue: value } };
  return { key, value: { boolValue: value } };
}

const CLAUDE_RECORD = {
  timeUnixNano: '1700000000000000000',
  attributes: [
    attr('user.email', 'alice@example.com'),
    attr('session.id', 'sess-001'),
    attr('gen_ai.request.id', 'req-001'),
    attr('event.name', 'gen_ai.user.message'),
    attr('gen_ai.prompt', 'Hello Claude'),
    attr('gen_ai.usage.input_tokens', 10),
    attr('gen_ai.usage.output_tokens', 20),
    attr('gen_ai.request.model', 'claude-3-5-sonnet-20241022'),
  ],
};

const CHATGPT_LINE = {
  id: 'act-001',
  conversation_id: 'conv-001',
  message_id: 'msg-001',
  user_id: 'bob@example.com',
  role: 'user',
  content: 'Hello GPT',
  model: 'gpt-4o',
  created_at: 1700000000,
  usage: { prompt_tokens: 5, completion_tokens: 0 },
};

describe('createCoreIngestServer', () => {
  const handles: CoreIngestServerHandle[] = [];

  async function startServer(opts?: Parameters<typeof createCoreIngestServer>[0]) {
    const handle = createCoreIngestServer(opts);
    handles.push(handle);
    const addr = await handle.start({ host: '127.0.0.1', port: 0 });
    return { handle, url: addr.url };
  }

  afterEach(async () => {
    while (handles.length > 0) {
      const handle = handles.pop()!;
      await handle.close();
    }
  });

  it('re-exports normalize alongside createCoreIngestServer without binding on import', () => {
    expect(typeof createCoreIngestServer).toBe('function');
    expect(typeof normalize).toBe('function');
  });

  it('GET /health returns 200 ok and non-GET returns 405', async () => {
    const { url } = await startServer();

    const ok = await fetch(`${url}/health`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok' });

    const notAllowed = await fetch(`${url}/health`, { method: 'POST' });
    expect(notAllowed.status).toBe(405);
    expect(notAllowed.headers.get('allow')).toBe('GET');
  });

  it('GET /readyz returns 200 when ready and 503 when checkReady returns false or throws', async () => {
    const readySrv = await startServer({ checkReady: () => true });
    const readyRes = await fetch(`${readySrv.url}/readyz`);
    expect(readyRes.status).toBe(200);
    expect(await readyRes.json()).toEqual({ status: 'ready' });

    const falseSrv = await startServer({ checkReady: async () => false });
    const falseRes = await fetch(`${falseSrv.url}/readyz`);
    expect(falseRes.status).toBe(503);
    expect(await falseRes.json()).toEqual({ status: 'not_ready' });

    const throwSrv = await startServer({
      checkReady: async () => {
        throw new Error('db down');
      },
    });
    const throwRes = await fetch(`${throwSrv.url}/readyz`);
    expect(throwRes.status).toBe(503);
    expect(await throwRes.json()).toEqual({ status: 'not_ready' });
  });

  it('returns 404 for unknown paths', async () => {
    const { url } = await startServer();
    const res = await fetch(`${url}/unknown`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });

  it('enforces auth fail-closed (401) when verifyAuth is configured', async () => {
    const { url } = await startServer({
      verifyAuth: (req) => req.headers.authorization === 'Bearer valid-token',
    });

    const missing = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orgId: 'org-1',
        sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
        raw: CHATGPT_LINE,
      }),
    });
    expect(missing.status).toBe(401);

    const allowed = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        orgId: 'org-1',
        sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
        raw: CHATGPT_LINE,
      }),
    });
    expect(allowed.status).toBe(200);

    const throwAuthSrv = await startServer({
      verifyAuth: async () => {
        throw new Error('verifier crashed');
      },
    });
    const threw = await fetch(`${throwAuthSrv.url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orgId: 'org-1',
        sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
        raw: CHATGPT_LINE,
      }),
    });
    expect(threw.status).toBe(401);
  });

  it('rejects non-POST (405), non-JSON (415), and oversized body (413)', async () => {
    const { url } = await startServer({ maxBodyBytes: 64 });

    const wrongMethod = await fetch(`${url}/v1/ingest/normalize`, { method: 'GET' });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toBe('POST');

    const wrongType = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
    });
    expect(wrongType.status).toBe(415);

    const tooLarge = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ padding: 'x'.repeat(128) }),
    });
    expect(tooLarge.status).toBe(413);
  });

  it('rejects malformed JSON, unsupported sourceSystem, and invalid raw payloads with 400', async () => {
    const { url } = await startServer();

    const malformed = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    });
    expect(malformed.status).toBe(400);

    const unsupported = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orgId: 'org-1',
        sourceSystem: SourceSystem.OPENAI_CODEX,
        raw: CHATGPT_LINE,
      }),
    });
    expect(unsupported.status).toBe(400);
    expect(await unsupported.json()).toEqual({ error: 'unsupported_source_system' });

    const missingOrg = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orgId: '',
        sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
        raw: CHATGPT_LINE,
      }),
    });
    expect(missingOrg.status).toBe(400);

    const badRecord = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        orgId: 'org-1',
        sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
        raw: {},
      }),
    });
    expect(badRecord.status).toBe(400);
    expect(await badRecord.json()).toEqual({ error: 'normalization_failed' });
  });

  it('normalizes ChatGPT Enterprise records over HTTP', async () => {
    const { url } = await startServer();
    const expected = normalize('org-2', SourceSystem.CHATGPT_ENTERPRISE, CHATGPT_LINE)!;

    const res = await fetch(`${url}/v1/ingest/normalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        orgId: 'org-2',
        sourceSystem: SourceSystem.CHATGPT_ENTERPRISE,
        raw: CHATGPT_LINE,
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      eventId: string;
      event: Record<string, unknown>;
    };
    expect(body.eventId).toBe(computeEventId(expected));
    expect(body.event.sourceSystem).toBe(SourceSystem.CHATGPT_ENTERPRISE);
    expect(body.event.eventType).toBe(EventType.USER_PROMPT);
    expect(body.event.orgId).toBe('org-2');
    expect(body.event.userId).toBe('bob@example.com');
    expect(body.event.promptText).toBe('Hello GPT');
    expect(body.event.timestampMs).toBe('1700000000000');
  });

  it('normalizes Claude Code and Claude Cowork records over HTTP', async () => {
    const { url } = await startServer();

    for (const sourceSystem of [SourceSystem.CLAUDE_CODE, SourceSystem.CLAUDE_COWORK]) {
      const expected = normalize('org-1', sourceSystem, CLAUDE_RECORD)!;

      const res = await fetch(`${url}/v1/ingest/normalize`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          orgId: 'org-1',
          sourceSystem,
          raw: CLAUDE_RECORD,
        }),
      });

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        eventId: string;
        event: Record<string, unknown>;
      };
      expect(body.eventId).toBe(computeEventId(expected));
      expect(body.event.sourceSystem).toBe(sourceSystem);
      expect(body.event.eventType).toBe(EventType.USER_PROMPT);
      expect(body.event.userId).toBe('alice@example.com');
      expect(body.event.promptText).toBe('Hello Claude');
      expect(body.event.modelId).toBe('claude-3-5-sonnet-20241022');
      expect(body.event.timestampMs).toBe('1700000000000');
    }
  });
});
