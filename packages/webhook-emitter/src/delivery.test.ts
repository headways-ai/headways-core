import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliverWebhook } from './delivery.js';
import { verifyDeliverySignature } from './signature.js';

const lookupMock = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({
  lookup: (...args: unknown[]) => lookupMock(...args),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  lookupMock.mockReset();
});

const envelope = JSON.stringify({ type: 'run.completed', data: { org_id: 'org_1' } });
const secret = 'test-webhook-signing-secret-0123456789';
const eventId = 'evt_1';

describe('deliverWebhook', () => {
  it('posts a signed envelope with an injected test fetch and refuses redirects', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 200 }));
    const result = await deliverWebhook({
      url: 'https://example.invalid/hook',
      secret,
      eventId,
      body: envelope,
      fetchImpl,
    });
    expect(result).toEqual({ ok: true, status: 200 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example.invalid/hook');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.body).toBe(envelope);
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBe('application/json');
    expect(headers['webhook-id']).toBe(eventId);
    expect(headers['webhook-signature']).toMatch(/^v1,[0-9a-f]{64}$/);
    expect(
      verifyDeliverySignature({
        secret,
        body: envelope,
        'webhook-id': headers['webhook-id']!,
        'webhook-timestamp': headers['webhook-timestamp']!,
        'webhook-signature': headers['webhook-signature']!,
        toleranceSeconds: 300,
        now: Number(headers['webhook-timestamp']),
      }),
    ).toBe(true);
  });

  it('returns a non-2xx status without treating it as delivered', async () => {
    const result = await deliverWebhook({
      url: 'https://example.invalid/hook',
      secret,
      eventId,
      body: envelope,
      fetchImpl: async () => new Response('', { status: 503 }),
    });
    expect(result).toEqual({ ok: false, status: 503, error: 'non-2xx response' });
  });

  it('uses url-guard before a real send and refuses private or insecure destinations', async () => {
    const fetchStub = vi.fn(async () => new Response('', { status: 200 }));
    vi.stubGlobal('fetch', fetchStub);
    lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    const sent = await deliverWebhook({
      url: 'https://example.com/hook',
      secret,
      eventId,
      body: envelope,
    });
    expect(sent).toEqual({ ok: true, status: 200 });
    expect(lookupMock).toHaveBeenCalled();
    const [url, init] = fetchStub.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example.com/hook');
    expect(init.redirect).toBe('error');

    fetchStub.mockClear();
    lookupMock.mockResolvedValue([{ address: '10.0.0.7', family: 4 }]);
    expect(
      await deliverWebhook({
        url: 'https://private.example/hook',
        secret,
        eventId,
        body: envelope,
      }),
    ).toEqual({ ok: false, error: 'endpoint URL failed safety validation' });
    expect(fetchStub).not.toHaveBeenCalled();

    fetchStub.mockClear();
    lookupMock.mockClear();
    expect(
      await deliverWebhook({ url: 'http://example.com/hook', secret, eventId, body: envelope }),
    ).toEqual({ ok: false, error: 'endpoint URL failed safety validation' });
    expect(fetchStub).not.toHaveBeenCalled();
    expect(lookupMock).not.toHaveBeenCalled();
  });
});
