import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONNECTION_HANDLE_VERSION,
  connectionHandleSecret,
  mintConnectionHandle,
  verifyConnectionHandle,
  verifyConnectionHandleDetailed,
} from '@headways/auth/connection-handle';
import { mintEgressProxyTicket } from '@headways/auth/egress-proxy-ticket';

const claims = { runId: 'run-1', connectionId: 'conn-1', principalUserId: 'user-1' };
const secret = 'test-handle-secret';
const t0 = 1_000_000;
const hourMs = 60 * 60 * 1000;

const savedEnv = {
  CONNECTION_HANDLE_SECRET: process.env.CONNECTION_HANDLE_SECRET,
  OAUTH_STATE_SECRET: process.env.OAUTH_STATE_SECRET,
};

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function sign(payload: unknown, signingSecret = secret): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', signingSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function payloadOf(token: string): { body: string; sig: string; decoded: Record<string, unknown> } {
  const dot = token.indexOf('.');
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  return { body, sig, decoded };
}

describe('connection_handle (T080) format and round-trip', () => {
  it('pins the handle version and round-trips claims through mint → verify', () => {
    expect(CONNECTION_HANDLE_VERSION).toBe(3);
    const h = mintConnectionHandle(claims, { secret });
    expect(verifyConnectionHandle(h, { secret })).toMatchObject(claims);
  });

  it('round-trips every optional claim', () => {
    const full = {
      ...claims,
      orgId: 'org-1',
      assignmentId: 'assign-1',
      assignmentGeneration: 7,
      organizationRun: true,
      actorMembershipGeneration: '7',
      actorPolicyGeneration: 'policy-42',
    };
    const h = mintConnectionHandle(full, { secret });
    expect(verifyConnectionHandle(h, { secret })).toEqual({
      v: CONNECTION_HANDLE_VERSION,
      aud: 'connector_handle',
      ...full,
    });
  });

  it('omits organizationRun unless it is true', () => {
    const h = mintConnectionHandle({ ...claims, organizationRun: false }, { secret });
    const verified = verifyConnectionHandle(h, { secret });
    expect(verified).not.toBeNull();
    expect(verified).not.toHaveProperty('organizationRun');
  });

  it('mints a base64url body and HMAC-SHA256 signature with the documented default 1h expiry', () => {
    const h = mintConnectionHandle(claims, { secret, now: t0 });
    expect(h).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const { body, sig, decoded } = payloadOf(h);
    expect(sig).toHaveLength(43);
    expect(sig).toBe(createHmac('sha256', secret).update(body).digest('base64url'));
    expect(decoded).toEqual({
      v: 3,
      aud: 'connector_handle',
      runId: 'run-1',
      connectionId: 'conn-1',
      principalUserId: 'user-1',
      exp: t0 + hourMs,
    });
  });
});

describe('connection_handle expiry and TTL', () => {
  it('stays valid past 15 minutes so long runs keep connector access', () => {
    const h = mintConnectionHandle(claims, { secret, now: t0 });
    expect(verifyConnectionHandle(h, { secret, now: t0 + 45 * 60_000 })).toMatchObject(claims);
    expect(verifyConnectionHandle(h, { secret, now: t0 + 61 * 60_000 })).toBeNull();
  });

  it('accepts a handle at exp and rejects it one millisecond after', () => {
    const h = mintConnectionHandle(claims, { secret, ttlSec: 60, now: t0 });
    expect(verifyConnectionHandle(h, { secret, now: t0 + 59_000 })).toMatchObject(claims);
    expect(verifyConnectionHandle(h, { secret, now: t0 + 60_000 })).toMatchObject(claims);
    expect(verifyConnectionHandle(h, { secret, now: t0 + 60_001 })).toBeNull();
    expect(verifyConnectionHandleDetailed(h, { secret, now: t0 + 60_001 })).toEqual({
      ok: false,
      reason: 'expired',
    });
  });

  it('honours a custom ttlSec relative to the injected clock', () => {
    const h = mintConnectionHandle(claims, { secret, ttlSec: 120, now: t0 });
    expect(payloadOf(h).decoded.exp).toBe(t0 + 120_000);
    expect(verifyConnectionHandle(h, { secret, now: t0 + 120_000 })).not.toBeNull();
    expect(verifyConnectionHandle(h, { secret, now: t0 + 120_001 })).toBeNull();
  });
});

describe('connection_handle signature and tamper rejection', () => {
  it('rejects a wrong secret', () => {
    const h = mintConnectionHandle(claims, { secret });
    expect(verifyConnectionHandle(h, { secret: 'other' })).toBeNull();
    expect(verifyConnectionHandleDetailed(h, { secret: 'other' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects a tampered payload even when the original signature is kept', () => {
    const h = mintConnectionHandle(claims, { secret });
    const { sig } = payloadOf(h);
    const forged = Buffer.from(
      JSON.stringify({ ...claims, connectionId: 'conn-EVIL', exp: Date.now() + 100000 }),
    ).toString('base64url');
    expect(verifyConnectionHandle(`${forged}.${sig}`, { secret })).toBeNull();
  });

  it('rejects a tampered signature', () => {
    const h = mintConnectionHandle(claims, { secret });
    const { body, sig } = payloadOf(h);
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
    expect(verifyConnectionHandle(`${body}.${flipped}`, { secret })).toBeNull();
  });

  it('rejects a truncated signature', () => {
    const h = mintConnectionHandle(claims, { secret });
    const { body, sig } = payloadOf(h);
    expect(verifyConnectionHandle(`${body}.${sig.slice(0, -1)}`, { secret })).toBeNull();
  });
});

describe('connection_handle scope and version rejection', () => {
  const exp = t0 + 60_000;

  it('rejects a handle signed for the egress-proxy audience', () => {
    const token = sign({
      v: CONNECTION_HANDLE_VERSION,
      aud: 'egress_proxy',
      ...claims,
      exp,
    });
    expect(verifyConnectionHandle(token, { secret, now: t0 })).toBeNull();
    expect(verifyConnectionHandleDetailed(token, { secret, now: t0 })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects a signed ticket-shaped payload (wrong version and audience)', () => {
    const token = sign({
      v: 2,
      aud: 'egress_proxy',
      sandboxId: 'sbx-1',
      principalUserId: 'user-1',
      exp,
    });
    expect(verifyConnectionHandle(token, { secret, now: t0 })).toBeNull();
  });

  it('rejects a real egress-proxy ticket minted with the same secret', () => {
    const ticket = mintEgressProxyTicket(
      { sandboxId: 'sbx-1', principalUserId: 'user-1' },
      { secret, now: t0 },
    );
    expect(verifyConnectionHandle(ticket, { secret, now: t0 })).toBeNull();
  });

  it('rejects a handle minted with an overridden version', () => {
    const token = mintConnectionHandle(
      { ...claims, v: 2, aud: 'connector_handle' },
      { secret, now: t0 },
    );
    expect(verifyConnectionHandle(token, { secret, now: t0 })).toBeNull();
  });

  it('rejects unversioned (legacy) and unsupported-version handles', () => {
    expect(verifyConnectionHandle(sign({ ...claims, exp }), { secret, now: t0 })).toBeNull();
    for (const v of [1, 2, 4, '3', null]) {
      expect(verifyConnectionHandle(sign({ ...claims, v, exp }), { secret, now: t0 })).toBeNull();
    }
  });

  it('rejects an explicit wrong audience even when the version matches', () => {
    expect(
      verifyConnectionHandle(
        sign({ ...claims, v: CONNECTION_HANDLE_VERSION, aud: 'connector', exp }),
        {
          secret,
          now: t0,
        },
      ),
    ).toBeNull();
  });
});

describe('connection_handle claim and malformed-input rejection', () => {
  const exp = t0 + 60_000;

  it('rejects signed payloads missing any required claim or expiry', () => {
    const cases: Record<string, unknown>[] = [
      { v: 3, connectionId: 'c', principalUserId: 'u', exp },
      { v: 3, runId: 'r', principalUserId: 'u', exp },
      { v: 3, runId: 'r', connectionId: 'c', exp },
      { v: 3, runId: 'r', connectionId: 'c', principalUserId: 'u' },
      { v: 3, runId: 'r', connectionId: 'c', principalUserId: 'u', exp: 'soon' },
      { v: 3, runId: '', connectionId: 'c', principalUserId: 'u', exp },
      { v: 3, runId: 'r', connectionId: '', principalUserId: 'u', exp },
      { v: 3, runId: 'r', connectionId: 'c', principalUserId: '', exp },
    ];
    for (const payload of cases) {
      expect(verifyConnectionHandle(sign(payload), { secret, now: t0 })).toBeNull();
      expect(verifyConnectionHandleDetailed(sign(payload), { secret, now: t0 })).toEqual({
        ok: false,
        reason: 'invalid',
      });
    }
  });

  it('rejects malformed tokens', () => {
    for (const token of ['', 'nodot', '.sig', 'body.', 'a.b.c']) {
      expect(verifyConnectionHandle(token, { secret })).toBeNull();
      expect(verifyConnectionHandleDetailed(token, { secret })).toEqual({
        ok: false,
        reason: 'invalid',
      });
    }
  });

  it('rejects signed non-object payloads and invalid JSON without throwing', () => {
    for (const payload of [null, [], 'claims', 42, true]) {
      const token = sign(payload);
      expect(verifyConnectionHandle(token, { secret, now: t0 })).toBeNull();
      expect(verifyConnectionHandleDetailed(token, { secret, now: t0 })).toEqual({
        ok: false,
        reason: 'invalid',
      });
    }
    const body = Buffer.from('{not-json').toString('base64url');
    const sig = createHmac('sha256', secret).update(body).digest('base64url');
    expect(verifyConnectionHandleDetailed(`${body}.${sig}`, { secret, now: t0 })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('distinguishes expiry from an invalid signature or shape', () => {
    const h = mintConnectionHandle(claims, { secret, ttlSec: 60, now: t0 });
    expect(verifyConnectionHandleDetailed(h, { secret, now: t0 + 61_000 })).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verifyConnectionHandleDetailed(h, { secret: 'other', now: t0 })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(verifyConnectionHandleDetailed('nodot', { secret, now: t0 })).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });
});

describe('connectionHandleSecret', () => {
  it('prefers CONNECTION_HANDLE_SECRET, falls back to OAUTH_STATE_SECRET, and throws when neither is set', () => {
    delete process.env.CONNECTION_HANDLE_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    expect(() => connectionHandleSecret()).toThrow(
      /CONNECTION_HANDLE_SECRET \(or OAUTH_STATE_SECRET\) not set/,
    );
    process.env.OAUTH_STATE_SECRET = 'oauth-fallback';
    expect(connectionHandleSecret()).toBe('oauth-fallback');
    process.env.CONNECTION_HANDLE_SECRET = 'handle-primary';
    expect(connectionHandleSecret()).toBe('handle-primary');
  });
});
