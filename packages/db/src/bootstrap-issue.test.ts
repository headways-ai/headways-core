import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  hashBootstrapToken,
  type BootstrapClaimObserver,
  type BootstrapClaimSignal,
} from '@headways/deployment-mode';
import type { PrismaClient } from '../generated/prisma/index.js';
import {
  DEFAULT_BOOTSTRAP_CLAIM_TTL_MS,
  MAX_BOOTSTRAP_CLAIM_TTL_MS,
  issueBootstrapClaim,
  recoverBootstrapClaim,
  type BootstrapClaimIssuanceErrorCode,
} from './bootstrap-issue.js';

type InstallationMode = 'self_hosted' | 'managed_dedicated' | 'managed_shared';
type ClaimStatus = 'pending' | 'claimed' | 'expired' | 'revoked';

type FakeInstallation = { id: string; mode: InstallationMode; singleton: boolean };
type FakeOrganization = { id: string; deletedAt: Date | null };
type FakeClaimRow = {
  id: string;
  installationId: string;
  organizationId: string | null;
  tokenHash: Uint8Array;
  expiresAt: Date;
  claimedAt: Date | null;
  claimedByUserId: string | null;
  authorizedBy: string;
  status: ClaimStatus;
  createdAt: Date;
  updatedAt: Date;
};

type SqlCall = { sql: string; values: unknown[] };
type CreateCall = { data: Record<string, unknown> };
type UpdateManyCall = {
  where: { id?: { in?: string[] }; status?: string };
  data: { status?: string };
};

type FakeState = {
  installations: FakeInstallation[];
  organizations: FakeOrganization[];
  claims: FakeClaimRow[];
  transactionCount: number;
  commitCount: number;
  sql: SqlCall[];
  creates: CreateCall[];
  updateManys: UpdateManyCall[];
};

function createFakePrisma(): { client: PrismaClient; state: FakeState } {
  const state: FakeState = {
    installations: [],
    organizations: [],
    claims: [],
    transactionCount: 0,
    commitCount: 0,
    sql: [],
    creates: [],
    updateManys: [],
  };
  let inTransaction = false;

  function sqlText(strings: TemplateStringsArray, values: unknown[]): string {
    return strings.reduce(
      (text, part, index) => text + part + (index < values.length ? `$${index + 1}` : ''),
      '',
    );
  }

  async function runQuery(text: string, values: unknown[]): Promise<unknown> {
    if (!inTransaction) throw new Error('raw query ran outside the transaction');
    state.sql.push({ sql: text, values: [...values] });
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (normalized.includes('FROM "installations"')) {
      const installationId = values[0];
      return state.installations
        .filter((row) => row.id === installationId && row.singleton)
        .map((row) => ({ id: row.id, mode: row.mode }));
    }
    if (normalized.includes('FROM "organizations"')) {
      if (normalized.includes('WHERE "id" =')) {
        const organizationId = values[0];
        return state.organizations
          .filter((row) => row.id === organizationId)
          .map((row) => ({ id: row.id, deleted: row.deletedAt !== null }));
      }
      return state.organizations
        .map((row) => ({ id: row.id }))
        .sort((left, right) => left.id.localeCompare(right.id));
    }
    if (normalized.includes('FROM "bootstrap_claims"')) {
      const installationId = values[0];
      const organizationId = values[1];
      return state.claims
        .filter(
          (row) =>
            row.installationId === installationId &&
            row.organizationId === organizationId &&
            (row.status === 'pending' || row.status === 'claimed'),
        )
        .sort(
          (left, right) =>
            left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id),
        )
        .map((row) => ({ id: row.id }));
    }
    throw new Error(`unexpected raw query: ${normalized}`);
  }

  function copyRow(row: FakeClaimRow): FakeClaimRow {
    return {
      ...row,
      tokenHash: new Uint8Array(row.tokenHash),
      expiresAt: new Date(row.expiresAt),
      claimedAt: row.claimedAt ? new Date(row.claimedAt) : null,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    };
  }

  const tx = {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) =>
      runQuery(sqlText(strings, values), values),
    bootstrapClaim: {
      async findMany(args: { where?: { id?: { in?: string[] } } }): Promise<FakeClaimRow[]> {
        if (!inTransaction) throw new Error('findMany ran outside the transaction');
        const ids = args.where?.id?.in ?? [];
        return state.claims.filter((row) => ids.includes(row.id)).map(copyRow);
      },
      async create(args: { data: Record<string, unknown> }): Promise<FakeClaimRow> {
        if (!inTransaction) throw new Error('create ran outside the transaction');
        state.creates.push({ data: { ...args.data } });
        const data = args.data;
        const tokenHash = data.tokenHash as Uint8Array;
        const collision = state.claims.some((row) =>
          Buffer.from(row.tokenHash).equals(Buffer.from(tokenHash)),
        );
        if (collision) {
          const error = Object.assign(new Error('Unique constraint failed on `token_hash`'), {
            code: 'P2002',
          });
          throw error;
        }
        const createdAt = (data.createdAt as Date | undefined) ?? new Date();
        const row: FakeClaimRow = {
          id: data.id as string,
          installationId: data.installationId as string,
          organizationId: (data.organizationId as string | null | undefined) ?? null,
          tokenHash: new Uint8Array(tokenHash),
          expiresAt: new Date(data.expiresAt as Date),
          claimedAt: (data.claimedAt as Date | null | undefined) ?? null,
          claimedByUserId: (data.claimedByUserId as string | null | undefined) ?? null,
          authorizedBy: data.authorizedBy as string,
          status: (data.status as ClaimStatus | undefined) ?? 'pending',
          createdAt: new Date(createdAt),
          updatedAt: new Date(createdAt),
        };
        state.claims.push(row);
        return copyRow(row);
      },
      async updateMany(args: UpdateManyCall): Promise<{ count: number }> {
        if (!inTransaction) throw new Error('updateMany ran outside the transaction');
        state.updateManys.push(args);
        const ids = args.where.id?.in ?? [];
        let count = 0;
        for (const row of state.claims) {
          if (!ids.includes(row.id)) continue;
          if (args.where.status !== undefined && row.status !== args.where.status) continue;
          if (args.data.status !== undefined) row.status = args.data.status as ClaimStatus;
          count += 1;
        }
        return { count };
      },
    },
  };

  const client = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>): Promise<T> => {
      if (inTransaction) throw new Error('nested transactions are not supported');
      state.transactionCount += 1;
      inTransaction = true;
      const claimsBefore = state.claims.map(copyRow);
      const createsBefore = state.creates.length;
      const updatesBefore = state.updateManys.length;
      try {
        const result = await callback(tx);
        state.commitCount += 1;
        return result;
      } catch (error) {
        state.claims = claimsBefore;
        state.creates.length = createsBefore;
        state.updateManys.length = updatesBefore;
        throw error;
      } finally {
        inTransaction = false;
      }
    },
  } as unknown as PrismaClient;

  return { client, state };
}

function addInstallation(
  state: FakeState,
  mode: InstallationMode = 'self_hosted',
  singleton = true,
): FakeInstallation {
  const installation: FakeInstallation = { id: randomUUID(), mode, singleton };
  state.installations.push(installation);
  return installation;
}

function addOrganization(state: FakeState, deletedAt: Date | null = null): FakeOrganization {
  const organization: FakeOrganization = { id: randomUUID(), deletedAt };
  state.organizations.push(organization);
  return organization;
}

function addClaim(
  state: FakeState,
  input: {
    installationId: string;
    organizationId: string;
    status: ClaimStatus;
    expiresAt: Date;
    createdAt?: Date;
    token?: string;
  },
): { row: FakeClaimRow; token: string } {
  const token = input.token ?? randomBytes(32).toString('base64url');
  const hex = hashBootstrapToken(token).slice('sha256:'.length);
  const createdAt = input.createdAt ?? new Date();
  const row: FakeClaimRow = {
    id: randomUUID(),
    installationId: input.installationId,
    organizationId: input.organizationId,
    tokenHash: new Uint8Array(Buffer.from(hex, 'hex')),
    expiresAt: input.expiresAt,
    claimedAt: input.status === 'claimed' ? createdAt : null,
    claimedByUserId: input.status === 'claimed' ? 'seeded-owner' : null,
    authorizedBy: 'seeded-operator',
    status: input.status,
    createdAt,
    updatedAt: createdAt,
  };
  state.claims.push(row);
  return { row, token };
}

function setup(mode: InstallationMode = 'self_hosted') {
  const fake = createFakePrisma();
  const installation = addInstallation(fake.state, mode);
  const organization = addOrganization(fake.state);
  const base = {
    installationId: installation.id,
    organizationId: organization.id,
    authorizedBy: 'operator:deployment-bootstrap',
  };
  return { fake, state: fake.state, installation, organization, base };
}

type RecordedObserver = {
  events: BootstrapClaimSignal[];
  commitCounts: number[];
  observer: BootstrapClaimObserver;
};

function recordingObserver(state: FakeState): RecordedObserver {
  const events: BootstrapClaimSignal[] = [];
  const commitCounts: number[] = [];
  return {
    events,
    commitCounts,
    observer: (signal) => {
      commitCounts.push(state.commitCount);
      events.push(signal);
    },
  };
}

function sha256(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

describe('bootstrap claim issuance input validation', () => {
  const invalidCases: Array<[string, Record<string, unknown>]> = [
    ['a missing installation id', { installationId: '' }],
    ['a blank installation id', { installationId: '   ' }],
    ['a missing organization id', { organizationId: '' }],
    ['a blank organization id', { organizationId: '   ' }],
    ['a missing authorizer', { authorizedBy: '' }],
    ['a blank authorizer', { authorizedBy: '   ' }],
    ['a zero TTL', { ttlMs: 0 }],
    ['a negative TTL', { ttlMs: -1 }],
    ['a fractional TTL', { ttlMs: 1.5 }],
    ['a non-finite TTL', { ttlMs: Number.POSITIVE_INFINITY }],
    ['a NaN TTL', { ttlMs: Number.NaN }],
    ['a TTL over the 24 hour bound', { ttlMs: MAX_BOOTSTRAP_CLAIM_TTL_MS + 1 }],
    ['an invalid Date clock', { now: new Date('not-a-date') }],
    ['an unparseable string clock', { now: 'not-a-date' }],
    ['an empty supplied token', { token: '' }],
    ['a blank supplied token', { token: '   ' }],
    ['a non-function observer', { observer: 'not-a-function' }],
  ];

  it.each(invalidCases)('rejects %s before opening a transaction', async (_label, override) => {
    const { fake, state, base } = setup();
    const recorder = recordingObserver(state);
    const input: Record<string, unknown> = { ...base, ...override };
    if (!('observer' in override)) input.observer = recorder.observer;

    await expect(issueBootstrapClaim(fake.client, input as never)).resolves.toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
    await expect(recoverBootstrapClaim(fake.client, input as never)).resolves.toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
    expect(state.transactionCount).toBe(0);
    expect(state.sql).toHaveLength(0);
    expect(state.claims).toHaveLength(0);
    expect(recorder.events).toHaveLength(0);
  });

  it('rejects a missing input object', async () => {
    const { fake, state } = setup();
    await expect(issueBootstrapClaim(fake.client, undefined as never)).resolves.toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
    await expect(recoverBootstrapClaim(fake.client, null as never)).resolves.toEqual({
      ok: false,
      code: 'INVALID_INPUT',
    });
    expect(state.transactionCount).toBe(0);
  });

  it('normalizes whitespace around identities and authorizers', async () => {
    const { fake, state, installation, organization } = setup();
    const result = await issueBootstrapClaim(fake.client, {
      installationId: ` ${installation.id} `,
      organizationId: ` ${organization.id} `,
      authorizedBy: '  operator:trimmed  ',
    });
    expect(result).toMatchObject({
      ok: true,
      installationId: installation.id,
      organizationId: organization.id,
    });
    expect(state.claims).toEqual([
      expect.objectContaining({
        installationId: installation.id,
        organizationId: organization.id,
        authorizedBy: 'operator:trimmed',
      }),
    ]);
  });
});

describe('bootstrap claim TTL bounds', () => {
  const now = new Date('2026-12-30T12:00:00.000Z');

  it('defaults to a 15 minute lifetime computed from the injected clock', async () => {
    const { fake, state, base, installation, organization } = setup();
    const result = await issueBootstrapClaim(fake.client, { ...base, now });
    expect(DEFAULT_BOOTSTRAP_CLAIM_TTL_MS).toBe(15 * 60 * 1000);
    expect(result).toEqual({
      ok: true,
      claimId: expect.any(String),
      token: expect.any(String),
      expiresAt: '2026-12-30T12:15:00.000Z',
      installationId: installation.id,
      organizationId: organization.id,
    });
    expect(state.claims).toHaveLength(1);
    expect(state.claims[0]).toMatchObject({
      expiresAt: new Date('2026-12-30T12:15:00.000Z'),
      status: 'pending',
      createdAt: now,
    });
    expect(state.creates[0]?.data.expiresAt).toEqual(new Date('2026-12-30T12:15:00.000Z'));
  });

  it('accepts the smallest positive TTL and the exact 24 hour maximum', async () => {
    const short = setup();
    await expect(
      issueBootstrapClaim(short.fake.client, { ...short.base, now, ttlMs: 1 }),
    ).resolves.toMatchObject({
      ok: true,
      expiresAt: '2026-12-30T12:00:00.001Z',
    });

    const longest = setup();
    await expect(
      issueBootstrapClaim(longest.fake.client, {
        ...longest.base,
        now,
        ttlMs: MAX_BOOTSTRAP_CLAIM_TTL_MS,
      }),
    ).resolves.toMatchObject({
      ok: true,
      expiresAt: '2026-12-31T12:00:00.000Z',
    });
    expect(MAX_BOOTSTRAP_CLAIM_TTL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('rejects a TTL over the maximum before any database work', async () => {
    const { fake, state, base } = setup();
    await expect(
      issueBootstrapClaim(fake.client, { ...base, now, ttlMs: MAX_BOOTSTRAP_CLAIM_TTL_MS + 1 }),
    ).resolves.toEqual({ ok: false, code: 'INVALID_INPUT' });
    expect(state.transactionCount).toBe(0);
  });

  it('accepts an ISO string clock and computes the same expiry', async () => {
    const { fake, base } = setup();
    const result = await issueBootstrapClaim(fake.client, {
      ...base,
      now: '2026-12-30T12:00:00.000Z',
      ttlMs: 60_000,
    });
    expect(result).toMatchObject({ ok: true, expiresAt: '2026-12-30T12:01:00.000Z' });
  });
});

describe('bootstrap claim token entropy', () => {
  it('generates a distinct 32-byte base64url token per issuance', async () => {
    const fake = createFakePrisma();
    const state = fake.state;
    const installation = addInstallation(state, 'managed_shared');
    const issued: Array<{ claimId: string; token: string }> = [];

    for (let index = 0; index < 8; index += 1) {
      const organization = addOrganization(state);
      const result = await issueBootstrapClaim(fake.client, {
        installationId: installation.id,
        organizationId: organization.id,
        authorizedBy: 'control-plane:shared-provisioning',
      });
      if (!result.ok) throw new Error(`issuance failed: ${result.code}`);
      issued.push({ claimId: result.claimId, token: result.token });
    }

    const tokens = issued.map((entry) => entry.token);
    expect(new Set(tokens).size).toBe(tokens.length);
    for (const { claimId, token } of issued) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
      const stored = state.claims.find((row) => row.id === claimId);
      expect(stored?.tokenHash).toHaveLength(32);
      expect(Buffer.from(stored?.tokenHash ?? new Uint8Array()).toString('hex')).toBe(
        sha256(token).toString('hex'),
      );
    }
    expect(JSON.stringify(state.creates)).not.toContain(tokens[0]!);
  });

  it('uses a caller-supplied token only as a test and seeding seam', async () => {
    const { fake, state, base } = setup();
    const supplied = `operator-supplied-token-${randomUUID()}`;
    const result = await issueBootstrapClaim(fake.client, { ...base, token: supplied });
    expect(result).toMatchObject({ ok: true, token: supplied });
    const create = state.creates[0]!;
    expect(Buffer.from(create.data.tokenHash as Uint8Array).toString('hex')).toBe(
      sha256(supplied).toString('hex'),
    );
    expect(JSON.stringify(create.data)).not.toContain(supplied);
  });
});

describe('bootstrap claim hash-only storage contract', () => {
  it('stores only the 32-byte SHA-256 token hash and returns the plaintext token once', async () => {
    const { fake, state, base } = setup();
    const result = await issueBootstrapClaim(fake.client, base);
    if (!result.ok) throw new Error(`issuance failed: ${result.code}`);
    expect(Object.keys(result).sort()).toEqual([
      'claimId',
      'expiresAt',
      'installationId',
      'ok',
      'organizationId',
      'token',
    ]);

    const create = state.creates[0]!;
    expect(Object.keys(create.data).sort()).toEqual([
      'authorizedBy',
      'createdAt',
      'expiresAt',
      'id',
      'installationId',
      'organizationId',
      'status',
      'tokenHash',
    ]);
    expect(create.data.status).toBe('pending');
    expect(create.data).not.toHaveProperty('token');
    const tokenHash = create.data.tokenHash as Uint8Array;
    expect(tokenHash).toBeInstanceOf(Uint8Array);
    expect(tokenHash).toHaveLength(32);
    expect(Buffer.from(tokenHash).equals(sha256(result.token))).toBe(true);
    expect(Buffer.from(tokenHash).toString('hex')).toBe(
      hashBootstrapToken(result.token).slice('sha256:'.length),
    );
    expect(JSON.stringify(create.data)).not.toContain(result.token);
    expect(JSON.stringify(state.claims)).not.toContain(result.token);
  });

  it('keeps the shipping schema free of a plaintext bootstrap token column', () => {
    const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
    const model = /model BootstrapClaim \{([\s\S]*?)\n\}/.exec(schema)?.[1];
    expect(model).toBeDefined();
    expect(model).toMatch(/\btokenHash\s+Bytes/);
    expect(model).not.toMatch(/\btoken\s+String/);
    expect(model).toContain('@@map("bootstrap_claims")');
  });

  it('emits redacted creation signals after commit without the plaintext token', async () => {
    const { fake, state, base } = setup();
    const recorder = recordingObserver(state);
    const result = await issueBootstrapClaim(fake.client, {
      ...base,
      observer: recorder.observer,
    });
    if (!result.ok) throw new Error(`issuance failed: ${result.code}`);
    expect(recorder.events.map((event) => `${event.kind}:${event.event}`)).toEqual([
      'audit:bootstrap.claim.created',
      'log:bootstrap.claim.created',
      'metric:bootstrap.claim.created',
    ]);
    expect(recorder.events.every((event) => event.redacted && event.outcome === 'success')).toBe(
      true,
    );
    expect(recorder.commitCounts).toEqual([1, 1, 1]);
    const serialized = JSON.stringify(recorder.events);
    expect(serialized).not.toContain(result.token);
    expect(serialized).not.toContain(sha256(result.token).toString('hex'));
    for (const event of recorder.events) {
      expect(event).toMatchObject({
        claimId: result.claimId,
        installationId: base.installationId,
        organizationId: base.organizationId,
        status: 'pending',
      });
    }
  });
});

describe('bootstrap claim issuance transaction and lock contract', () => {
  it('locks installation, live claims, then organization inside one transaction', async () => {
    const { fake, state, base } = setup();
    const result = await issueBootstrapClaim(fake.client, base);
    expect(result.ok).toBe(true);
    expect(state.transactionCount).toBe(1);
    expect(state.commitCount).toBe(1);

    const normalized = state.sql.map((call) => call.sql.replace(/\s+/g, ' '));
    const installationIndex = normalized.findIndex((sql) => sql.includes('FROM "installations"'));
    const organizationIndex = normalized.findIndex((sql) => sql.includes('FROM "organizations"'));
    const claimsIndex = normalized.findIndex((sql) => sql.includes('FROM "bootstrap_claims"'));
    expect(installationIndex).toBeGreaterThanOrEqual(0);
    expect(claimsIndex).toBeGreaterThan(installationIndex);
    expect(organizationIndex).toBeGreaterThan(claimsIndex);
    expect(normalized[installationIndex]).toContain('FOR UPDATE');
    expect(normalized[organizationIndex]).toContain('FOR UPDATE');
    expect(normalized[claimsIndex]).toContain('FOR UPDATE');
    expect(normalized[installationIndex]).toContain('"singleton" = true');
    expect(normalized[claimsIndex]).toContain("\"status\" IN ('pending', 'claimed')");
  });

  it('locks the installation and live claims inside one recovery transaction', async () => {
    const { fake, state, base, installation, organization } = setup();
    addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'pending',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const result = await recoverBootstrapClaim(fake.client, base);
    expect(result.ok).toBe(true);
    expect(state.transactionCount).toBe(1);
    expect(state.commitCount).toBe(1);
    const normalized = state.sql.map((call) => call.sql.replace(/\s+/g, ' '));
    const installationIndex = normalized.findIndex((sql) => sql.includes('FROM "installations"'));
    const claimsIndex = normalized.findIndex((sql) => sql.includes('FROM "bootstrap_claims"'));
    const organizationIndex = normalized.findIndex((sql) => sql.includes('FROM "organizations"'));
    expect(installationIndex).toBeGreaterThanOrEqual(0);
    expect(claimsIndex).toBeGreaterThan(installationIndex);
    expect(organizationIndex).toBeGreaterThan(claimsIndex);
    expect(normalized[installationIndex]).toContain('FOR UPDATE');
    expect(normalized[claimsIndex]).toContain('FOR UPDATE');
    expect(normalized[organizationIndex]).toContain('FOR UPDATE');
  });
});

describe('issueBootstrapClaim conflicts and scope', () => {
  const now = new Date();

  function expectCode(result: unknown, code: string) {
    expect(result).toEqual({ ok: false, code });
  }

  it('fails closed with ALREADY_CLAIMED when a claim was already claimed', async () => {
    const { fake, state, base, installation, organization } = setup();
    addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'claimed',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const recorder = recordingObserver(state);
    const result = await issueBootstrapClaim(fake.client, {
      ...base,
      now,
      observer: recorder.observer,
    });
    expectCode(result, 'ALREADY_CLAIMED');
    expect(state.claims).toHaveLength(1);
    expect(state.creates).toHaveLength(0);
    expect(state.updateManys).toHaveLength(0);
    expect(recorder.events).toHaveLength(0);
    expect(state.commitCount).toBe(1);
  });

  it('fails closed with PENDING_CLAIM_EXISTS while an unexpired pending claim exists', async () => {
    const { fake, state, base, installation, organization } = setup();
    addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const recorder = recordingObserver(state);
    const result = await issueBootstrapClaim(fake.client, {
      ...base,
      now,
      observer: recorder.observer,
    });
    expectCode(result, 'PENDING_CLAIM_EXISTS');
    expect(state.claims).toHaveLength(1);
    expect(state.creates).toHaveLength(0);
    expect(recorder.events).toHaveLength(0);
  });

  it('ignores an expired pending claim when issuing a replacement without mutating it', async () => {
    const { fake, state, base, installation, organization } = setup();
    const old = addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() - 60_000),
      createdAt: new Date(now.getTime() - 120_000),
    });
    const result = await issueBootstrapClaim(fake.client, { ...base, now });
    expect(result.ok).toBe(true);
    expect(state.claims).toHaveLength(2);
    expect(state.claims.find((row) => row.id === old.row.id)).toMatchObject({ status: 'pending' });
    expect(state.updateManys).toHaveLength(0);
  });

  it('reports a missing or non-singleton installation', async () => {
    const { fake, state, base } = setup();
    const missingInstallation = await issueBootstrapClaim(fake.client, {
      ...base,
      installationId: randomUUID(),
    });
    expectCode(missingInstallation, 'INSTALLATION_NOT_FOUND');

    state.installations[0]!.singleton = false;
    const nonSingleton = await issueBootstrapClaim(fake.client, base);
    expectCode(nonSingleton, 'INSTALLATION_NOT_FOUND');
    expect(state.claims).toHaveLength(0);
    expect(state.creates).toHaveLength(0);
  });

  it('reports a missing or soft-deleted organization', async () => {
    const { fake, state, base } = setup();
    const missing = await issueBootstrapClaim(fake.client, {
      ...base,
      organizationId: randomUUID(),
    });
    expectCode(missing, 'ORGANIZATION_NOT_FOUND');

    state.organizations[0]!.deletedAt = new Date('2026-12-30T12:00:00.000Z');
    const deleted = await issueBootstrapClaim(fake.client, base);
    expectCode(deleted, 'ORGANIZATION_NOT_FOUND');
    expect(state.claims).toHaveLength(0);
    expect(state.creates).toHaveLength(0);
  });

  it('refuses a second organization in self_hosted and managed_dedicated modes', async () => {
    for (const mode of ['self_hosted', 'managed_dedicated'] as const) {
      const { fake, state, installation } = setup(mode);
      const first = state.organizations[0]!;
      const second = addOrganization(state);
      const base = {
        installationId: installation.id,
        authorizedBy: 'operator:single-org',
      };

      const forSecond = await issueBootstrapClaim(fake.client, {
        ...base,
        organizationId: second.id,
      });
      expectCode(forSecond, 'ORGANIZATION_LIMIT_REACHED');

      const forFirst = await issueBootstrapClaim(fake.client, {
        ...base,
        organizationId: first.id,
      });
      expectCode(forFirst, 'ORGANIZATION_LIMIT_REACHED');
      expect(state.claims).toHaveLength(0);
      expect(state.creates).toHaveLength(0);
    }
  });

  it('scopes conflict checks per organization in managed_shared mode', async () => {
    const { fake, state, installation } = setup('managed_shared');
    const organizationA = state.organizations[0]!;
    const organizationB = addOrganization(state);
    addClaim(state, {
      installationId: installation.id,
      organizationId: organizationA.id,
      status: 'claimed',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const base = { installationId: installation.id, authorizedBy: 'control-plane:shared' };

    const forA = await issueBootstrapClaim(fake.client, {
      ...base,
      organizationId: organizationA.id,
      now,
    });
    expectCode(forA, 'ALREADY_CLAIMED');

    const forB = await issueBootstrapClaim(fake.client, {
      ...base,
      organizationId: organizationB.id,
      now,
    });
    expect(forB.ok).toBe(true);
    if (!forB.ok) throw new Error('expected issuance for organization B');
    expect(forB.organizationId).toBe(organizationB.id);
    expect(state.claims.filter((row) => row.organizationId === organizationA.id)).toHaveLength(1);
    expect(state.claims.filter((row) => row.organizationId === organizationB.id)).toHaveLength(1);
  });

  it('maps a token-hash unique collision to TOKEN_CONFLICT without leaving a claim behind', async () => {
    const { fake, state, base, installation, organization } = setup();
    const existingToken = `existing-${randomUUID()}`;
    addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'revoked',
      expiresAt: new Date(now.getTime() - 60_000),
      token: existingToken,
    });
    const recorder = recordingObserver(state);
    const result = await issueBootstrapClaim(fake.client, {
      ...base,
      token: existingToken,
      observer: recorder.observer,
    });
    expectCode(result, 'TOKEN_CONFLICT');
    expect(state.claims).toHaveLength(1);
    expect(state.creates).toHaveLength(0);
    expect(recorder.events).toHaveLength(0);
    expect(state.commitCount).toBe(0);
  });
});

describe('recoverBootstrapClaim recovery seam', () => {
  const now = new Date();

  it('atomically revokes every pending claim and issues a fresh single-use token', async () => {
    const { fake, state, base, installation, organization } = setup();
    const active = addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 60_000),
      createdAt: new Date(now.getTime() - 120_000),
    });
    const expired = addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() - 60_000),
      createdAt: new Date(now.getTime() - 240_000),
    });
    const alreadyRevoked = addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'revoked',
      expiresAt: new Date(now.getTime() - 10_000),
      createdAt: new Date(now.getTime() - 360_000),
    });
    const recorder = recordingObserver(state);

    const result = await recoverBootstrapClaim(fake.client, {
      ...base,
      now,
      observer: recorder.observer,
    });
    if (!result.ok) throw new Error(`recovery failed: ${result.code}`);
    expect(Object.keys(result).sort()).toEqual([
      'claimId',
      'expiresAt',
      'installationId',
      'ok',
      'organizationId',
      'revokedClaimIds',
      'token',
    ]);
    expect(result.revokedClaimIds).toEqual([expired.row.id, active.row.id]);
    expect(state.updateManys).toEqual([
      {
        where: { id: { in: [expired.row.id, active.row.id] }, status: 'pending' },
        data: { status: 'revoked' },
      },
    ]);
    expect(state.claims.find((row) => row.id === active.row.id)).toMatchObject({
      status: 'revoked',
    });
    expect(state.claims.find((row) => row.id === expired.row.id)).toMatchObject({
      status: 'revoked',
    });
    expect(state.claims.find((row) => row.id === alreadyRevoked.row.id)).toMatchObject({
      status: 'revoked',
    });
    const fresh = state.claims.find((row) => row.id === result.claimId);
    expect(fresh).toMatchObject({
      status: 'pending',
      installationId: installation.id,
      organizationId: organization.id,
      authorizedBy: base.authorizedBy,
      claimedAt: null,
      claimedByUserId: null,
    });
    expect(fresh?.tokenHash).toHaveLength(32);
    expect(Buffer.from(fresh?.tokenHash ?? new Uint8Array()).toString('hex')).toBe(
      sha256(result.token).toString('hex'),
    );
    expect(result.token).not.toBe(active.token);
    expect(result.token).not.toBe(expired.token);
    expect(result.expiresAt).toBe(
      new Date(now.getTime() + DEFAULT_BOOTSTRAP_CLAIM_TTL_MS).toISOString(),
    );

    expect(recorder.events.map((event) => `${event.kind}:${event.event}`)).toEqual([
      'audit:bootstrap.claim.revoked',
      'log:bootstrap.claim.revoked',
      'metric:bootstrap.claim.revoked',
      'audit:bootstrap.claim.revoked',
      'log:bootstrap.claim.revoked',
      'metric:bootstrap.claim.revoked',
      'audit:bootstrap.claim.created',
      'log:bootstrap.claim.created',
      'metric:bootstrap.claim.created',
    ]);
    expect(recorder.events.slice(0, 6).map((event) => event.claimId)).toEqual([
      expired.row.id,
      expired.row.id,
      expired.row.id,
      active.row.id,
      active.row.id,
      active.row.id,
    ]);
    expect(recorder.events.slice(6).map((event) => event.claimId)).toEqual([
      result.claimId,
      result.claimId,
      result.claimId,
    ]);
    expect(recorder.events.every((event) => event.redacted)).toBe(true);
    expect(recorder.commitCounts.every((count) => count === 1)).toBe(true);
    expect(JSON.stringify(recorder.events)).not.toContain(result.token);
  });

  it('issues a fresh claim even when no pending claim exists for recovery', async () => {
    const { fake, state, base } = setup();
    const result = await recoverBootstrapClaim(fake.client, { ...base, now });
    expect(result).toMatchObject({ ok: true, revokedClaimIds: [] });
    expect(state.updateManys).toHaveLength(0);
    expect(state.claims).toHaveLength(1);
    expect(state.claims[0]).toMatchObject({ status: 'pending' });
  });

  it('refuses recovery once any claim is claimed, leaving pending claims untouched', async () => {
    const { fake, state, base, installation, organization } = setup();
    addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'claimed',
      expiresAt: new Date(now.getTime() + 60_000),
      createdAt: new Date(now.getTime() - 180_000),
    });
    const pending = addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 60_000),
      createdAt: new Date(now.getTime() - 60_000),
    });
    const recorder = recordingObserver(state);
    const result = await recoverBootstrapClaim(fake.client, {
      ...base,
      now,
      observer: recorder.observer,
    });
    expect(result).toEqual({ ok: false, code: 'ALREADY_CLAIMED' });
    expect(state.claims).toHaveLength(2);
    expect(state.claims.find((row) => row.id === pending.row.id)).toMatchObject({
      status: 'pending',
    });
    expect(state.updateManys).toHaveLength(0);
    expect(state.creates).toHaveLength(0);
    expect(recorder.events).toHaveLength(0);
  });

  it('validates installation, organization, and single-org scope before mutating', async () => {
    const { fake, state, base, installation } = setup();
    const pending = addClaim(state, {
      installationId: installation.id,
      organizationId: base.organizationId,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 60_000),
    });

    const missingInstallation = await recoverBootstrapClaim(fake.client, {
      ...base,
      installationId: randomUUID(),
      now,
    });
    expect(missingInstallation).toEqual({ ok: false, code: 'INSTALLATION_NOT_FOUND' });

    const missingOrganization = await recoverBootstrapClaim(fake.client, {
      ...base,
      organizationId: randomUUID(),
      now,
    });
    expect(missingOrganization).toEqual({ ok: false, code: 'ORGANIZATION_NOT_FOUND' });

    addOrganization(state);
    const limited = await recoverBootstrapClaim(fake.client, { ...base, now });
    expect(limited).toEqual({ ok: false, code: 'ORGANIZATION_LIMIT_REACHED' });
    expect(state.claims).toHaveLength(1);
    expect(state.claims[0]).toMatchObject({ id: pending.row.id, status: 'pending' });
    expect(state.creates).toHaveLength(0);
    expect(state.updateManys).toHaveLength(0);
  });

  it('rolls back revocation and reports TOKEN_CONFLICT when the fresh token hash collides', async () => {
    const { fake, state, base, installation, organization } = setup();
    const pending = addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const collisionToken = `collision-${randomUUID()}`;
    addClaim(state, {
      installationId: installation.id,
      organizationId: organization.id,
      status: 'revoked',
      expiresAt: new Date(now.getTime() - 60_000),
      token: collisionToken,
    });
    const recorder = recordingObserver(state);
    const result = await recoverBootstrapClaim(fake.client, {
      ...base,
      now,
      token: collisionToken,
      observer: recorder.observer,
    });
    expect(result).toEqual({ ok: false, code: 'TOKEN_CONFLICT' });
    expect(state.claims).toHaveLength(2);
    expect(state.claims.find((row) => row.id === pending.row.id)).toMatchObject({
      status: 'pending',
    });
    expect(state.updateManys).toHaveLength(0);
    expect(state.creates).toHaveLength(0);
    expect(recorder.events).toHaveLength(0);
    expect(state.commitCount).toBe(0);
  });

  it('keeps another tenant pending claim untouched in managed_shared recovery', async () => {
    const { fake, state, installation } = setup('managed_shared');
    const organizationA = state.organizations[0]!;
    const organizationB = addOrganization(state);
    const claimA = addClaim(state, {
      installationId: installation.id,
      organizationId: organizationA.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const claimB = addClaim(state, {
      installationId: installation.id,
      organizationId: organizationB.id,
      status: 'pending',
      expiresAt: new Date(now.getTime() + 60_000),
    });

    const result = await recoverBootstrapClaim(fake.client, {
      installationId: installation.id,
      organizationId: organizationA.id,
      authorizedBy: 'control-plane:shared',
      now,
    });
    expect(result).toMatchObject({ ok: true, revokedClaimIds: [claimA.row.id] });
    expect(state.claims.find((row) => row.id === claimB.row.id)).toMatchObject({
      status: 'pending',
    });
  });
});

describe('issuance and recovery error code contract', () => {
  it('documents every public failure code in the exported union', () => {
    const codes: BootstrapClaimIssuanceErrorCode[] = [
      'INVALID_INPUT',
      'INSTALLATION_NOT_FOUND',
      'ORGANIZATION_NOT_FOUND',
      'ORGANIZATION_LIMIT_REACHED',
      'ALREADY_CLAIMED',
      'PENDING_CLAIM_EXISTS',
      'TOKEN_CONFLICT',
    ];
    expect(new Set(codes).size).toBe(codes.length);
  });
});
