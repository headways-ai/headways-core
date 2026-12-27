import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

export type BootstrapClaimStatus = 'pending' | 'claimed' | 'expired' | 'revoked';

export type BootstrapClaim = {
  id: string;
  installationId: string;
  organizationId: string | null;
  tokenHash: string;
  expiresAt: string;
  claimedAt: string | null;
  claimedByUserId: string | null;
  authorizedBy: string;
  status: BootstrapClaimStatus;
};

export type CreateBootstrapClaimInput = {
  id?: string;
  installationId: string;
  organizationId?: string | null;
  token: string;
  expiresAt: string | Date;
  authorizedBy: string;
  now?: string | Date;
  observer?: BootstrapClaimObserver;
};

export type BootstrapClaimFailureReason =
  | 'invalid_token'
  | 'expired'
  | 'revoked'
  | 'installation_mismatch'
  | 'claimed_by_other_user';

export type BootstrapClaimRedemption =
  | {
      ok: true;
      claim: BootstrapClaim;
      alreadyClaimed: boolean;
      changed: boolean;
    }
  | {
      ok: false;
      reason: BootstrapClaimFailureReason;
      claim: BootstrapClaim;
      changed: boolean;
    };

export type BootstrapClaimEventName =
  | 'bootstrap.claim.created'
  | 'bootstrap.claim.claimed'
  | 'bootstrap.claim.retry'
  | 'bootstrap.claim.expired'
  | 'bootstrap.claim.revoked'
  | 'bootstrap.claim.rejected';

export type BootstrapClaimSignal = {
  kind: 'audit' | 'log' | 'metric' | 'alert';
  event: BootstrapClaimEventName;
  at: string;
  outcome: 'success' | 'failure';
  claimId: string;
  installationId: string;
  organizationId: string | null;
  actorUserId: string | null;
  status: BootstrapClaimStatus;
  reason?: BootstrapClaimFailureReason;
  level?: 'info' | 'warn';
  metricName?: string;
  metricValue?: number;
  labels?: Record<string, string>;
  alertName?: string;
  redacted: true;
};

export type BootstrapClaimObserver = (signal: BootstrapClaimSignal) => void;

function iso(value: string | Date, field: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${field} must be a valid date`);
  return date.toISOString();
}

export function hashBootstrapToken(token: string): string {
  return `sha256:${createHash('sha256').update(token, 'utf8').digest('hex')}`;
}

function emitBootstrapSignals(
  observer: BootstrapClaimObserver | undefined,
  input: {
    event: BootstrapClaimEventName;
    at: string;
    outcome: 'success' | 'failure';
    claim: BootstrapClaim;
    actorUserId?: string | null;
    reason?: BootstrapClaimFailureReason;
  },
) {
  if (!observer) return;
  const base = {
    event: input.event,
    at: input.at,
    outcome: input.outcome,
    claimId: input.claim.id,
    installationId: input.claim.installationId,
    organizationId: input.claim.organizationId,
    actorUserId: input.actorUserId ?? null,
    status: input.claim.status,
    ...(input.reason ? { reason: input.reason } : {}),
    redacted: true as const,
  };
  observer({ ...base, kind: 'audit' });
  observer({ ...base, kind: 'log', level: input.outcome === 'failure' ? 'warn' : 'info' });
  observer({
    ...base,
    kind: 'metric',
    metricName: 'bootstrap_claim_transitions_total',
    metricValue: 1,
    labels: {
      event: input.event,
      outcome: input.outcome,
      ...(input.reason ? { reason: input.reason } : {}),
    },
  });
  if (input.outcome === 'failure') {
    observer({
      ...base,
      kind: 'alert',
      alertName: 'bootstrap_claim_failure',
      level: 'warn',
    });
  }
}

function tokenMatches(claim: BootstrapClaim, token: string): boolean {
  const expected = Buffer.from(claim.tokenHash.replace(/^sha256:/, ''), 'hex');
  const actual = Buffer.from(hashBootstrapToken(token).replace(/^sha256:/, ''), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createBootstrapClaim(input: CreateBootstrapClaimInput): BootstrapClaim {
  if (!input.installationId) throw new Error('installationId is required');
  if (!input.authorizedBy) throw new Error('authorizedBy is required');
  if (!input.token) throw new Error('bootstrap token is required');
  const createdAt = iso(input.now ?? new Date(), 'now');
  const expiresAt = iso(input.expiresAt, 'expiresAt');
  if (Date.parse(expiresAt) <= Date.parse(createdAt)) {
    throw new Error('bootstrap claim expiry must be after creation');
  }
  const claim: BootstrapClaim = {
    id: input.id ?? randomUUID(),
    installationId: input.installationId,
    organizationId: input.organizationId ?? null,
    tokenHash: hashBootstrapToken(input.token),
    expiresAt,
    claimedAt: null,
    claimedByUserId: null,
    authorizedBy: input.authorizedBy,
    status: 'pending',
  };
  emitBootstrapSignals(input.observer, {
    event: 'bootstrap.claim.created',
    at: createdAt,
    outcome: 'success',
    claim,
  });
  return claim;
}

export function revokeBootstrapClaim(
  claim: BootstrapClaim,
  options: { now?: string | Date; observer?: BootstrapClaimObserver } = {},
): BootstrapClaim {
  if (claim.status !== 'pending') return claim;
  const revoked = { ...claim, status: 'revoked' as const };
  emitBootstrapSignals(options.observer, {
    event: 'bootstrap.claim.revoked',
    at: iso(options.now ?? new Date(), 'now'),
    outcome: 'success',
    claim: revoked,
  });
  return revoked;
}

export function redeemBootstrapClaim(input: {
  claim: BootstrapClaim;
  token: string;
  installationId: string;
  userId: string;
  now?: string | Date;
  observer?: BootstrapClaimObserver;
}): BootstrapClaimRedemption {
  const { claim } = input;
  const now = iso(input.now ?? new Date(), 'now');
  if (input.installationId !== claim.installationId) {
    emitBootstrapSignals(input.observer, {
      event: 'bootstrap.claim.rejected',
      at: now,
      outcome: 'failure',
      claim,
      actorUserId: input.userId,
      reason: 'installation_mismatch',
    });
    return { ok: false, reason: 'installation_mismatch', claim, changed: false };
  }
  if (!tokenMatches(claim, input.token)) {
    emitBootstrapSignals(input.observer, {
      event: 'bootstrap.claim.rejected',
      at: now,
      outcome: 'failure',
      claim,
      actorUserId: input.userId,
      reason: 'invalid_token',
    });
    return { ok: false, reason: 'invalid_token', claim, changed: false };
  }
  if (claim.status === 'revoked') {
    emitBootstrapSignals(input.observer, {
      event: 'bootstrap.claim.rejected',
      at: now,
      outcome: 'failure',
      claim,
      actorUserId: input.userId,
      reason: 'revoked',
    });
    return { ok: false, reason: 'revoked', claim, changed: false };
  }
  if (claim.status === 'expired') {
    emitBootstrapSignals(input.observer, {
      event: 'bootstrap.claim.expired',
      at: now,
      outcome: 'failure',
      claim,
      actorUserId: input.userId,
      reason: 'expired',
    });
    return { ok: false, reason: 'expired', claim, changed: false };
  }
  if (claim.status === 'claimed') {
    if (claim.claimedByUserId === input.userId) {
      emitBootstrapSignals(input.observer, {
        event: 'bootstrap.claim.retry',
        at: now,
        outcome: 'success',
        claim,
        actorUserId: input.userId,
      });
      return { ok: true, claim, alreadyClaimed: true, changed: false };
    }
    emitBootstrapSignals(input.observer, {
      event: 'bootstrap.claim.rejected',
      at: now,
      outcome: 'failure',
      claim,
      actorUserId: input.userId,
      reason: 'claimed_by_other_user',
    });
    return { ok: false, reason: 'claimed_by_other_user', claim, changed: false };
  }

  if (Date.parse(now) >= Date.parse(claim.expiresAt)) {
    const expired = { ...claim, status: 'expired' as const };
    emitBootstrapSignals(input.observer, {
      event: 'bootstrap.claim.expired',
      at: now,
      outcome: 'failure',
      claim: expired,
      actorUserId: input.userId,
      reason: 'expired',
    });
    return {
      ok: false,
      reason: 'expired',
      claim: expired,
      changed: true,
    };
  }
  const claimed = {
    ...claim,
    status: 'claimed' as const,
    claimedAt: now,
    claimedByUserId: input.userId,
  };
  emitBootstrapSignals(input.observer, {
    event: 'bootstrap.claim.claimed',
    at: now,
    outcome: 'success',
    claim: claimed,
    actorUserId: input.userId,
  });
  return {
    ok: true,
    claim: claimed,
    alreadyClaimed: false,
    changed: true,
  };
}

export interface BootstrapClaimStore {
  add(claim: BootstrapClaim): void;
  get(id: string): BootstrapClaim | undefined;
  redeem(input: {
    claimId: string;
    token: string;
    installationId: string;
    userId: string;
    now?: string | Date;
    observer?: BootstrapClaimObserver;
  }): Promise<BootstrapClaimRedemption>;
}

export class InMemoryBootstrapClaimStore implements BootstrapClaimStore {
  private readonly claims = new Map<string, BootstrapClaim>();
  private readonly observer?: BootstrapClaimObserver;

  constructor(observer?: BootstrapClaimObserver) {
    this.observer = observer;
  }

  add(claim: BootstrapClaim): void {
    this.claims.set(claim.id, { ...claim });
  }

  get(id: string): BootstrapClaim | undefined {
    const claim = this.claims.get(id);
    return claim ? { ...claim } : undefined;
  }

  async redeem(input: {
    claimId: string;
    token: string;
    installationId: string;
    userId: string;
    now?: string | Date;
    observer?: BootstrapClaimObserver;
  }): Promise<BootstrapClaimRedemption> {
    const current = this.claims.get(input.claimId);
    if (!current) throw new Error('bootstrap claim not found');
    const result = redeemBootstrapClaim({
      claim: current,
      token: input.token,
      installationId: input.installationId,
      userId: input.userId,
      now: input.now,
      observer: input.observer ?? this.observer,
    });
    if (result.changed) this.claims.set(current.id, result.claim);
    return result;
  }
}
