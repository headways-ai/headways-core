import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  IDENTITY_ADAPTER_API_VERSION,
  IDENTITY_ADAPTER_CORE_ROLES,
  type IdentityAdapterAssertionV1,
  type IdentityAdapterBindingV1,
  type IdentityAdapterLifecycleCommandV1,
  type IdentityAdapterOrgRole,
  type IdentityAdapterReceiptV1,
} from '../../packages/auth/src/identity-adapter.js';
import {
  IDENTITY_ADAPTER_ERROR_CODES,
  parseIdentityAdapterRequestV1,
  receiveIdentityAdapterRequestV1,
  type IdentityAdapterAuditRecordV1,
  type IdentityAdapterEffectInputV1,
  type IdentityAdapterEffectResultV1,
  type IdentityAdapterReceiverDependenciesV1,
  type IdentityAdapterStoredReceiptV1,
  type IdentityAdapterTransactionPortV1,
  type IdentityAdapterTransactionV1,
  type IdentityAdapterTransportResultV1,
  type IdentityAdapterVerifiedTransportV1,
} from '../../packages/auth/src/identity-adapter-receiver.js';

const now = new Date('2026-12-26T00:00:00.000Z');
const issuedAt = new Date(now.getTime() - 60_000).toISOString();
const expiresAt = new Date(now.getTime() + 300_000).toISOString();

const activeBinding: IdentityAdapterBindingV1 = {
  apiVersion: IDENTITY_ADAPTER_API_VERSION,
  adapterId: 'synthetic-identity',
  organizationId: 'org-1',
  issuer: 'https://idp.example.test',
  audience: 'headways-core',
  compatibleCore: '>=1.0.0',
  status: 'active',
};

function assertion(
  overrides: Partial<IdentityAdapterAssertionV1> = {},
): IdentityAdapterAssertionV1 {
  return {
    apiVersion: IDENTITY_ADAPTER_API_VERSION,
    kind: 'IdentityAssertionV1',
    assertionId: 'assertion-1',
    adapterId: activeBinding.adapterId,
    organizationId: activeBinding.organizationId,
    issuer: activeBinding.issuer,
    audience: activeBinding.audience,
    issuedAt,
    expiresAt,
    subject: 'external-subject-1',
    email: 'member@example.test',
    ...overrides,
  };
}

function command(
  overrides: Partial<IdentityAdapterLifecycleCommandV1> = {},
): IdentityAdapterLifecycleCommandV1 {
  return {
    apiVersion: IDENTITY_ADAPTER_API_VERSION,
    kind: 'IdentityLifecycleCommandV1',
    commandId: 'command-1',
    adapterId: activeBinding.adapterId,
    organizationId: activeBinding.organizationId,
    issuer: activeBinding.issuer,
    audience: activeBinding.audience,
    issuedAt,
    expiresAt,
    operation: {
      operation: 'membership.upsert',
      subject: 'external-subject-1',
      email: 'member@example.test',
      role: 'member',
    },
    ...overrides,
  };
}

type Membership = { role: IdentityAdapterOrgRole; status: 'active' | 'suspended' };

type Reservation = {
  payloadDigest: string;
  receipt: IdentityAdapterReceiptV1 | null;
  expiresAt: Date;
};

type HarnessState = {
  reservations: Map<string, Reservation>;
  audits: IdentityAdapterAuditRecordV1[];
  memberships: Map<string, Membership>;
  sessions: Set<string>;
  effects: IdentityAdapterEffectInputV1[];
};

type HarnessPolicy = (
  input: IdentityAdapterEffectInputV1,
  state: HarnessState,
) => IdentityAdapterEffectResultV1;

type HarnessFailure = 'claim' | 'effect' | 'audit' | 'receipt' | 'transaction';

type HarnessOptions = {
  binding?: IdentityAdapterBindingV1;
  policy?: HarnessPolicy;
  fail?: HarnessFailure;
  transport?: IdentityAdapterVerifiedTransportV1;
  now?: () => Date;
};

function emptyState(): HarnessState {
  return {
    reservations: new Map(),
    audits: [],
    memberships: new Map(),
    sessions: new Set(),
    effects: [],
  };
}

function cloneState(state: HarnessState): HarnessState {
  return {
    reservations: new Map(
      [...state.reservations].map(([key, reservation]) => [
        key,
        {
          payloadDigest: reservation.payloadDigest,
          receipt: reservation.receipt ? { ...reservation.receipt } : null,
          expiresAt: new Date(reservation.expiresAt),
        },
      ]),
    ),
    audits: state.audits.map((audit) => ({ ...audit })),
    memberships: new Map(
      [...state.memberships].map(([key, membership]) => [key, { ...membership }]),
    ),
    sessions: new Set(state.sessions),
    effects: state.effects.map((effect) => structuredClone(effect)),
  };
}

function scopedReplayKey(input: {
  adapterId: string;
  organizationId: string;
  key: string;
}): string {
  return `${input.adapterId}\u0000${input.organizationId}\u0000${input.key}`;
}

function fixedTransport(binding: IdentityAdapterBindingV1): IdentityAdapterVerifiedTransportV1 {
  return {
    async verify(inbound): Promise<IdentityAdapterTransportResultV1> {
      return { ok: true, delivery: { binding, message: inbound } };
    },
  };
}

function createPolicy(): HarnessPolicy {
  return (input, state) => {
    if (input.request.kind === 'IdentityAssertionV1') return { outcome: 'unchanged' };
    const { operation } = input.request;
    const membershipKey = `${input.binding.organizationId}\u0000${operation.subject}`;
    switch (operation.operation) {
      case 'membership.upsert': {
        // Synthetic Core policy: adapters may not grant owner; the receiver does not decide this.
        if (operation.role === 'owner') return { outcome: 'rejected', retryable: false };
        const current = state.memberships.get(membershipKey);
        if (current?.role === operation.role && current.status === 'active') {
          return { outcome: 'unchanged' };
        }
        state.memberships.set(membershipKey, { role: operation.role, status: 'active' });
        return { outcome: 'applied' };
      }
      case 'membership.suspend': {
        const current = state.memberships.get(membershipKey);
        if (!current) return { outcome: 'rejected', retryable: false };
        current.status = 'suspended';
        return { outcome: 'applied' };
      }
      case 'membership.reactivate': {
        const current = state.memberships.get(membershipKey);
        if (!current) return { outcome: 'rejected', retryable: false };
        current.status = 'active';
        return { outcome: 'applied' };
      }
      case 'membership.remove': {
        return state.memberships.delete(membershipKey)
          ? { outcome: 'applied' }
          : { outcome: 'unchanged' };
      }
      case 'session.revoke': {
        return state.sessions.delete(membershipKey)
          ? { outcome: 'applied' }
          : { outcome: 'rejected', retryable: false };
      }
    }
  };
}

function createHarness(options: HarnessOptions = {}) {
  const binding = options.binding ?? activeBinding;
  const clock = options.now ?? (() => new Date(now.getTime()));
  const policy: HarnessPolicy = options.policy ?? (() => ({ outcome: 'unchanged' }));
  let failMode: HarnessFailure | null = options.fail ?? null;
  let committed = emptyState();
  let queue: Promise<void> = Promise.resolve();

  const attempts = { transaction: 0, claim: 0, effect: 0, audit: 0, receipt: 0 };

  const transaction: IdentityAdapterTransactionPortV1 = {
    transact<T>(work: (transaction: IdentityAdapterTransactionV1) => Promise<T>): Promise<T> {
      attempts.transaction += 1;
      const run = queue.then(async () => {
        if (failMode === 'transaction') throw new Error('synthetic transaction failure');
        const draft = cloneState(committed);
        const handle: IdentityAdapterTransactionV1 = {
          async claimReplay(input) {
            attempts.claim += 1;
            if (failMode === 'claim') throw new Error('synthetic claim failure');
            const key = scopedReplayKey(input);
            const existing = draft.reservations.get(key);
            if (existing) {
              if (!existing.receipt) throw new Error('synthetic reservation has no receipt');
              return {
                claimed: false,
                entry: { payloadDigest: existing.payloadDigest, receipt: { ...existing.receipt } },
              };
            }
            draft.reservations.set(key, {
              payloadDigest: input.payloadDigest,
              receipt: null,
              expiresAt: new Date(input.expiresAt),
            });
            return { claimed: true };
          },
          async applyEffect(input) {
            attempts.effect += 1;
            if (failMode === 'effect') throw new Error('synthetic effect failure');
            const result = policy(input, draft);
            draft.effects.push(structuredClone(input));
            return result;
          },
          async recordAudit(record) {
            attempts.audit += 1;
            if (failMode === 'audit') throw new Error('synthetic audit failure');
            draft.audits.push({ ...record });
          },
          async storeReceipt(input: IdentityAdapterStoredReceiptV1) {
            attempts.receipt += 1;
            if (failMode === 'receipt') throw new Error('synthetic receipt failure');
            const existing = draft.reservations.get(scopedReplayKey(input));
            if (!existing || existing.receipt) {
              throw new Error('synthetic receipt has no reservation');
            }
            existing.receipt = { ...input.receipt };
          },
        };
        const result = await work(handle);
        committed = draft;
        return result;
      });
      queue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };

  const transport = options.transport ?? fixedTransport(binding);
  const deps: IdentityAdapterReceiverDependenciesV1 = {
    transport,
    transaction,
    now: clock,
  };

  return {
    deps,
    transaction,
    transport,
    now: clock,
    get state() {
      return committed;
    },
    attempts,
    setFail(next: HarnessFailure | null) {
      failMode = next;
    },
    receive(inbound: unknown) {
      return receiveIdentityAdapterRequestV1(deps, inbound);
    },
  };
}

describe('Core identity adapter receiver', () => {
  it('applies an in-policy lifecycle command once through the effect port and returns a contract receipt', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const result = await harness.receive(command());
    expect(result).toEqual({
      ok: true,
      receipt: {
        apiVersion: IDENTITY_ADAPTER_API_VERSION,
        kind: 'IdentityAdapterReceiptV1',
        requestId: 'command-1',
        adapterId: 'synthetic-identity',
        organizationId: 'org-1',
        outcome: 'applied',
        replayed: false,
        retryable: false,
      },
    });
    expect(harness.state.memberships).toEqual(
      new Map([['org-1\u0000external-subject-1', { role: 'member', status: 'active' }]]),
    );
    expect(harness.state.audits).toHaveLength(1);
    expect(harness.state.audits[0]).toMatchObject({
      adapterId: 'synthetic-identity',
      organizationId: 'org-1',
      requestId: 'command-1',
      replayKey: 'IdentityLifecycleCommandV1:command-1',
      requestKind: 'IdentityLifecycleCommandV1',
      operation: 'membership.upsert',
      payloadDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      outcome: 'applied',
    });
    expect(harness.state.audits[0]).not.toHaveProperty('request');
    expect(harness.state.reservations.size).toBe(1);
    expect([...harness.state.reservations.values()][0]?.expiresAt).toEqual(new Date(expiresAt));
    expect(harness.attempts).toMatchObject({ transaction: 1, effect: 1, audit: 1, receipt: 1 });
  });

  it('writes minimal audit metadata without identity claims, reasons, or the request body', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const sessionSubject = 'external-session-subject';
    harness.state.sessions.add(`org-1\u0000${sessionSubject}`);

    await harness.receive(
      command({
        commandId: 'command-audit-upsert',
        operation: {
          operation: 'membership.upsert',
          subject: 'sensitive-subject',
          email: 'sensitive@example.test',
          displayName: 'Sensitive Display Name',
          role: 'viewer',
        },
      }),
    );
    await harness.receive(
      command({
        commandId: 'command-audit-revoke',
        operation: {
          operation: 'session.revoke',
          subject: sessionSubject,
          reason: 'sensitive revocation reason',
        },
      }),
    );

    expect(harness.state.audits).toHaveLength(2);
    expect(harness.state.audits.map((audit) => audit.operation)).toEqual([
      'membership.upsert',
      'session.revoke',
    ]);
    const serialized = JSON.stringify(harness.state.audits);
    for (const sensitive of [
      'sensitive-subject',
      'sensitive@example.test',
      'Sensitive Display Name',
      'sensitive revocation reason',
      sessionSubject,
    ]) {
      expect(serialized).not.toContain(sensitive);
    }
    for (const audit of harness.state.audits) {
      expect(Object.keys(audit).sort()).toEqual([
        'adapterId',
        'operation',
        'organizationId',
        'outcome',
        'payloadDigest',
        'recordedAt',
        'replayKey',
        'requestId',
        'requestKind',
      ]);
      for (const forbidden of ['request', 'subject', 'email', 'displayName', 'reason', 'role']) {
        expect(audit).not.toHaveProperty(forbidden);
      }
    }
  });

  it('accepts an assertion through the policy port without creating a session or membership', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const result = await harness.receive(assertion({ displayName: 'Synthetic Member' }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipt).toMatchObject({
      requestId: 'assertion-1',
      outcome: 'unchanged',
      replayed: false,
      retryable: false,
    });
    expect(harness.state.memberships.size).toBe(0);
    expect(harness.state.sessions.size).toBe(0);
    expect(harness.state.effects).toHaveLength(1);
    expect(harness.attempts.transaction).toBe(1);
  });

  it('rejects messages whose verified binding disagrees with adapter, organization, issuer, or audience', async () => {
    const cases: Array<[Partial<IdentityAdapterAssertionV1>, string]> = [
      [{ adapterId: 'other-adapter' }, 'identity.adapter_mismatch'],
      [{ organizationId: 'org-2' }, 'identity.organization_mismatch'],
      [{ issuer: 'https://other-idp.example.test' }, 'identity.issuer_mismatch'],
      [{ audience: 'other-audience' }, 'identity.audience_mismatch'],
    ];
    const harness = createHarness({ policy: createPolicy() });
    for (const [overrides, code] of cases) {
      const result = await harness.receive(assertion(overrides));
      expect(result).toEqual({
        ok: true,
        receipt: {
          apiVersion: IDENTITY_ADAPTER_API_VERSION,
          kind: 'IdentityAdapterReceiptV1',
          requestId: 'assertion-1',
          adapterId: 'synthetic-identity',
          organizationId: 'org-1',
          outcome: 'rejected',
          replayed: false,
          retryable: false,
          code,
        },
      });
    }
    expect(harness.attempts.transaction).toBe(0);
    expect(harness.state.reservations.size).toBe(0);
    expect(harness.state.audits).toHaveLength(0);
    expect(harness.state.memberships.size).toBe(0);
  });

  it('returns rejected receipts for an unsupported API version and a disabled binding', async () => {
    const active = createHarness({ policy: createPolicy() });
    const unsupported = await active.receive({
      ...assertion(),
      apiVersion: 'identity.headways.dev/v2',
    });
    expect(unsupported.ok).toBe(true);
    if (unsupported.ok) {
      expect(unsupported.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.api_unsupported',
        replayed: false,
        retryable: false,
      });
    }
    expect(active.attempts.transaction).toBe(0);

    const disabled = createHarness({
      binding: { ...activeBinding, status: 'disabled' },
      policy: createPolicy(),
    });
    const result = await disabled.receive(command());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.adapter_disabled',
        replayed: false,
        retryable: false,
      });
    }
    expect(disabled.attempts.transaction).toBe(0);
    expect(disabled.state.reservations.size).toBe(0);
  });

  it('rejects malformed schema shapes before any transaction or effect', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const malformed: unknown[] = [
      null,
      [],
      'assertion',
      { ...assertion(), kind: 'OtherKind' },
      { ...assertion(), assertionId: '' },
      { ...assertion(), email: 'not-an-email' },
      { ...assertion(), subject: '' },
      { ...assertion(), unexpected: true },
      { ...assertion(), displayName: '' },
      { ...assertion(), issuedAt: 123 },
      { ...assertion(), adapterId: 'x'.repeat(201) },
      ...[
        'a..b@example.com',
        '.a@example.com',
        'a@example-.com',
        'a@exa_mple.com',
        'a@example..com',
        'ü@example.com',
      ].map((email) => ({ ...assertion(), email })),
      { ...command(), unexpected: true },
      { ...command(), commandId: '' },
      {
        ...command(),
        operation: {
          operation: 'membership.upsert',
          subject: 'external-subject-1',
          email: 'member@example.test',
        },
      },
      {
        ...command(),
        operation: {
          operation: 'membership.upsert',
          subject: 'external-subject-1',
          email: 'member@example.test',
          role: 'super',
        },
      },
      {
        ...command(),
        operation: {
          operation: 'membership.upsert',
          subject: 'external-subject-1',
          email: 'member@example.test',
          role: 'member',
          extra: true,
        },
      },
      {
        ...command(),
        operation: {
          operation: 'membership.suspend',
          subject: 'external-subject-1',
          reason: 'not allowed here',
        },
      },
      {
        ...command(),
        operation: { operation: 'session.revoke', subject: 'external-subject-1', reason: '' },
      },
      { ...command(), operation: null },
      { ...command(), kind: 'IdentityAssertionV1' },
    ];
    for (const message of malformed) {
      await expect(harness.receive(message)).resolves.toEqual({
        ok: false,
        reason: 'malformed_request',
      });
    }
    expect(harness.attempts.transaction).toBe(0);
    expect(harness.state.memberships.size).toBe(0);
    expect(harness.state.audits).toHaveLength(0);
    expect(harness.state.effects).toHaveLength(0);
  });

  it('accepts only the core organization roles from the pinned contract', () => {
    expect(IDENTITY_ADAPTER_CORE_ROLES).toEqual(['owner', 'admin', 'member', 'viewer']);
    for (const role of IDENTITY_ADAPTER_CORE_ROLES) {
      expect(
        parseIdentityAdapterRequestV1(
          command({
            operation: {
              operation: 'membership.upsert',
              subject: 'external-subject-1',
              email: 'member@example.test',
              role,
            },
          }),
        ),
      ).not.toBeNull();
    }
    expect(
      parseIdentityAdapterRequestV1(
        command({
          operation: {
            operation: 'membership.upsert',
            subject: 'external-subject-1',
            email: 'member@example.test',
            role: 'super' as never,
          },
        }),
      ),
    ).toBeNull();
  });

  it('enforces expiry, inversion, malformed timestamps, and bounded future skew', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const cases: Array<[Partial<IdentityAdapterAssertionV1>, string]> = [
      [{ expiresAt: new Date(now.getTime() - 1).toISOString() }, 'identity.expired'],
      [{ issuedAt: new Date(now.getTime() + 120_000).toISOString() }, 'identity.not_yet_valid'],
      [{ issuedAt: expiresAt, expiresAt: issuedAt }, 'identity.invalid_time'],
      [{ issuedAt: 'not-a-date' }, 'identity.invalid_time'],
      [{ issuedAt: '2026-12-25', expiresAt: '2026-12-27' }, 'identity.invalid_time'],
      [{ issuedAt: '2026-12-24', expiresAt: '2026-12-25' }, 'identity.invalid_time'],
    ];
    for (const [overrides, code] of cases) {
      const result = await harness.receive(assertion(overrides));
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.receipt).toMatchObject({
          outcome: 'rejected',
          code,
          replayed: false,
          retryable: false,
        });
      }
    }
    expect(harness.attempts.transaction).toBe(0);

    const skew = createHarness({ policy: createPolicy() });
    const accepted = await skew.receive(
      assertion({ issuedAt: new Date(now.getTime() + 30_000).toISOString() }),
    );
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.receipt.outcome).toBe('unchanged');
    expect(skew.attempts.transaction).toBe(1);
  });

  it('accepts RFC3339 lowercase t/z timestamps', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const result = await harness.receive(
      assertion({ issuedAt: '2026-12-25t23:59:00z', expiresAt: '2026-12-26t00:05:00z' }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.receipt.outcome).toBe('unchanged');
    expect(harness.attempts.transaction).toBe(1);
  });

  it('returns the original receipt with replayed:true on an identical retry and one effect', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const first = await harness.receive(command());
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const replay = await harness.receive(command());
    expect(replay).toEqual({ ok: true, receipt: { ...first.receipt, replayed: true } });
    expect(harness.attempts.effect).toBe(1);
    expect(harness.attempts.audit).toBe(1);
    expect(harness.state.audits).toHaveLength(1);
    expect(harness.state.effects).toHaveLength(1);
    expect(harness.state.reservations.size).toBe(1);
    expect(harness.state.memberships.size).toBe(1);
  });

  it('rejects a reused id with a different payload and records replayed:false', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const first = await harness.receive(command({ commandId: 'command-1' }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const conflict = await harness.receive(
      command({
        commandId: 'command-1',
        operation: {
          operation: 'membership.upsert',
          subject: 'external-subject-1',
          email: 'changed@example.test',
          role: 'viewer',
        },
      }),
    );
    expect(conflict.ok).toBe(true);
    if (conflict.ok) {
      expect(conflict.receipt).toMatchObject({
        requestId: 'command-1',
        outcome: 'rejected',
        code: 'identity.command_conflict',
        replayed: false,
        retryable: false,
      });
    }
    expect(harness.attempts.effect).toBe(1);
    expect(harness.state.effects).toHaveLength(1);
    expect(harness.state.memberships.get('org-1\u0000external-subject-1')).toEqual({
      role: 'member',
      status: 'active',
    });
    expect(harness.state.audits).toHaveLength(1);
    expect([...harness.state.reservations.values()][0]?.receipt).toEqual(first.receipt);
  });

  it('treats assertion ids as replay keys and rejects changed assertion payloads', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const first = await harness.receive(assertion());
    expect(first.ok).toBe(true);
    const replay = await harness.receive(assertion());
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.receipt.replayed).toBe(true);

    const conflict = await harness.receive(assertion({ email: 'changed@example.test' }));
    expect(conflict.ok).toBe(true);
    if (conflict.ok) {
      expect(conflict.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.command_conflict',
        replayed: false,
      });
    }
    expect(harness.attempts.effect).toBe(1);
    expect(harness.state.audits).toHaveLength(1);
  });

  it('digests the validated full request, including exact timestamps', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const first = await harness.receive(command({ commandId: 'command-digest' }));
    expect(first.ok).toBe(true);

    const reordered = {
      operation: {
        role: 'member',
        email: 'member@example.test',
        subject: 'external-subject-1',
        operation: 'membership.upsert',
      },
      expiresAt,
      issuedAt,
      audience: activeBinding.audience,
      issuer: activeBinding.issuer,
      organizationId: activeBinding.organizationId,
      adapterId: activeBinding.adapterId,
      commandId: 'command-digest',
      kind: 'IdentityLifecycleCommandV1',
      apiVersion: IDENTITY_ADAPTER_API_VERSION,
    };
    const replay = await harness.receive(reordered);
    expect(replay.ok).toBe(true);
    if (replay.ok) expect(replay.receipt.replayed).toBe(true);
    expect(harness.attempts.effect).toBe(1);

    const changedTimestamp = await harness.receive(
      command({
        commandId: 'command-digest',
        issuedAt: new Date(now.getTime() - 30_000).toISOString(),
      }),
    );
    expect(changedTimestamp.ok).toBe(true);
    if (changedTimestamp.ok) {
      expect(changedTimestamp.receipt).toMatchObject({
        outcome: 'rejected',
        code: 'identity.command_conflict',
        replayed: false,
      });
    }
    expect(harness.attempts.effect).toBe(1);
  });

  it('scopes replay keys to the adapter and organization', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const otherOrg = { ...activeBinding, organizationId: 'org-2' };
    const otherAdapter = { ...activeBinding, adapterId: 'other-identity' };

    const first = await harness.receive(command({ commandId: 'shared-command' }));
    const second = await receiveIdentityAdapterRequestV1(
      { transport: fixedTransport(otherOrg), transaction: harness.transaction, now: harness.now },
      command({ commandId: 'shared-command', organizationId: 'org-2' }),
    );
    const third = await receiveIdentityAdapterRequestV1(
      {
        transport: fixedTransport(otherAdapter),
        transaction: harness.transaction,
        now: harness.now,
      },
      command({
        commandId: 'shared-command',
        adapterId: 'other-identity',
        organizationId: 'org-1',
        operation: {
          operation: 'membership.upsert',
          subject: 'external-subject-adapter-2',
          email: 'member@example.test',
          role: 'member',
        },
      }),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(third.ok).toBe(true);
    if (!first.ok || !second.ok || !third.ok) return;
    expect(first.receipt.outcome).toBe('applied');
    expect(second.receipt.outcome).toBe('applied');
    expect(third.receipt.outcome).toBe('applied');
    expect(second.receipt.replayed).toBe(false);
    expect(third.receipt.replayed).toBe(false);
    expect(harness.state.reservations.size).toBe(3);
    expect(harness.attempts.effect).toBe(3);
  });

  it.each(['claim', 'effect', 'audit', 'receipt'] as const)(
    'rolls back reservation, effect, audit, and receipt when %s fails and does not retry',
    async (failure) => {
      const harness = createHarness({ policy: createPolicy(), fail: failure });
      const failed = await harness.receive(command({ commandId: 'command-atomic' }));
      expect(failed).toEqual({ ok: false, reason: 'transaction_unavailable' });
      expect(harness.attempts.transaction).toBe(1);
      expect(harness.state.reservations.size).toBe(0);
      expect(harness.state.audits).toHaveLength(0);
      expect(harness.state.memberships.size).toBe(0);
      expect(harness.state.effects).toHaveLength(0);
      expect(harness.attempts.effect).toBe(failure === 'claim' ? 0 : 1);

      harness.setFail(null);
      const retried = await harness.receive(command({ commandId: 'command-atomic' }));
      expect(retried.ok).toBe(true);
      if (retried.ok) expect(retried.receipt.outcome).toBe('applied');
      expect(harness.state.reservations.size).toBe(1);
      expect(harness.state.audits).toHaveLength(1);
      expect(harness.state.effects).toHaveLength(1);
      expect(harness.state.memberships.get('org-1\u0000external-subject-1')).toEqual({
        role: 'member',
        status: 'active',
      });
    },
  );

  it('fails closed when the transaction boundary is unavailable without retrying', async () => {
    const harness = createHarness({ policy: createPolicy(), fail: 'transaction' });
    const result = await harness.receive(command({ commandId: 'command-outage' }));
    expect(result).toEqual({ ok: false, reason: 'transaction_unavailable' });
    expect(harness.attempts.transaction).toBe(1);
    expect(harness.state.reservations.size).toBe(0);
    expect(harness.state.memberships.size).toBe(0);
  });

  it('fails closed when the effect port returns a code outside the pinned enum', async () => {
    let effects = 0;
    let audits = 0;
    const transaction: IdentityAdapterTransactionPortV1 = {
      async transact<T>(
        work: (transaction: IdentityAdapterTransactionV1) => Promise<T>,
      ): Promise<T> {
        return work({
          async claimReplay() {
            return { claimed: true };
          },
          async applyEffect() {
            effects += 1;
            return { outcome: 'rejected', retryable: false, code: 'not.a.real.code' } as never;
          },
          async recordAudit() {
            audits += 1;
          },
          async storeReceipt() {},
        });
      },
    };
    const harness = createHarness({ policy: createPolicy() });
    const result = await receiveIdentityAdapterRequestV1(
      { transport: harness.transport, transaction, now: harness.now },
      command(),
    );
    expect(result).toEqual({ ok: false, reason: 'transaction_unavailable' });
    expect(effects).toBe(1);
    expect(audits).toBe(0);
  });

  it.each([{ claimed: 'yes' }, { claimed: false, entry: null }])(
    'fails closed when the replay claim result is malformed',
    async (claim) => {
      let effects = 0;
      const transaction: IdentityAdapterTransactionPortV1 = {
        async transact<T>(
          work: (transaction: IdentityAdapterTransactionV1) => Promise<T>,
        ): Promise<T> {
          return work({
            async claimReplay() {
              return claim as never;
            },
            async applyEffect() {
              effects += 1;
              return { outcome: 'applied' } as const;
            },
            async recordAudit() {},
            async storeReceipt() {},
          });
        },
      };
      const harness = createHarness({ policy: createPolicy() });
      const result = await receiveIdentityAdapterRequestV1(
        { transport: harness.transport, transaction, now: harness.now },
        command(),
      );
      expect(result).toEqual({ ok: false, reason: 'transaction_unavailable' });
      expect(effects).toBe(0);
    },
  );

  it('does not repeat an effect when a store failure hides a committed transaction', async () => {
    const harness = createHarness({ policy: createPolicy() });
    let loseFirstResult = true;
    const flaky: IdentityAdapterTransactionPortV1 = {
      async transact<T>(work: (transaction: IdentityAdapterTransactionV1) => Promise<T>) {
        const result = await harness.transaction.transact(work);
        if (loseFirstResult) {
          loseFirstResult = false;
          throw new Error('synthetic connection loss after commit');
        }
        return result;
      },
    };
    const deps: IdentityAdapterReceiverDependenciesV1 = {
      transport: harness.transport,
      transaction: flaky,
      now: harness.now,
    };

    const failed = await receiveIdentityAdapterRequestV1(
      deps,
      command({ commandId: 'command-unknown-outcome' }),
    );
    expect(failed).toEqual({ ok: false, reason: 'transaction_unavailable' });
    expect(harness.attempts.transaction).toBe(1);
    expect(harness.attempts.effect).toBe(1);
    expect(harness.state.reservations.size).toBe(1);
    expect(harness.state.memberships.size).toBe(1);
    expect(harness.state.audits).toHaveLength(1);

    const retried = await receiveIdentityAdapterRequestV1(
      deps,
      command({ commandId: 'command-unknown-outcome' }),
    );
    expect(retried.ok).toBe(true);
    if (retried.ok) expect(retried.receipt.replayed).toBe(true);
    expect(harness.attempts.transaction).toBe(2);
    expect(harness.attempts.effect).toBe(1);
    expect(harness.state.memberships.size).toBe(1);
    expect(harness.state.audits).toHaveLength(1);
  });

  it.each(['returns', 'throws'] as const)(
    'fails closed when transport verification %s an unavailability result',
    async (mode) => {
      let verifications = 0;
      const transport: IdentityAdapterVerifiedTransportV1 = {
        async verify(): Promise<IdentityAdapterTransportResultV1> {
          verifications += 1;
          if (mode === 'throws') throw new Error('synthetic transport outage');
          return { ok: false };
        },
      };
      const harness = createHarness({ policy: createPolicy(), transport });
      const result = await harness.receive(command({ commandId: 'command-transport' }));
      expect(result).toEqual({ ok: false, reason: 'transport_unavailable' });
      expect(verifications).toBe(1);
      expect(harness.attempts.transaction).toBe(0);
      expect(harness.state.reservations.size).toBe(0);
      expect(harness.state.memberships.size).toBe(0);
      expect(harness.state.audits).toHaveLength(0);
    },
  );

  it('fails closed when transport returns a malformed binding', async () => {
    const harness = createHarness({
      transport: fixedTransport({ ...activeBinding, status: 'paused' as never }),
    });
    const result = await harness.receive(command());
    expect(result).toEqual({ ok: false, reason: 'invalid_binding' });
    expect(harness.attempts.transaction).toBe(0);
  });

  it('defers membership and session policy to the Core effect port and never makes a session', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const sessionKey = 'org-1\u0000external-session-subject';
    harness.state.sessions.add(sessionKey);

    const owner = await harness.receive(
      command({
        commandId: 'command-owner',
        operation: {
          operation: 'membership.upsert',
          subject: 'external-subject-2',
          email: 'owner@example.test',
          role: 'owner',
        },
      }),
    );
    expect(owner.ok).toBe(true);
    if (owner.ok) {
      expect(owner.receipt).toMatchObject({
        outcome: 'rejected',
        retryable: false,
        replayed: false,
      });
      expect(owner.receipt.code).toBeUndefined();
    }
    expect(harness.state.memberships.size).toBe(0);
    expect(harness.attempts.effect).toBe(1);

    const revoked = await harness.receive(
      command({
        commandId: 'command-revoke',
        operation: {
          operation: 'session.revoke',
          subject: 'external-session-subject',
          reason: 'synthetic revoke',
        },
      }),
    );
    expect(revoked.ok).toBe(true);
    if (revoked.ok) expect(revoked.receipt.outcome).toBe('applied');
    expect(harness.state.sessions.has(sessionKey)).toBe(false);

    const denied = await harness.receive(
      command({
        commandId: 'command-revoke-unknown',
        operation: { operation: 'session.revoke', subject: 'unknown-subject' },
      }),
    );
    expect(denied.ok).toBe(true);
    if (denied.ok) {
      expect(denied.receipt.outcome).toBe('rejected');
      expect(denied.receipt.code).toBeUndefined();
      expect(denied.receipt.retryable).toBe(false);
    }
    expect(harness.state.sessions.size).toBe(0);

    const asserted = await harness.receive(
      assertion({ assertionId: 'assertion-no-session', subject: 'asserted-subject' }),
    );
    expect(asserted.ok).toBe(true);
    if (asserted.ok) expect(asserted.receipt.outcome).toBe('unchanged');
    expect(harness.state.sessions.size).toBe(0);
    expect(harness.state.memberships.size).toBe(0);
  });

  it('applies suspend, reactivate, and remove through the same policy port', async () => {
    const harness = createHarness({ policy: createPolicy() });
    await harness.receive(command());
    const key = 'org-1\u0000external-subject-1';
    expect(harness.state.memberships.get(key)).toEqual({ role: 'member', status: 'active' });

    const suspended = await harness.receive(
      command({
        commandId: 'command-suspend',
        operation: { operation: 'membership.suspend', subject: 'external-subject-1' },
      }),
    );
    expect(suspended.ok).toBe(true);
    if (suspended.ok) expect(suspended.receipt.outcome).toBe('applied');
    expect(harness.state.memberships.get(key)).toEqual({ role: 'member', status: 'suspended' });

    const reactivated = await harness.receive(
      command({
        commandId: 'command-reactivate',
        operation: { operation: 'membership.reactivate', subject: 'external-subject-1' },
      }),
    );
    expect(reactivated.ok).toBe(true);
    if (reactivated.ok) expect(reactivated.receipt.outcome).toBe('applied');
    expect(harness.state.memberships.get(key)).toEqual({ role: 'member', status: 'active' });

    const removed = await harness.receive(
      command({
        commandId: 'command-remove',
        operation: { operation: 'membership.remove', subject: 'external-subject-1' },
      }),
    );
    expect(removed.ok).toBe(true);
    if (removed.ok) expect(removed.receipt.outcome).toBe('applied');
    expect(harness.state.memberships.has(key)).toBe(false);
    expect(harness.attempts.effect).toBe(4);
    expect(harness.state.audits).toHaveLength(4);
  });

  it.each(['invalid date', 'throws'] as const)(
    'fails closed when the injected clock is %s',
    async (kind) => {
      const harness = createHarness({
        policy: createPolicy(),
        now:
          kind === 'throws'
            ? () => {
                throw new Error('synthetic clock failure');
              }
            : () => new Date('not-a-date'),
      });
      const result = await harness.receive(command());
      expect(result).toEqual({ ok: false, reason: 'invalid_clock' });
      expect(harness.attempts.transaction).toBe(0);
      expect(harness.state.reservations.size).toBe(0);
      expect(harness.state.memberships.size).toBe(0);
    },
  );

  it('serializes concurrent identical deliveries to one reservation, effect, audit, and receipt', async () => {
    const harness = createHarness({ policy: createPolicy() });
    const results = await Promise.all([
      harness.receive(command({ commandId: 'command-concurrent' })),
      harness.receive(command({ commandId: 'command-concurrent' })),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    const replayed = results.map((result) => (result.ok ? result.receipt.replayed : null));
    expect(replayed.sort()).toEqual([false, true]);
    expect(harness.attempts.transaction).toBe(2);
    expect(harness.attempts.effect).toBe(1);
    expect(harness.attempts.audit).toBe(1);
    expect(harness.attempts.receipt).toBe(1);
    expect(harness.state.reservations.size).toBe(1);
    expect(harness.state.effects).toHaveLength(1);
    expect(harness.state.audits).toHaveLength(1);
  });

  it('imports only the local contract and Node crypto, with no network or session issuance', () => {
    const source = readFileSync(
      fileURLToPath(
        new URL('../../packages/auth/src/identity-adapter-receiver.ts', import.meta.url),
      ),
      'utf8',
    );
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
    expect(specifiers).toEqual(['node:crypto', './identity-adapter.js']);
    expect(source).not.toMatch(/\bfetch\s*\(|https?:\/\/|createSession|issueSession/i);
  });

  it('keeps the runtime error-code copy aligned with the pinned schema enum', () => {
    const schema = JSON.parse(
      readFileSync(
        fileURLToPath(
          new URL('../../contracts/extensions/v1/identity-adapter.v1.schema.json', import.meta.url),
        ),
        'utf8',
      ),
    ) as { $defs: { errorCode: { enum: string[] } } };
    expect(IDENTITY_ADAPTER_ERROR_CODES).toEqual(schema.$defs.errorCode.enum);
  });
});
