import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mintConnectionHandle,
  type ConnectionHandleClaims,
} from '../../../packages/auth/src/connection-handle.js';
import { resolveConnectionHandle } from './handle-resolver.js';

const SECRET = 'handle-resolver-test-secret';

const ORIGINAL_ENV = {
  CONNECTION_HANDLE_SECRET: process.env.CONNECTION_HANDLE_SECRET,
  OAUTH_STATE_SECRET: process.env.OAUTH_STATE_SECRET,
};

function restoreEnv(): void {
  for (const key of ['CONNECTION_HANDLE_SECRET', 'OAUTH_STATE_SECRET'] as const) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const CLAIMS: ConnectionHandleClaims = {
  runId: 'run-1',
  connectionId: 'conn-1',
  principalUserId: 'user-1',
};

beforeEach(() => {
  restoreEnv();
  delete process.env.CONNECTION_HANDLE_SECRET;
  delete process.env.OAUTH_STATE_SECRET;
  process.env.CONNECTION_HANDLE_SECRET = SECRET;
});

afterEach(() => {
  restoreEnv();
});

describe('resolveConnectionHandle', () => {
  it('round-trips a minimal handle into its bound claims', () => {
    const handle = mintConnectionHandle(CLAIMS, { secret: SECRET, now: Date.now() });
    expect(resolveConnectionHandle(handle)).toEqual({
      ok: true,
      claims: {
        runId: 'run-1',
        connectionId: 'conn-1',
        principalUserId: 'user-1',
        v: 3,
        aud: 'connector_handle',
      },
    });
  });

  it('round-trips every optional binding claim', () => {
    const claims: ConnectionHandleClaims = {
      ...CLAIMS,
      orgId: 'org-1',
      assignmentId: 'asgn-1',
      assignmentGeneration: 7,
      organizationRun: true,
      actorMembershipGeneration: '12',
      actorPolicyGeneration: '34',
    };
    const handle = mintConnectionHandle(claims, { secret: SECRET, now: Date.now() });
    expect(resolveConnectionHandle(handle)).toEqual({
      ok: true,
      claims: {
        ...claims,
        v: 3,
        aud: 'connector_handle',
      },
    });
  });

  it('reports an expired handle distinctly from an invalid one', () => {
    const expired = mintConnectionHandle(CLAIMS, {
      secret: SECRET,
      now: Date.now() - 120_000,
      ttlSec: 60,
    });
    expect(resolveConnectionHandle(expired)).toEqual({ ok: false, reason: 'expired' });
  });

  it('accepts a fresh handle and rejects one past the default one-hour TTL', () => {
    const fresh = mintConnectionHandle(CLAIMS, { secret: SECRET, now: Date.now() - 10_000 });
    expect(resolveConnectionHandle(fresh)).toMatchObject({ ok: true });
    const pastDefaultTtl = mintConnectionHandle(CLAIMS, {
      secret: SECRET,
      now: Date.now() - 3_601_000,
    });
    expect(resolveConnectionHandle(pastDefaultTtl)).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects a tampered signature as invalid', () => {
    const handle = mintConnectionHandle(CLAIMS, { secret: SECRET, now: Date.now() });
    const dot = handle.indexOf('.');
    const body = handle.slice(0, dot);
    const sig = handle.slice(dot + 1);
    const last = sig.at(-1) === 'A' ? 'B' : 'A';
    const tamperedSig = `${body}.${sig.slice(0, -1)}${last}`;
    expect(resolveConnectionHandle(tamperedSig)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a tampered payload even when the original signature is kept', () => {
    const handle = mintConnectionHandle(CLAIMS, { secret: SECRET, now: Date.now() });
    const dot = handle.indexOf('.');
    const body = handle.slice(0, dot);
    const sig = handle.slice(dot + 1);
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    payload.connectionId = 'attacker-conn';
    const tamperedBody = Buffer.from(JSON.stringify(payload)).toString('base64url');
    expect(resolveConnectionHandle(`${tamperedBody}.${sig}`)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects malformed tokens as invalid', () => {
    for (const token of ['', 'not-a-token', 'abc.', '.abc', 'a.b.c', 'x'.repeat(50)]) {
      expect(resolveConnectionHandle(token), token).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it('rejects a handle minted with a different secret', () => {
    const handle = mintConnectionHandle(CLAIMS, {
      secret: 'some-other-secret',
      now: Date.now(),
    });
    expect(resolveConnectionHandle(handle)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('falls back to OAUTH_STATE_SECRET when CONNECTION_HANDLE_SECRET is absent', () => {
    delete process.env.CONNECTION_HANDLE_SECRET;
    process.env.OAUTH_STATE_SECRET = SECRET;
    const handle = mintConnectionHandle(CLAIMS, { secret: SECRET, now: Date.now() });
    expect(resolveConnectionHandle(handle)).toMatchObject({ ok: true });
  });

  it('prefers CONNECTION_HANDLE_SECRET over OAUTH_STATE_SECRET', () => {
    process.env.CONNECTION_HANDLE_SECRET = 'primary-secret';
    process.env.OAUTH_STATE_SECRET = 'fallback-secret';
    const fallbackHandle = mintConnectionHandle(CLAIMS, {
      secret: 'fallback-secret',
      now: Date.now(),
    });
    const primaryHandle = mintConnectionHandle(CLAIMS, {
      secret: 'primary-secret',
      now: Date.now(),
    });
    expect(resolveConnectionHandle(fallbackHandle)).toEqual({ ok: false, reason: 'invalid' });
    expect(resolveConnectionHandle(primaryHandle)).toMatchObject({ ok: true });
  });

  it('throws a clear error when no signing secret is configured', () => {
    const handle = mintConnectionHandle(CLAIMS, { secret: SECRET, now: Date.now() });
    delete process.env.CONNECTION_HANDLE_SECRET;
    delete process.env.OAUTH_STATE_SECRET;
    expect(() => resolveConnectionHandle(handle)).toThrow(
      'CONNECTION_HANDLE_SECRET (or OAUTH_STATE_SECRET) not set',
    );
  });
});
