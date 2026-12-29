import { OAuth2Client } from 'google-auth-library';
import type { IdentityAdapterBindingV1 } from './identity-adapter.js';
import type {
  IdentityAdapterTransportResultV1,
  IdentityAdapterVerifiedTransportV1,
} from './identity-adapter-receiver.js';
import {
  validateIdentityAdapterTrustedBindings,
  type IdentityAdapterTrustedBindingV1,
} from './identity-adapter-trust.js';

export type IdentityAdapterVerifiedWorkloadIdentityV1 = {
  subject: string;
  email?: string;
  emailVerified?: boolean;
};

export type IdentityAdapterGoogleIdTokenPayloadV1 = {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
};

export function identityAdapterVerifiedWorkloadIdentityFromGooglePayload(
  payload: IdentityAdapterGoogleIdTokenPayloadV1 | null | undefined,
): IdentityAdapterVerifiedWorkloadIdentityV1 | null {
  if (!payload) return null;
  const subject = payload.sub;
  if (typeof subject !== 'string' || subject.length === 0) return null;
  if (
    typeof payload.email === 'string' &&
    payload.email.length > 0 &&
    payload.email_verified === true
  ) {
    return { subject, email: payload.email, emailVerified: true };
  }
  return { subject };
}

export type IdentityAdapterGoogleIdTokenVerifierV1 = (input: {
  idToken: string;
  audience: string;
}) => Promise<IdentityAdapterVerifiedWorkloadIdentityV1 | null>;

export async function verifyIdentityAdapterGoogleIdToken(input: {
  idToken: string;
  audience: string;
}): Promise<IdentityAdapterVerifiedWorkloadIdentityV1 | null> {
  try {
    const client = new OAuth2Client();
    const ticket = await client.verifyIdToken({
      idToken: input.idToken,
      audience: input.audience,
    });
    return identityAdapterVerifiedWorkloadIdentityFromGooglePayload(ticket.getPayload());
  } catch {
    return null;
  }
}

export type IdentityAdapterWorkloadTransportConfigV1 = {
  enabled?: boolean;
  receiverAudience: string;
  trustedBindings: readonly IdentityAdapterTrustedBindingV1[];
  verifyIdToken?: IdentityAdapterGoogleIdTokenVerifierV1;
};

function senderMatches(
  sender: IdentityAdapterTrustedBindingV1['sender'],
  identity: IdentityAdapterVerifiedWorkloadIdentityV1,
): boolean {
  if (sender.subject !== undefined && identity.subject !== sender.subject) return false;
  if (sender.email !== undefined) {
    if (identity.emailVerified !== true) return false;
    if (typeof identity.email !== 'string') return false;
    if (identity.email.trim().toLowerCase() !== sender.email) return false;
  }
  return true;
}

export function createIdentityAdapterWorkloadTransport(
  config: IdentityAdapterWorkloadTransportConfigV1,
): IdentityAdapterVerifiedTransportV1 {
  const trustedBindings = validateIdentityAdapterTrustedBindings(config.trustedBindings);
  if (
    typeof config.receiverAudience !== 'string' ||
    config.receiverAudience.trim().length === 0 ||
    config.receiverAudience !== config.receiverAudience.trim()
  ) {
    throw new Error('an explicit identity adapter receiver audience is required');
  }
  for (const entry of trustedBindings) {
    if (entry.binding.audience !== config.receiverAudience) {
      throw new Error(
        'identity adapter trusted binding audience must equal the configured receiver audience',
      );
    }
  }
  const verifyIdToken = config.verifyIdToken ?? verifyIdentityAdapterGoogleIdToken;

  return {
    async verify(inbound: unknown): Promise<IdentityAdapterTransportResultV1> {
      if (config.enabled !== true) return { ok: false };
      if (!(inbound instanceof Request)) return { ok: false };
      let url: URL;
      try {
        url = new URL(inbound.url);
      } catch {
        return { ok: false };
      }
      if (url.protocol !== 'https:') return { ok: false };
      if (inbound.method !== 'POST') return { ok: false };

      const authorization = inbound.headers.get('authorization');
      const bearer =
        authorization === null ? null : /^Bearer ([^\s]+)$/i.exec(authorization.trim());
      if (!bearer?.[1]) return { ok: false };

      let identity: IdentityAdapterVerifiedWorkloadIdentityV1 | null;
      try {
        identity = await verifyIdToken({
          idToken: bearer[1],
          audience: config.receiverAudience,
        });
      } catch {
        return { ok: false };
      }
      if (!identity || typeof identity.subject !== 'string' || identity.subject.length === 0) {
        return { ok: false };
      }

      const matches = trustedBindings.filter((entry) => senderMatches(entry.sender, identity));
      if (matches.length !== 1) return { ok: false };
      const selected = matches[0];
      if (!selected) return { ok: false };

      let message: unknown;
      try {
        message = await inbound.json();
      } catch {
        return { ok: false };
      }

      return {
        ok: true,
        delivery: {
          binding: selected.binding as IdentityAdapterBindingV1,
          message,
        },
      };
    },
  };
}
