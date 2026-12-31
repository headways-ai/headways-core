import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createIdentityAdapterWorkloadTransport,
  identityAdapterBindingScopeKey,
  identityAdapterVerifiedWorkloadIdentityFromGooglePayload,
  validateIdentityAdapterTrustedBindings,
  type IdentityAdapterBindingV1,
  type IdentityAdapterGoogleIdTokenVerifierV1,
  type IdentityAdapterTrustedBindingV1,
} from '../src/index.js';

const receiverAudience = 'https://core.example.test/identity/adapter/v1';
const sender = {
  subject: 'hosted-identity-adapter-sender-subject',
  email: 'hosted-identity-adapter@example.test',
};

function binding(overrides: Partial<IdentityAdapterBindingV1> = {}): IdentityAdapterBindingV1 {
  return {
    apiVersion: 'identity.headways.dev/v1',
    adapterId: 'hosted-identity-adapter',
    organizationId: 'org-synthetic-1',
    issuer: 'https://issuer.example.test',
    audience: receiverAudience,
    compatibleCore: '^1.0.0',
    status: 'active',
    ...overrides,
  };
}

function trusted(
  overrides: Partial<IdentityAdapterTrustedBindingV1> = {},
): IdentityAdapterTrustedBindingV1 {
  return {
    sender,
    binding: binding(),
    directoryDomains: { mode: 'list', domains: ['example.test'] },
    ...overrides,
  };
}

const verifierFor = (
  tokens: Record<string, { subject: string; email?: string; aud: string; emailVerified?: boolean }>,
  onCall?: (input: { idToken: string; audience: string }) => void,
): IdentityAdapterGoogleIdTokenVerifierV1 => {
  return async (input) => {
    onCall?.(input);
    const claims = tokens[input.idToken];
    if (!claims || claims.aud !== input.audience) return null;
    return claims.email === undefined
      ? { subject: claims.subject }
      : {
          subject: claims.subject,
          email: claims.email,
          emailVerified: claims.emailVerified ?? true,
        };
  };
};

const token = (claims: { subject: string; email?: string; aud?: string }): string =>
  JSON.stringify(claims);

function request(
  body: unknown,
  options: { authorization?: string | null; url?: string; method?: string } = {},
): Request {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (options.authorization !== null) {
    headers.set('authorization', options.authorization ?? 'Bearer synthetic-token');
  }
  return new Request(options.url ?? 'https://core.example.test/identity/adapter/receive', {
    method: options.method ?? 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const validToken = token({
  subject: sender.subject,
  email: sender.email,
  aud: receiverAudience,
});

describe('identity adapter workload transport', () => {
  it('selects the trusted binding from the verified sender and never from the body', async () => {
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: verifierFor({
        'synthetic-token': { subject: sender.subject, email: sender.email, aud: receiverAudience },
      }),
    });
    const message = { adapterId: 'attacker-adapter', organizationId: 'attacker-org' };
    const result = await transport.verify(
      request(message, { authorization: 'Bearer synthetic-token' }),
    );
    expect(result).toEqual({
      ok: true,
      delivery: { binding: binding(), message },
    });
  });

  it('is disabled unless explicitly enabled', async () => {
    let called = 0;
    const config = {
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: async () => {
        called += 1;
        return { subject: sender.subject, email: sender.email };
      },
    };
    const disabled = createIdentityAdapterWorkloadTransport(config);
    await expect(
      disabled.verify(request({}, { authorization: `Bearer ${validToken}` })),
    ).resolves.toEqual({ ok: false });
    expect(called).toBe(0);

    const alsoDisabled = createIdentityAdapterWorkloadTransport({ ...config, enabled: false });
    await expect(
      alsoDisabled.verify(request({}, { authorization: `Bearer ${validToken}` })),
    ).resolves.toEqual({ ok: false });
    expect(called).toBe(0);
  });

  it('requires HTTPS and a bearer token', async () => {
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: verifierFor({
        'synthetic-token': { subject: sender.subject, email: sender.email, aud: receiverAudience },
      }),
    });
    await expect(
      transport.verify(request({}, { url: 'http://core.example.test/identity/adapter/receive' })),
    ).resolves.toEqual({ ok: false });
    await expect(transport.verify(request({}, { authorization: null }))).resolves.toEqual({
      ok: false,
    });
    await expect(
      transport.verify(request({}, { authorization: 'Basic synthetic-token' })),
    ).resolves.toEqual({ ok: false });
    await expect(transport.verify(request({}, { authorization: 'Bearer' }))).resolves.toEqual({
      ok: false,
    });
  });

  it('passes the dedicated receiver audience to the verifier and denies a wrong audience', async () => {
    const seen: string[] = [];
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: verifierFor(
        {
          'wrong-audience-token': {
            subject: sender.subject,
            email: sender.email,
            aud: 'https://control-plane.example.test/provision',
          },
        },
        (input) => seen.push(input.audience),
      ),
    });
    await expect(
      transport.verify(request({}, { authorization: 'Bearer wrong-audience-token' })),
    ).resolves.toEqual({ ok: false });
    expect(seen).toEqual([receiverAudience]);
  });

  it('denies a verified identity other than the configured sender, including the provisioning identity', async () => {
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: verifierFor({
        'control-plane-token': {
          subject: 'control-plane-provisioner',
          email: 'control-plane@example.test',
          aud: receiverAudience,
        },
      }),
    });
    await expect(
      transport.verify(request({}, { authorization: 'Bearer control-plane-token' })),
    ).resolves.toEqual({ ok: false });
  });

  it('does not fall back to the shared control-plane provisioning token environment', async () => {
    const previous = process.env.CONTROL_PLANE_SERVICE_TOKEN;
    process.env.CONTROL_PLANE_SERVICE_TOKEN = 'shared-provisioning-token';
    try {
      const transport = createIdentityAdapterWorkloadTransport({
        enabled: true,
        receiverAudience,
        trustedBindings: [trusted()],
        verifyIdToken: verifierFor({}),
      });
      await expect(
        transport.verify(request({}, { authorization: 'Bearer shared-provisioning-token' })),
      ).resolves.toEqual({ ok: false });
    } finally {
      if (previous === undefined) delete process.env.CONTROL_PLANE_SERVICE_TOKEN;
      else process.env.CONTROL_PLANE_SERVICE_TOKEN = previous;
    }
    const source = readFileSync(
      new URL('../src/identity-adapter-workload-transport.ts', import.meta.url),
      'utf8',
    );
    expect(source).not.toMatch(/CONTROL_PLANE_/);
  });

  it('denies an ambiguous sender match', async () => {
    const secondBinding = binding({ organizationId: 'org-synthetic-2' });
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted(), trusted({ binding: secondBinding })],
      verifyIdToken: verifierFor({
        'synthetic-token': { subject: sender.subject, email: sender.email, aud: receiverAudience },
      }),
    });
    await expect(
      transport.verify(request({}, { authorization: 'Bearer synthetic-token' })),
    ).resolves.toEqual({ ok: false });
  });

  it('rejects ambiguous trusted binding authority for one organization', () => {
    expect(() =>
      validateIdentityAdapterTrustedBindings([
        trusted(),
        trusted({
          binding: binding({ adapterId: 'another-adapter' }),
          sender: {
            subject: 'another-adapter-sender-subject',
            email: 'another-adapter@example.test',
          },
        }),
      ]),
    ).toThrow(/ambiguous/);
    expect(identityAdapterBindingScopeKey(binding())).toBe(
      'hosted-identity-adapter\u0000org-synthetic-1',
    );
  });

  it('requires a binding audience equal to the separately configured receiver audience', () => {
    expect(() =>
      createIdentityAdapterWorkloadTransport({
        enabled: true,
        receiverAudience,
        trustedBindings: [
          trusted({ binding: binding({ audience: 'https://other.example.test' }) }),
        ],
      }),
    ).toThrow(/audience/);
  });

  it('requires an explicit directory domain policy and rejects an empty configured list', () => {
    expect(() =>
      validateIdentityAdapterTrustedBindings([
        trusted({
          directoryDomains:
            undefined as unknown as IdentityAdapterTrustedBindingV1['directoryDomains'],
        }),
      ]),
    ).toThrow(/domain/);
    expect(() =>
      validateIdentityAdapterTrustedBindings([
        trusted({ directoryDomains: { mode: 'list', domains: [] } }),
      ]),
    ).toThrow(/domain/);
    expect(() =>
      validateIdentityAdapterTrustedBindings([trusted({ directoryDomains: { mode: 'none' } })]),
    ).not.toThrow();
  });

  it('rejects a body that is not valid JSON only after token verification', async () => {
    let called = 0;
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: async () => {
        called += 1;
        return { subject: sender.subject, email: sender.email, emailVerified: true };
      },
    });
    await expect(transport.verify(request('{not-json'))).resolves.toEqual({ ok: false });
    expect(called).toBe(1);
  });

  it('matches the verified sender email case-insensitively but requires the configured subject', async () => {
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: verifierFor({
        'synthetic-token': {
          subject: 'different-subject',
          email: sender.email.toUpperCase(),
          aud: receiverAudience,
        },
      }),
    });
    await expect(transport.verify(request({}))).resolves.toEqual({ ok: false });
  });
  it('requires an explicit stable sender subject and rejects an email-only trusted sender', () => {
    expect(() =>
      validateIdentityAdapterTrustedBindings([
        trusted({
          sender: { email: sender.email } as unknown as IdentityAdapterTrustedBindingV1['sender'],
        }),
      ]),
    ).toThrow(/sender/i);
  });

  it('requires a verified email claim when a trusted sender email is configured', async () => {
    const transport = createIdentityAdapterWorkloadTransport({
      enabled: true,
      receiverAudience,
      trustedBindings: [trusted()],
      verifyIdToken: verifierFor({
        'synthetic-token': {
          subject: sender.subject,
          email: sender.email,
          aud: receiverAudience,
          emailVerified: false,
        },
      }),
    });
    await expect(transport.verify(request({}))).resolves.toEqual({ ok: false });
  });

  it('takes only the stable subject and a Google-verified email claim from the library payload', () => {
    expect(
      identityAdapterVerifiedWorkloadIdentityFromGooglePayload({
        sub: 'stable-workload-subject',
        email: 'work@example.test',
        email_verified: true,
      }),
    ).toEqual({
      subject: 'stable-workload-subject',
      email: 'work@example.test',
      emailVerified: true,
    });
    expect(
      identityAdapterVerifiedWorkloadIdentityFromGooglePayload({
        sub: 'stable-workload-subject',
        email: 'work@example.test',
        email_verified: false,
      }),
    ).toEqual({ subject: 'stable-workload-subject' });
    expect(
      identityAdapterVerifiedWorkloadIdentityFromGooglePayload({
        email: 'work@example.test',
        email_verified: true,
      }),
    ).toBeNull();
  });
});
