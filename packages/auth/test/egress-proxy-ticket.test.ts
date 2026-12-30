import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EGRESS_PROXY_TICKET_VERSION,
  egressProxyTicketSecret,
  mintEgressProxyTicket,
  verifyEgressProxyTicket,
} from '@headways/auth/egress-proxy-ticket';
import { mintConnectionHandle } from '@headways/auth/connection-handle';

const secret = 'unit-secret';
const t0 = 1_700_000_000_000;
const dayMs = 24 * 60 * 60 * 1000;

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

describe('egress-proxy-ticket format and round-trip', () => {
  it('pins the ticket version and round-trips claims', () => {
    expect(EGRESS_PROXY_TICKET_VERSION).toBe(2);
    const t = mintEgressProxyTicket({ sandboxId: 'sbx_1', principalUserId: 'u1' }, { secret });
    expect(verifyEgressProxyTicket(t, { secret })).toMatchObject({
      sandboxId: 'sbx_1',
      principalUserId: 'u1',
    });
  });

  it('round-trips every optional claim', () => {
    const claims = {
      sandboxId: 'sbx_1',
      principalUserId: 'u1',
      orgId: 'org-1',
      actorMembershipGeneration: '12',
      actorPolicyGeneration: 'policy-9',
      runId: 'run-1',
      slotAssignment: 'slot-a',
      bootstrap: true,
    };
    const t = mintEgressProxyTicket(claims, { secret });
    expect(verifyEgressProxyTicket(t, { secret })).toEqual({
      v: EGRESS_PROXY_TICKET_VERSION,
      aud: 'egress_proxy',
      ...claims,
      exp: expect.any(Number),
    });
  });

  it('preserves an explicit bootstrap: false claim', () => {
    const t = mintEgressProxyTicket(
      { sandboxId: 'sbx_1', principalUserId: 'u1', bootstrap: false },
      { secret },
    );
    expect(verifyEgressProxyTicket(t, { secret })).toMatchObject({ bootstrap: false });
  });

  it('ignores a caller-provided exp claim when minting', () => {
    const t = mintEgressProxyTicket(
      { sandboxId: 'sbx_1', principalUserId: 'u1', exp: t0 - 1 },
      { secret, now: t0 },
    );
    const { decoded } = payloadOf(t);
    expect(decoded.exp).toBe(t0 + dayMs);
    expect(verifyEgressProxyTicket(t, { secret, now: t0 })).not.toBeNull();
  });

  it('mints a base64url body and HMAC-SHA256 signature with the documented default 24h expiry', () => {
    const t = mintEgressProxyTicket(
      { sandboxId: 'sbx_1', principalUserId: 'u1' },
      { secret, now: t0 },
    );
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const { body, sig, decoded } = payloadOf(t);
    expect(sig).toHaveLength(43);
    expect(sig).toBe(createHmac('sha256', secret).update(body).digest('base64url'));
    expect(decoded).toEqual({
      v: 2,
      aud: 'egress_proxy',
      sandboxId: 'sbx_1',
      principalUserId: 'u1',
      exp: t0 + dayMs,
    });
  });
});

describe('egress-proxy-ticket expiry and TTL', () => {
  it('accepts a ticket at exp and rejects it one millisecond after', () => {
    const t = mintEgressProxyTicket({ sandboxId: 's', principalUserId: 'u' }, { secret, now: t0 });
    expect(verifyEgressProxyTicket(t, { secret, now: t0 + dayMs })).not.toBeNull();
    expect(verifyEgressProxyTicket(t, { secret, now: t0 + dayMs + 1 })).toBeNull();
  });

  it('rejects an expired ticket', () => {
    const t = mintEgressProxyTicket(
      { sandboxId: 's', principalUserId: 'u' },
      { secret, ttlSec: -1 },
    );
    expect(verifyEgressProxyTicket(t, { secret })).toBeNull();
  });

  it('honours a custom ttlSec relative to the injected clock', () => {
    const t = mintEgressProxyTicket(
      { sandboxId: 's', principalUserId: 'u' },
      { secret, ttlSec: 90, now: t0 },
    );
    expect(payloadOf(t).decoded.exp).toBe(t0 + 90_000);
    expect(verifyEgressProxyTicket(t, { secret, now: t0 + 90_000 })).not.toBeNull();
    expect(verifyEgressProxyTicket(t, { secret, now: t0 + 90_001 })).toBeNull();
  });
});

describe('egress-proxy-ticket legacy run-scoped acceptance', () => {
  const exp = t0 + 600_000;

  it('accepts a legacy run-scoped ticket and maps runId to the sandboxId subject', () => {
    const legacy = sign({ runId: 'run_legacy', principalUserId: 'u1', exp });
    expect(verifyEgressProxyTicket(legacy, { secret, now: t0 })).toEqual({
      sandboxId: 'run_legacy',
      principalUserId: 'u1',
      runId: 'run_legacy',
      exp,
    });
  });

  it('accepts a v2 ticket without an audience claim and prefers sandboxId over runId', () => {
    const token = sign({
      v: 2,
      sandboxId: 'sbx_primary',
      runId: 'run_legacy',
      principalUserId: 'u1',
      exp,
    });
    expect(verifyEgressProxyTicket(token, { secret, now: t0 })).toEqual({
      sandboxId: 'sbx_primary',
      principalUserId: 'u1',
      v: 2,
      runId: 'run_legacy',
      exp,
    });
  });

  it('still rejects expired, incomplete, or out-of-scope legacy tickets', () => {
    const cases = [
      { runId: 'run_legacy', principalUserId: 'u1', exp: t0 - 1 },
      { runId: 'run_legacy', exp },
      { runId: '', principalUserId: 'u1', exp },
      { runId: 'run_legacy', principalUserId: 'u1', exp, aud: 'connector_handle' },
      { runId: 'run_legacy', principalUserId: 'u1', exp, v: 1 },
      { runId: 'run_legacy', principalUserId: 'u1', exp, v: 3 },
    ];
    for (const payload of cases) {
      expect(verifyEgressProxyTicket(sign(payload), { secret, now: t0 })).toBeNull();
    }
  });
});

describe('egress-proxy-ticket signature and tamper rejection', () => {
  it('rejects a wrong secret', () => {
    const t = mintEgressProxyTicket({ sandboxId: 's', principalUserId: 'u' }, { secret });
    expect(verifyEgressProxyTicket(t, { secret: 'other' })).toBeNull();
  });

  it('rejects a tampered body', () => {
    const t = mintEgressProxyTicket({ sandboxId: 's', principalUserId: 'u' }, { secret });
    const { sig } = payloadOf(t);
    const forged = `${Buffer.from(
      JSON.stringify({ sandboxId: 'evil', principalUserId: 'u', exp: Date.now() + 1e6 }),
    ).toString('base64url')}.${sig}`;
    expect(verifyEgressProxyTicket(forged, { secret })).toBeNull();
  });

  it('rejects a tampered or truncated signature', () => {
    const t = mintEgressProxyTicket({ sandboxId: 's', principalUserId: 'u' }, { secret });
    const { body, sig } = payloadOf(t);
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`;
    expect(verifyEgressProxyTicket(`${body}.${flipped}`, { secret })).toBeNull();
    expect(verifyEgressProxyTicket(`${body}.${sig.slice(0, -1)}`, { secret })).toBeNull();
  });
});

describe('egress-proxy-ticket malformed-input rejection', () => {
  it('rejects malformed tokens', () => {
    for (const token of ['', 'no-dot', '.sig', 'body.', 'a.b.c']) {
      expect(verifyEgressProxyTicket(token, { secret })).toBeNull();
    }
  });

  it('rejects signed invalid JSON and non-object payloads', () => {
    for (const payload of [[], 'claims', 42, true]) {
      expect(verifyEgressProxyTicket(sign(payload), { secret })).toBeNull();
    }
    const body = Buffer.from('{not-json').toString('base64url');
    const sig = createHmac('sha256', secret).update(body).digest('base64url');
    expect(verifyEgressProxyTicket(`${body}.${sig}`, { secret })).toBeNull();
  });

  it('rejects signed payloads missing required claims or expiry', () => {
    const exp = t0 + 60_000;
    const cases: Record<string, unknown>[] = [
      { principalUserId: 'u1', exp },
      { sandboxId: 'sbx', exp },
      { sandboxId: '', principalUserId: 'u1', exp },
      { sandboxId: 'sbx', principalUserId: '', exp },
      { sandboxId: 'sbx', principalUserId: 'u1' },
      { sandboxId: 'sbx', principalUserId: 'u1', exp: 'soon' },
      { sandboxId: 'sbx', principalUserId: 'u1', exp: null },
    ];
    for (const payload of cases) {
      expect(verifyEgressProxyTicket(sign(payload), { secret, now: t0 })).toBeNull();
    }
  });
});

describe('egress-proxy-ticket scope rejection', () => {
  const exp = t0 + 60_000;

  it('rejects a ticket signed for the connector-handle audience', () => {
    const token = sign({
      v: 2,
      aud: 'connector_handle',
      sandboxId: 's',
      principalUserId: 'u',
      exp,
    });
    expect(verifyEgressProxyTicket(token, { secret, now: t0 })).toBeNull();
  });

  it('rejects unsupported or legacy version claims', () => {
    for (const v of [0, 1, 3, '2', null]) {
      const token = sign({ v, aud: 'egress_proxy', sandboxId: 's', principalUserId: 'u', exp });
      expect(verifyEgressProxyTicket(token, { secret, now: t0 })).toBeNull();
    }
  });

  it('rejects a ticket minted with an overridden version or audience', () => {
    const wrongVersion = mintEgressProxyTicket(
      { sandboxId: 's', principalUserId: 'u', v: 3 },
      { secret, now: t0 },
    );
    expect(verifyEgressProxyTicket(wrongVersion, { secret, now: t0 })).toBeNull();
    const wrongAudience = mintEgressProxyTicket(
      {
        sandboxId: 's',
        principalUserId: 'u',
        aud: 'connector_handle' as unknown as 'egress_proxy',
      },
      { secret, now: t0 },
    );
    expect(verifyEgressProxyTicket(wrongAudience, { secret, now: t0 })).toBeNull();
  });

  it('rejects a connection handle and a handle-shaped signed payload', () => {
    const handle = mintConnectionHandle(
      { runId: 'run-1', connectionId: 'conn-1', principalUserId: 'user-1' },
      { secret, now: t0 },
    );
    expect(verifyEgressProxyTicket(handle, { secret, now: t0 })).toBeNull();
    const handleShaped = sign({
      v: 3,
      aud: 'connector_handle',
      runId: 'run-1',
      connectionId: 'conn-1',
      principalUserId: 'user-1',
      exp,
    });
    expect(verifyEgressProxyTicket(handleShaped, { secret, now: t0 })).toBeNull();
  });
});

describe('egressProxyTicketSecret', () => {
  it('prefers CONNECTION_HANDLE_SECRET, falls back to OAUTH_STATE_SECRET, and throws when neither is set', () => {
    delete process.env.CONNECTION_HANDLE_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    expect(() => egressProxyTicketSecret()).toThrow(
      /CONNECTION_HANDLE_SECRET \(or OAUTH_STATE_SECRET\) not set/,
    );
    process.env.OAUTH_STATE_SECRET = 'oauth-fallback';
    expect(egressProxyTicketSecret()).toBe('oauth-fallback');
    process.env.CONNECTION_HANDLE_SECRET = 'handle-primary';
    expect(egressProxyTicketSecret()).toBe('handle-primary');
  });
});
