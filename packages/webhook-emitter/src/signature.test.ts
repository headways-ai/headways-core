import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signDelivery, verifyDeliverySignature } from './signature.js';

// Opaque test secret — deliberately NOT `whsec_`-prefixed, so secret scanners
// don't flag a fixture as a live Stripe/Standard-Webhooks key.
const SECRET = 'test-signing-secret-0123456789abcdef';

describe('Standard Webhooks v1 signature', () => {
  it('signs per scheme and verifies', () => {
    const body = JSON.stringify({ type: 'run.completed' });
    const sig = signDelivery({ secret: SECRET, body, timestamp: 1727000000, eventId: 'evt_1' });
    expect(sig['webhook-id']).toBe('evt_1');
    expect(sig['webhook-timestamp']).toBe('1727000000');
    expect(sig['webhook-signature']).toMatch(/^v1,[0-9a-f]{64}$/);
    const expected = createHmac('sha256', SECRET)
      .update('1727000000.' + body)
      .digest('hex');
    expect(sig['webhook-signature']).toBe(`v1,${expected}`);
    expect(
      verifyDeliverySignature({
        secret: SECRET,
        body,
        ...sig,
        toleranceSeconds: 300,
        now: 1727000000,
      }),
    ).toBe(true);
  });

  it('tampered body fails', () => {
    const body = JSON.stringify({ type: 'run.completed' });
    const sig = signDelivery({ secret: SECRET, body, timestamp: 1727000000, eventId: 'evt_1' });
    expect(
      verifyDeliverySignature({
        secret: SECRET,
        body: JSON.stringify({ type: 'run.failed' }),
        ...sig,
        toleranceSeconds: 300,
      }),
    ).toBe(false);
  });

  it('stale timestamp fails', () => {
    const body = '{}';
    const sig = signDelivery({ secret: SECRET, body, timestamp: 1727000000, eventId: 'evt_1' });
    expect(
      verifyDeliverySignature({
        secret: SECRET,
        body,
        ...sig,
        toleranceSeconds: 300,
        now: 1727000000 + 301,
      }),
    ).toBe(false);
  });

  it('wrong secret fails', () => {
    const body = '{}';
    const sig = signDelivery({ secret: SECRET, body, timestamp: 1727000000, eventId: 'evt_1' });
    expect(
      verifyDeliverySignature({
        secret: 'test-signing-secret-ffffffffffffffff',
        body,
        ...sig,
        toleranceSeconds: 300,
        now: 1727000000,
      }),
    ).toBe(false);
  });

  it('rotated secret signs new deliveries and old secret stops validating', () => {
    const body = '{}';
    const rotated = 'test-signing-secret-ffffffffffffffff';
    const sig = signDelivery({ secret: rotated, body, timestamp: 1727000000, eventId: 'evt_2' });
    expect(
      verifyDeliverySignature({
        secret: SECRET,
        body,
        ...sig,
        toleranceSeconds: 300,
        now: 1727000000,
      }),
    ).toBe(false);
    expect(
      verifyDeliverySignature({
        secret: rotated,
        body,
        ...sig,
        toleranceSeconds: 300,
        now: 1727000000,
      }),
    ).toBe(true);
  });
});
