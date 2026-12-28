import { createHash } from 'node:crypto';
import {
  IDENTITY_ADAPTER_API_VERSION,
  IDENTITY_ADAPTER_CORE_ROLES,
  identityAdapterReplayKey,
  validateIdentityAdapterEnvelope,
  type IdentityAdapterAssertionV1,
  type IdentityAdapterBindingV1,
  type IdentityAdapterEnvelopeV1,
  type IdentityAdapterErrorCode,
  type IdentityAdapterLifecycleCommandV1,
  type IdentityAdapterOrgRole,
  type IdentityAdapterReceiptV1,
  type IdentityAdapterRequestV1,
} from './identity-adapter.js';

export type IdentityAdapterVerifiedDeliveryV1 = {
  binding: IdentityAdapterBindingV1;
  message: unknown;
};

export type IdentityAdapterTransportResultV1 =
  | { ok: true; delivery: IdentityAdapterVerifiedDeliveryV1 }
  | { ok: false };

/**
 * Authenticates the transport and selects the binding from trusted Core
 * configuration. The message cannot choose or widen that binding.
 */
export interface IdentityAdapterVerifiedTransportV1 {
  verify(inbound: unknown): Promise<IdentityAdapterTransportResultV1>;
}

export type IdentityAdapterReplayClaimInputV1 = {
  adapterId: string;
  organizationId: string;
  key: string;
  payloadDigest: string;
  expiresAt: Date;
};

export type IdentityAdapterReplayEntryV1 = {
  payloadDigest: string;
  receipt: IdentityAdapterReceiptV1;
};

export type IdentityAdapterReplayClaimV1 =
  | { claimed: true }
  | { claimed: false; entry: IdentityAdapterReplayEntryV1 };

export type IdentityAdapterEffectInputV1 = {
  binding: IdentityAdapterBindingV1;
  request: IdentityAdapterRequestV1;
};

export type IdentityAdapterEffectResultV1 =
  | { outcome: 'applied' | 'unchanged' }
  | { outcome: 'rejected'; retryable: boolean; code?: IdentityAdapterErrorCode };

/**
 * Applies Core's existing membership, role, and session policy. An envelope
 * role is an input to that policy, never a grant by itself.
 */
export interface IdentityAdapterEffectPortV1 {
  applyEffect(input: IdentityAdapterEffectInputV1): Promise<IdentityAdapterEffectResultV1>;
}

export type IdentityAdapterAuditRecordV1 = {
  adapterId: string;
  organizationId: string;
  requestId: string;
  replayKey: string;
  payloadDigest: string;
  requestKind: IdentityAdapterRequestV1['kind'];
  operation?: IdentityAdapterLifecycleCommandV1['operation']['operation'];
  outcome: IdentityAdapterReceiptV1['outcome'];
  code?: IdentityAdapterErrorCode;
  recordedAt: Date;
};

export type IdentityAdapterStoredReceiptV1 = {
  adapterId: string;
  organizationId: string;
  key: string;
  receipt: IdentityAdapterReceiptV1;
};

export interface IdentityAdapterTransactionV1 extends IdentityAdapterEffectPortV1 {
  claimReplay(input: IdentityAdapterReplayClaimInputV1): Promise<IdentityAdapterReplayClaimV1>;
  recordAudit(record: IdentityAdapterAuditRecordV1): Promise<void>;
  storeReceipt(input: IdentityAdapterStoredReceiptV1): Promise<void>;
}

/**
 * One transaction boundary for replay lookup/reservation, effect, audit, and
 * receipt. A claimed key is unique per adapter, organization, and replay key;
 * any failed step rolls back every write.
 */
export interface IdentityAdapterTransactionPortV1 {
  transact<T>(work: (transaction: IdentityAdapterTransactionV1) => Promise<T>): Promise<T>;
}

export type IdentityAdapterReceiverFailureV1 =
  | 'transport_unavailable'
  | 'invalid_binding'
  | 'malformed_request'
  | 'invalid_clock'
  | 'transaction_unavailable';

export type IdentityAdapterReceiveResultV1 =
  | { ok: true; receipt: IdentityAdapterReceiptV1 }
  | { ok: false; reason: IdentityAdapterReceiverFailureV1 };

export type IdentityAdapterReceiverDependenciesV1 = {
  transport: IdentityAdapterVerifiedTransportV1;
  transaction: IdentityAdapterTransactionPortV1;
  now: () => Date;
};

export type IdentityAdapterRequestCandidateV1 =
  | (Omit<IdentityAdapterAssertionV1, 'apiVersion'> & { apiVersion: string })
  | (Omit<IdentityAdapterLifecycleCommandV1, 'apiVersion'> & { apiVersion: string });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function boundedString(value: unknown, min: number, max: number): value is string {
  if (typeof value !== 'string') return false;
  const length = Array.from(value).length;
  return length >= min && length <= max;
}

const IDENTITY_ADAPTER_EMAIL =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

function emailString(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    Array.from(value).length <= max &&
    IDENTITY_ADAPTER_EMAIL.test(value)
  );
}

const IDENTITY_ADAPTER_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/;

function isDateTime(value: string): boolean {
  const match = IDENTITY_ADAPTER_DATE_TIME.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const zone = match[7];
  if (month < 1 || month > 12) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day < 1 || day > daysInMonth) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (zone !== 'Z' && zone !== 'z') {
    const [offsetHour, offsetMinute] = zone.slice(1).split(':').map(Number);
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }
  return Number.isFinite(Date.parse(value));
}

export const IDENTITY_ADAPTER_ERROR_CODES: readonly IdentityAdapterErrorCode[] = [
  'identity.api_unsupported',
  'identity.adapter_disabled',
  'identity.adapter_mismatch',
  'identity.organization_mismatch',
  'identity.issuer_mismatch',
  'identity.audience_mismatch',
  'identity.invalid_time',
  'identity.not_yet_valid',
  'identity.expired',
  'identity.replayed',
  'identity.command_conflict',
];

function isIdentityAdapterErrorCode(value: unknown): value is IdentityAdapterErrorCode {
  return (
    typeof value === 'string' && (IDENTITY_ADAPTER_ERROR_CODES as readonly string[]).includes(value)
  );
}

const ASSERTION_KEYS = [
  'apiVersion',
  'kind',
  'assertionId',
  'adapterId',
  'organizationId',
  'issuer',
  'audience',
  'issuedAt',
  'expiresAt',
  'subject',
  'email',
  'displayName',
] as const;

const LIFECYCLE_COMMAND_KEYS = [
  'apiVersion',
  'kind',
  'commandId',
  'adapterId',
  'organizationId',
  'issuer',
  'audience',
  'issuedAt',
  'expiresAt',
  'operation',
] as const;

type ParsedEnvelopeFields = {
  apiVersion: string;
  adapterId: string;
  organizationId: string;
  issuer: string;
  audience: string;
  issuedAt: string;
  expiresAt: string;
};

function parseEnvelopeFields(value: Record<string, unknown>): ParsedEnvelopeFields | null {
  if (typeof value.apiVersion !== 'string') return null;
  if (!boundedString(value.adapterId, 1, 200)) return null;
  if (!boundedString(value.organizationId, 1, 200)) return null;
  if (!boundedString(value.issuer, 1, 2048)) return null;
  if (!boundedString(value.audience, 1, 2048)) return null;
  if (typeof value.issuedAt !== 'string' || typeof value.expiresAt !== 'string') return null;
  return {
    apiVersion: value.apiVersion,
    adapterId: value.adapterId,
    organizationId: value.organizationId,
    issuer: value.issuer,
    audience: value.audience,
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
  };
}

function parseAssertion(value: Record<string, unknown>): IdentityAdapterRequestCandidateV1 | null {
  if (!hasOnlyKeys(value, ASSERTION_KEYS) || value.kind !== 'IdentityAssertionV1') return null;
  const envelope = parseEnvelopeFields(value);
  if (!envelope) return null;
  if (!boundedString(value.assertionId, 1, 200)) return null;
  if (!boundedString(value.subject, 1, 2048)) return null;
  if (!emailString(value.email, 320)) return null;
  if (value.displayName !== undefined && !boundedString(value.displayName, 1, 200)) return null;

  const assertion: Omit<IdentityAdapterAssertionV1, 'apiVersion'> & { apiVersion: string } = {
    ...envelope,
    kind: 'IdentityAssertionV1',
    assertionId: value.assertionId,
    subject: value.subject,
    email: value.email,
  };
  return value.displayName === undefined
    ? assertion
    : { ...assertion, displayName: value.displayName };
}

function parseOperation(value: unknown): IdentityAdapterLifecycleCommandV1['operation'] | null {
  if (!isRecord(value)) return null;
  const operation = value.operation;
  if (typeof operation !== 'string') return null;

  switch (operation) {
    case 'membership.upsert': {
      if (!hasOnlyKeys(value, ['operation', 'subject', 'email', 'role', 'displayName'])) {
        return null;
      }
      if (!boundedString(value.subject, 1, 2048)) return null;
      if (!emailString(value.email, 320)) return null;
      if (
        typeof value.role !== 'string' ||
        !(IDENTITY_ADAPTER_CORE_ROLES as readonly string[]).includes(value.role)
      ) {
        return null;
      }
      if (value.displayName !== undefined && !boundedString(value.displayName, 1, 200)) {
        return null;
      }
      const upsert: {
        operation: 'membership.upsert';
        subject: string;
        email: string;
        role: IdentityAdapterOrgRole;
        displayName?: string;
      } = {
        operation: 'membership.upsert',
        subject: value.subject,
        email: value.email,
        role: value.role as IdentityAdapterOrgRole,
      };
      return value.displayName === undefined
        ? upsert
        : { ...upsert, displayName: value.displayName };
    }
    case 'membership.suspend':
    case 'membership.reactivate':
    case 'membership.remove': {
      if (!hasOnlyKeys(value, ['operation', 'subject'])) return null;
      if (!boundedString(value.subject, 1, 2048)) return null;
      return { operation, subject: value.subject };
    }
    case 'session.revoke': {
      if (!hasOnlyKeys(value, ['operation', 'subject', 'reason'])) return null;
      if (!boundedString(value.subject, 1, 2048)) return null;
      if (value.reason !== undefined && !boundedString(value.reason, 1, 1000)) return null;
      const revoke: { operation: 'session.revoke'; subject: string; reason?: string } = {
        operation: 'session.revoke',
        subject: value.subject,
      };
      return value.reason === undefined ? revoke : { ...revoke, reason: value.reason };
    }
    default:
      return null;
  }
}

function parseLifecycleCommand(
  value: Record<string, unknown>,
): IdentityAdapterRequestCandidateV1 | null {
  if (!hasOnlyKeys(value, LIFECYCLE_COMMAND_KEYS) || value.kind !== 'IdentityLifecycleCommandV1') {
    return null;
  }
  const envelope = parseEnvelopeFields(value);
  if (!envelope) return null;
  if (!boundedString(value.commandId, 1, 200)) return null;
  const operation = parseOperation(value.operation);
  if (!operation) return null;
  return {
    ...envelope,
    kind: 'IdentityLifecycleCommandV1',
    commandId: value.commandId,
    operation,
  };
}

/**
 * The schema's `apiVersion` const is checked by the envelope validator so an
 * unsupported version still yields the contract's rejected receipt.
 */
export function parseIdentityAdapterRequestV1(
  raw: unknown,
): IdentityAdapterRequestCandidateV1 | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'IdentityAssertionV1') return parseAssertion(raw);
  if (raw.kind === 'IdentityLifecycleCommandV1') return parseLifecycleCommand(raw);
  return null;
}

function parseIdentityAdapterBinding(raw: unknown): IdentityAdapterBindingV1 | null {
  if (!isRecord(raw)) return null;
  if (
    !hasOnlyKeys(raw, [
      'apiVersion',
      'adapterId',
      'organizationId',
      'issuer',
      'audience',
      'compatibleCore',
      'status',
    ])
  ) {
    return null;
  }
  if (raw.apiVersion !== IDENTITY_ADAPTER_API_VERSION) return null;
  if (!boundedString(raw.adapterId, 1, 200)) return null;
  if (!boundedString(raw.organizationId, 1, 200)) return null;
  if (!boundedString(raw.issuer, 1, 2048)) return null;
  if (!boundedString(raw.audience, 1, 2048)) return null;
  if (!boundedString(raw.compatibleCore, 1, Number.MAX_SAFE_INTEGER)) return null;
  if (raw.status !== 'active' && raw.status !== 'disabled') return null;
  return {
    apiVersion: IDENTITY_ADAPTER_API_VERSION,
    adapterId: raw.adapterId,
    organizationId: raw.organizationId,
    issuer: raw.issuer,
    audience: raw.audience,
    compatibleCore: raw.compatibleCore,
    status: raw.status,
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function identityAdapterPayloadDigestV1(request: IdentityAdapterRequestV1): string {
  return `sha256:${createHash('sha256').update(stableJson(request)).digest('hex')}`;
}

function identityAdapterRequestId(request: IdentityAdapterRequestCandidateV1): string {
  return request.kind === 'IdentityAssertionV1' ? request.assertionId : request.commandId;
}

function buildReceipt(input: {
  binding: IdentityAdapterBindingV1;
  requestId: string;
  outcome: IdentityAdapterReceiptV1['outcome'];
  replayed: boolean;
  retryable: boolean;
  code?: IdentityAdapterErrorCode;
}): IdentityAdapterReceiptV1 {
  const receipt: IdentityAdapterReceiptV1 = {
    apiVersion: IDENTITY_ADAPTER_API_VERSION,
    kind: 'IdentityAdapterReceiptV1',
    requestId: input.requestId,
    adapterId: input.binding.adapterId,
    organizationId: input.binding.organizationId,
    outcome: input.outcome,
    replayed: input.replayed,
    retryable: input.retryable,
  };
  if (input.code !== undefined) receipt.code = input.code;
  return receipt;
}

function buildEffectReceipt(
  binding: IdentityAdapterBindingV1,
  requestId: string,
  effect: IdentityAdapterEffectResultV1,
): IdentityAdapterReceiptV1 {
  if (effect.outcome === 'rejected') {
    return buildReceipt({
      binding,
      requestId,
      outcome: 'rejected',
      replayed: false,
      retryable: effect.retryable,
      ...(effect.code === undefined ? {} : { code: effect.code }),
    });
  }
  return buildReceipt({
    binding,
    requestId,
    outcome: effect.outcome,
    replayed: false,
    retryable: false,
  });
}

function isEffectResult(value: unknown): value is IdentityAdapterEffectResultV1 {
  if (!isRecord(value)) return false;
  if (value.outcome === 'applied' || value.outcome === 'unchanged') {
    return hasOnlyKeys(value, ['outcome']);
  }
  if (value.outcome !== 'rejected') return false;
  if (!hasOnlyKeys(value, ['outcome', 'retryable', 'code'])) return false;
  return (
    typeof value.retryable === 'boolean' &&
    (value.code === undefined || isIdentityAdapterErrorCode(value.code))
  );
}

function isReceipt(value: unknown): value is IdentityAdapterReceiptV1 {
  if (!isRecord(value)) return false;
  if (
    !hasOnlyKeys(value, [
      'apiVersion',
      'kind',
      'requestId',
      'adapterId',
      'organizationId',
      'outcome',
      'replayed',
      'retryable',
      'code',
    ])
  ) {
    return false;
  }
  if (
    value.apiVersion !== IDENTITY_ADAPTER_API_VERSION ||
    value.kind !== 'IdentityAdapterReceiptV1' ||
    !boundedString(value.requestId, 1, 200) ||
    !boundedString(value.adapterId, 1, 200) ||
    !boundedString(value.organizationId, 1, 200) ||
    typeof value.replayed !== 'boolean' ||
    typeof value.retryable !== 'boolean'
  ) {
    return false;
  }
  if (
    value.outcome !== 'applied' &&
    value.outcome !== 'unchanged' &&
    value.outcome !== 'rejected'
  ) {
    return false;
  }
  return value.code === undefined || isIdentityAdapterErrorCode(value.code);
}

function isReplayClaim(value: unknown): value is IdentityAdapterReplayClaimV1 {
  if (!isRecord(value) || typeof value.claimed !== 'boolean') return false;
  if (!hasOnlyKeys(value, value.claimed ? ['claimed'] : ['claimed', 'entry'])) return false;
  if (value.claimed) return true;
  if (!isRecord(value.entry) || !hasOnlyKeys(value.entry, ['payloadDigest', 'receipt'])) {
    return false;
  }
  return (
    typeof value.entry.payloadDigest === 'string' &&
    /^sha256:[0-9a-f]{64}$/.test(value.entry.payloadDigest) &&
    isReceipt(value.entry.receipt)
  );
}

export async function receiveIdentityAdapterRequestV1(
  dependencies: IdentityAdapterReceiverDependenciesV1,
  inbound: unknown,
): Promise<IdentityAdapterReceiveResultV1> {
  let transportResult: unknown;
  try {
    transportResult = await dependencies.transport.verify(inbound);
  } catch {
    return { ok: false, reason: 'transport_unavailable' };
  }
  if (!isRecord(transportResult) || transportResult.ok !== true) {
    return { ok: false, reason: 'transport_unavailable' };
  }
  const delivery = transportResult.delivery;
  if (!isRecord(delivery)) return { ok: false, reason: 'transport_unavailable' };

  const binding = parseIdentityAdapterBinding(delivery.binding);
  if (!binding) return { ok: false, reason: 'invalid_binding' };

  const candidate = parseIdentityAdapterRequestV1(delivery.message);
  if (!candidate) return { ok: false, reason: 'malformed_request' };

  let now: Date;
  try {
    now = dependencies.now();
  } catch {
    return { ok: false, reason: 'invalid_clock' };
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return { ok: false, reason: 'invalid_clock' };
  }

  const requestId = identityAdapterRequestId(candidate);
  if (!isDateTime(candidate.issuedAt) || !isDateTime(candidate.expiresAt)) {
    return {
      ok: true,
      receipt: buildReceipt({
        binding,
        requestId,
        outcome: 'rejected',
        replayed: false,
        retryable: false,
        code: 'identity.invalid_time',
      }),
    };
  }
  const validation = validateIdentityAdapterEnvelope(candidate as IdentityAdapterEnvelopeV1, {
    adapterId: binding.adapterId,
    organizationId: binding.organizationId,
    issuer: binding.issuer,
    audience: binding.audience,
    status: binding.status,
    now,
  });
  if (!validation.ok) {
    return {
      ok: true,
      receipt: buildReceipt({
        binding,
        requestId,
        outcome: 'rejected',
        replayed: false,
        retryable: validation.retryable,
        code: validation.code,
      }),
    };
  }

  const request = candidate as IdentityAdapterRequestV1;
  const replayKey = identityAdapterReplayKey(request);
  const payloadDigest = identityAdapterPayloadDigestV1(request);
  const expiresAt = new Date(Date.parse(request.expiresAt));

  try {
    const receipt = await dependencies.transaction.transact(async (transaction) => {
      const claim = await transaction.claimReplay({
        adapterId: binding.adapterId,
        organizationId: binding.organizationId,
        key: replayKey,
        payloadDigest,
        expiresAt,
      });

      if (!isReplayClaim(claim)) throw new Error('identity adapter replay claim is invalid');
      if (!claim.claimed) {
        if (claim.entry.payloadDigest !== payloadDigest) {
          return buildReceipt({
            binding,
            requestId,
            outcome: 'rejected',
            replayed: false,
            retryable: false,
            code: 'identity.command_conflict',
          });
        }
        if (
          !isReceipt(claim.entry.receipt) ||
          claim.entry.receipt.requestId !== requestId ||
          claim.entry.receipt.adapterId !== binding.adapterId ||
          claim.entry.receipt.organizationId !== binding.organizationId
        ) {
          throw new Error('identity adapter replay entry does not match the claim');
        }
        return { ...claim.entry.receipt, replayed: true };
      }

      const effect = await transaction.applyEffect({ binding, request });
      if (!isEffectResult(effect)) throw new Error('identity adapter effect result is invalid');
      const appliedReceipt = buildEffectReceipt(binding, requestId, effect);

      await transaction.recordAudit({
        adapterId: binding.adapterId,
        organizationId: binding.organizationId,
        requestId,
        replayKey,
        payloadDigest,
        requestKind: request.kind,
        ...(request.kind === 'IdentityLifecycleCommandV1'
          ? { operation: request.operation.operation }
          : {}),
        outcome: appliedReceipt.outcome,
        ...(appliedReceipt.code === undefined ? {} : { code: appliedReceipt.code }),
        recordedAt: now,
      });
      await transaction.storeReceipt({
        adapterId: binding.adapterId,
        organizationId: binding.organizationId,
        key: replayKey,
        receipt: appliedReceipt,
      });
      return appliedReceipt;
    });

    if (!isReceipt(receipt)) throw new Error('identity adapter receipt is invalid');
    return { ok: true, receipt };
  } catch {
    return { ok: false, reason: 'transaction_unavailable' };
  }
}
