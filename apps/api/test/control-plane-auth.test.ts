import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { ControlPlaneApiSender } from '../src/config.js';
import {
  controlPlaneWorkloadIdentityFromGooglePayload,
  createControlPlaneAuth,
  type ControlPlaneAuthOptions,
  type ControlPlaneIdTokenVerifier,
  type ControlPlaneWorkloadIdentity,
} from '../src/control-plane-auth.js';

const audience = 'https://core-api.example.test/internal/control-plane/v1';
const hostedAudience = 'https://core.example.test/identity-adapter/v1';
const expectedSender: ControlPlaneApiSender = {
  subject: 'synthetic-control-plane-provisioner',
  email: 'control-plane-provisioner@example.test',
};
const validIdentity: ControlPlaneWorkloadIdentity = {
  subject: expectedSender.subject,
  email: expectedSender.email,
  emailVerified: true,
};
const hostedIdentity: ControlPlaneWorkloadIdentity = {
  subject: 'synthetic-hosted-identity-sender',
  email: expectedSender.email,
  emailVerified: true,
};

function defaultHeaders(overrides: Record<string, string | undefined> = {}) {
  const result: Record<string, string> = {
    'x-request-id': 'req-auth-test',
    'x-headways-contract-version': '1.0.0',
    authorization: 'Bearer synthetic-control-plane-token',
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete result[key];
    else result[key] = value;
  }
  return result;
}

function makeApp(
  options: {
    verifyWorkloadIdentity?: ControlPlaneIdTokenVerifier;
    getInstallationMode?: () => Promise<string | null>;
    expectedSender?: ControlPlaneApiSender;
  } = {},
) {
  const verifyWorkloadIdentity = options.verifyWorkloadIdentity ?? vi.fn(async () => validIdentity);
  const getInstallationMode = options.getInstallationMode ?? vi.fn(async () => 'managed_shared');
  const probe = vi.fn();
  const app = new Hono();
  app.use(
    '*',
    createControlPlaneAuth({
      audience,
      expectedSender: options.expectedSender ?? expectedSender,
      verifyWorkloadIdentity,
      getInstallationMode,
    }),
  );
  app.get('/probe', (c) => {
    probe();
    return c.json({ ok: true });
  });
  return { app, verifyWorkloadIdentity, getInstallationMode, probe };
}

describe('control-plane workload authentication', () => {
  it('requires X-Request-ID before contract or identity checks', async () => {
    const { app, verifyWorkloadIdentity, getInstallationMode } = makeApp();
    const res = await app.request('/probe', {
      headers: defaultHeaders({ 'x-request-id': undefined }),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatchObject({ code: 'REQUEST_ID_REQUIRED', retryable: false });
    expect(typeof body.error.requestId).toBe('string');
    expect(body.error.requestId.length).toBeGreaterThan(0);
    expect(body.error.compatibleVersions).toBeUndefined();
    expect(verifyWorkloadIdentity).not.toHaveBeenCalled();
    expect(getInstallationMode).not.toHaveBeenCalled();
  });

  it('rejects missing and unsupported contract versions with the compatible versions', async () => {
    const { app, verifyWorkloadIdentity } = makeApp();
    for (const version of [undefined, '2.0.0']) {
      const res = await app.request('/probe', {
        headers: defaultHeaders({ 'x-headways-contract-version': version }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: {
          code: 'CONTRACT_VERSION_UNSUPPORTED',
          message: `control-plane contract ${version ?? '(missing)'} is not supported`,
          requestId: 'req-auth-test',
          retryable: false,
          compatibleVersions: ['1.0.0'],
        },
      });
      expect(verifyWorkloadIdentity).not.toHaveBeenCalled();
    }
  });

  it('rejects missing, malformed, and non-bearer authorization before verifying', async () => {
    const { app, verifyWorkloadIdentity } = makeApp();
    for (const authorization of [undefined, '', 'Bearer ', 'Basic abc', 'synthetic-token']) {
      const res = await app.request('/probe', {
        headers: defaultHeaders({ authorization }),
      });
      expect(res.status).toBe(401);
      expect((await res.json()).error).toMatchObject({
        code: 'UNAUTHORIZED',
        requestId: 'req-auth-test',
        retryable: false,
      });
      expect(verifyWorkloadIdentity).not.toHaveBeenCalled();
    }
  });

  it('verifies the bearer token with the explicit control-plane audience, not a hosted one', async () => {
    const verifyWorkloadIdentity = vi.fn(async (input: { idToken: string; audience: string }) => {
      if (input.audience === audience) return validIdentity;
      if (input.audience === hostedAudience) return hostedIdentity;
      return null;
    });
    const { app, getInstallationMode } = makeApp({ verifyWorkloadIdentity });
    const res = await app.request('/probe', { headers: defaultHeaders() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(verifyWorkloadIdentity).toHaveBeenCalledTimes(1);
    expect(verifyWorkloadIdentity).toHaveBeenCalledWith({
      idToken: 'synthetic-control-plane-token',
      audience,
    });
    expect(getInstallationMode).toHaveBeenCalledTimes(1);
  });

  it('maps Google payloads to a subject and only carries an email when it is verified', () => {
    expect(controlPlaneWorkloadIdentityFromGooglePayload(null)).toBeNull();
    expect(controlPlaneWorkloadIdentityFromGooglePayload({})).toBeNull();
    expect(
      controlPlaneWorkloadIdentityFromGooglePayload({ sub: '', email: 'a@b.test' }),
    ).toBeNull();
    expect(
      controlPlaneWorkloadIdentityFromGooglePayload({ sub: 'subject', email: 'a@b.test' }),
    ).toEqual({ subject: 'subject' });
    expect(
      controlPlaneWorkloadIdentityFromGooglePayload({
        sub: 'subject',
        email: 'a@b.test',
        email_verified: false,
      }),
    ).toEqual({ subject: 'subject' });
    expect(
      controlPlaneWorkloadIdentityFromGooglePayload({
        sub: 'subject',
        email: 'a@b.test',
        email_verified: true,
      }),
    ).toEqual({ subject: 'subject', email: 'a@b.test', emailVerified: true });
  });

  it('fails closed when the verifier returns null or throws without leaking the error', async () => {
    const rejected = makeApp({ verifyWorkloadIdentity: async () => null });
    expect((await rejected.app.request('/probe', { headers: defaultHeaders() })).status).toBe(401);

    const throwing = makeApp({
      verifyWorkloadIdentity: async () => {
        throw new Error('verifier-secret-sentinel');
      },
    });
    const res = await throwing.app.request('/probe', { headers: defaultHeaders() });
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).not.toContain('verifier-secret-sentinel');
    expect(JSON.parse(text).error.code).toBe('UNAUTHORIZED');
    expect(throwing.probe).not.toHaveBeenCalled();
  });

  it('requires the verified subject and never authorizes by email alone', async () => {
    const rejections: ControlPlaneWorkloadIdentity[] = [
      hostedIdentity,
      { subject: 'another-subject', email: expectedSender.email, emailVerified: true },
      { subject: expectedSender.subject, email: expectedSender.email, emailVerified: false },
      { subject: expectedSender.subject, email: 'other@example.test', emailVerified: true },
      { subject: expectedSender.subject },
    ];
    for (const identity of rejections) {
      const { app, probe } = makeApp({ verifyWorkloadIdentity: async () => identity });
      const res = await app.request('/probe', { headers: defaultHeaders() });
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('UNAUTHORIZED');
      expect(probe).not.toHaveBeenCalled();
    }

    const accepted = makeApp({
      verifyWorkloadIdentity: async () => ({
        subject: expectedSender.subject,
        email: 'CONTROL-PLANE-PROVISIONER@EXAMPLE.TEST',
        emailVerified: true,
      }),
    });
    expect((await accepted.app.request('/probe', { headers: defaultHeaders() })).status).toBe(200);
  });

  it('allows subject-only authority when no second email check is configured', async () => {
    const { app } = makeApp({
      expectedSender: { subject: expectedSender.subject },
      verifyWorkloadIdentity: async () => ({
        subject: expectedSender.subject,
        email: 'unrelated@example.test',
        emailVerified: false,
      }),
    });
    expect((await app.request('/probe', { headers: defaultHeaders() })).status).toBe(200);
  });

  it('fails closed on missing, unreadable, or non-managed-shared installation mode', async () => {
    const cases: { mode: () => Promise<string | null>; status: number; code: string }[] = [
      {
        mode: async () => null,
        status: 503,
        code: 'INSTALLATION_MODE_UNAVAILABLE',
      },
      {
        mode: async () => {
          throw new Error('mode-secret-sentinel');
        },
        status: 503,
        code: 'INSTALLATION_MODE_UNAVAILABLE',
      },
      {
        mode: async () => 'self_hosted',
        status: 403,
        code: 'INSTALLATION_MODE_FORBIDDEN',
      },
      {
        mode: async () => 'managed_dedicated',
        status: 403,
        code: 'INSTALLATION_MODE_FORBIDDEN',
      },
    ];
    for (const entry of cases) {
      const { app, probe } = makeApp({ getInstallationMode: entry.mode });
      const res = await app.request('/probe', { headers: defaultHeaders() });
      expect(res.status).toBe(entry.status);
      const text = await res.text();
      expect(text).not.toContain('mode-secret-sentinel');
      expect(JSON.parse(text).error).toMatchObject({ code: entry.code, retryable: false });
      expect(probe).not.toHaveBeenCalled();
    }
  });

  it('refuses to build with a missing verified subject or an explicit audience', () => {
    const base: ControlPlaneAuthOptions = {
      audience,
      expectedSender,
      verifyWorkloadIdentity: async () => validIdentity,
      getInstallationMode: async () => 'managed_shared',
    };
    expect(() => createControlPlaneAuth({ ...base, expectedSender: { subject: '  ' } })).toThrow();
    expect(() => createControlPlaneAuth({ ...base, audience: ' ' })).toThrow();
  });
});
