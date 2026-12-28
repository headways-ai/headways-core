export const IDENTITY_ADAPTER_API_VERSION = 'identity.headways.dev/v1' as const;

export type IdentityAdapterApiVersion = typeof IDENTITY_ADAPTER_API_VERSION;
export type IdentityAdapterOrgRole = 'owner' | 'admin' | 'member' | 'viewer';
export type IdentityAdapterStatus = 'active' | 'disabled';

export type IdentityAdapterErrorCode =
  | 'identity.api_unsupported'
  | 'identity.adapter_disabled'
  | 'identity.adapter_mismatch'
  | 'identity.organization_mismatch'
  | 'identity.issuer_mismatch'
  | 'identity.audience_mismatch'
  | 'identity.invalid_time'
  | 'identity.not_yet_valid'
  | 'identity.expired'
  | 'identity.replayed'
  | 'identity.command_conflict';

export const IDENTITY_ADAPTER_CORE_ROLES: readonly IdentityAdapterOrgRole[] = [
  'owner',
  'admin',
  'member',
  'viewer',
];

export type IdentityAdapterBindingV1 = {
  apiVersion: IdentityAdapterApiVersion;
  adapterId: string;
  organizationId: string;
  issuer: string;
  audience: string;
  compatibleCore: string;
  status: IdentityAdapterStatus;
};

export type IdentityAdapterEnvelopeV1 = {
  apiVersion: IdentityAdapterApiVersion;
  adapterId: string;
  organizationId: string;
  issuer: string;
  audience: string;
  issuedAt: string;
  expiresAt: string;
};

export type IdentityAdapterAssertionV1 = IdentityAdapterEnvelopeV1 & {
  kind: 'IdentityAssertionV1';
  assertionId: string;
  subject: string;
  email: string;
  displayName?: string;
};

export type IdentityAdapterLifecycleOperationV1 =
  | {
      operation: 'membership.upsert';
      subject: string;
      email: string;
      displayName?: string;
      role: IdentityAdapterOrgRole;
    }
  | {
      operation: 'membership.suspend' | 'membership.reactivate' | 'membership.remove';
      subject: string;
    }
  | {
      operation: 'session.revoke';
      subject: string;
      reason?: string;
    };

export type IdentityAdapterLifecycleCommandV1 = IdentityAdapterEnvelopeV1 & {
  kind: 'IdentityLifecycleCommandV1';
  commandId: string;
  operation: IdentityAdapterLifecycleOperationV1;
};

export type IdentityAdapterRequestV1 =
  | IdentityAdapterAssertionV1
  | IdentityAdapterLifecycleCommandV1;

export type IdentityAdapterReceiptV1 = {
  apiVersion: IdentityAdapterApiVersion;
  kind: 'IdentityAdapterReceiptV1';
  requestId: string;
  adapterId: string;
  organizationId: string;
  outcome: 'applied' | 'unchanged' | 'rejected';
  replayed: boolean;
  retryable: boolean;
  code?: IdentityAdapterErrorCode;
};

export type IdentityAdapterReplayStoreV1 = {
  reserve(input: {
    adapterId: string;
    organizationId: string;
    key: string;
    expiresAt: Date;
  }): Promise<{ reserved: boolean }>;
};

export type IdentityAdapterEnvelopeExpectationV1 = {
  adapterId: string;
  organizationId: string;
  issuer: string;
  audience: string;
  status: IdentityAdapterStatus;
  now: Date;
};

export type IdentityAdapterValidationResult =
  | { ok: true }
  | { ok: false; code: IdentityAdapterErrorCode; retryable: boolean };

export const IDENTITY_ADAPTER_MAX_FUTURE_SKEW_MS = 60_000;

function invalid(code: IdentityAdapterErrorCode): IdentityAdapterValidationResult {
  return { ok: false, code, retryable: false };
}

export function validateIdentityAdapterEnvelope(
  envelope: IdentityAdapterEnvelopeV1,
  expected: IdentityAdapterEnvelopeExpectationV1,
): IdentityAdapterValidationResult {
  if (envelope.apiVersion !== IDENTITY_ADAPTER_API_VERSION) {
    return invalid('identity.api_unsupported');
  }
  if (expected.status !== 'active') return invalid('identity.adapter_disabled');
  if (envelope.adapterId !== expected.adapterId) return invalid('identity.adapter_mismatch');
  if (envelope.organizationId !== expected.organizationId) {
    return invalid('identity.organization_mismatch');
  }
  if (envelope.issuer !== expected.issuer) return invalid('identity.issuer_mismatch');
  if (envelope.audience !== expected.audience) return invalid('identity.audience_mismatch');

  const issuedAt = Date.parse(envelope.issuedAt);
  const expiresAt = Date.parse(envelope.expiresAt);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= issuedAt) {
    return invalid('identity.invalid_time');
  }
  const now = expected.now.getTime();
  if (issuedAt > now + IDENTITY_ADAPTER_MAX_FUTURE_SKEW_MS) {
    return invalid('identity.not_yet_valid');
  }
  if (expiresAt <= now) return invalid('identity.expired');
  return { ok: true };
}

export function identityAdapterReplayKey(
  request:
    | Pick<IdentityAdapterAssertionV1, 'kind' | 'assertionId'>
    | Pick<IdentityAdapterLifecycleCommandV1, 'kind' | 'commandId'>,
): string {
  return request.kind === 'IdentityAssertionV1'
    ? `IdentityAssertionV1:${request.assertionId}`
    : `IdentityLifecycleCommandV1:${request.commandId}`;
}
