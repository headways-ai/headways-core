import { describe, expect, it } from 'vitest';
import {
  createBinding,
  rebindChannel,
  retireBinding,
  setBindingEnabled,
  type BindingRecord,
  type BindingStore,
  type BindingTx,
  type ConnectionView,
  type RoutineTarget,
} from '../src/bindings.js';

type State = {
  connections: Map<string, ConnectionView>;
  routines: Map<string, RoutineTarget>;
  bindings: Map<string, BindingRecord>;
  suppressed: string[];
};

function clone(state: State): State {
  return {
    connections: new Map(state.connections),
    routines: new Map(state.routines),
    bindings: new Map(state.bindings),
    suppressed: [...state.suppressed],
  };
}

function makeStore(initial: State, opts: { failInsert?: boolean } = {}) {
  let state = clone(initial);
  let nextId = 1;

  const tx: BindingTx = {
    async lockChannel() {},
    async loadConnection(id) {
      return state.connections.get(id) ?? null;
    },
    async findLiveByChannelKey(key) {
      return (
        [...state.bindings.values()].find((b) => b.providerChannelKey === key && !b.retiredAt) ??
        null
      );
    },
    async loadRoutineTarget(id) {
      return state.routines.get(id) ?? null;
    },
    async loadBinding(id) {
      return state.bindings.get(id) ?? null;
    },
    async insertBinding(input) {
      if (opts.failInsert) throw new Error('insert failed');
      const binding: BindingRecord = {
        id: `binding-${nextId++}`,
        organizationId: input.organizationId,
        connectionId: input.connectionId,
        provider: input.provider,
        providerChannelKey: input.providerChannelKey,
        externalWorkspaceId: input.externalWorkspaceId,
        externalChannelId: input.externalChannelId,
        channelName: input.channelName,
        availability: input.availability,
        routineId: input.routineId,
        workstreamId: input.workstreamId,
        enabled: input.enabled,
        version: 1,
        retiredAt: null,
      };
      state.bindings.set(binding.id, binding);
      return binding;
    },
    async updateBinding(id, expectedVersion, patch) {
      const current = state.bindings.get(id);
      if (!current || current.version !== expectedVersion) return null;
      const updated = { ...current, ...patch, version: current.version + 1 };
      state.bindings.set(id, updated);
      return updated;
    },
    async retireBinding(id, expectedVersion) {
      const current = state.bindings.get(id);
      if (!current || current.version !== expectedVersion) return false;
      state.bindings.set(id, {
        ...current,
        retiredAt: new Date().toISOString(),
        enabled: false,
        version: current.version + 1,
      });
      return true;
    },
    async suppressPending(id) {
      state.suppressed.push(id);
      return 1;
    },
  };

  const store: BindingStore = {
    async withTransaction(fn) {
      const before = clone(state);
      try {
        return await fn(tx);
      } catch (error) {
        state = before;
        throw error;
      }
    },
  };

  return { store, state: () => state, tx };
}

const allow = async () => true;
const denyAll = async () => false;

function baseState(): State {
  return {
    connections: new Map([
      [
        'conn-1',
        {
          organizationId: 'org-1',
          provider: 'slack',
          status: 'active',
          consumers: ['messaging'],
          externalAccountId: 'T-1',
        },
      ],
    ]),
    routines: new Map([
      [
        'routine-1',
        {
          routineId: 'routine-1',
          publishedVersionId: 'rv-1',
          runWorkstreamId: 'ws-1',
          workstreamArchived: false,
        },
      ],
    ]),
    bindings: new Map(),
    suppressed: [],
  };
}

const createArgs = {
  actorUserId: 'admin-1',
  organizationId: 'org-1',
  connectionId: 'conn-1',
  providerChannelKey: 'slack|T-1|C-1',
  externalWorkspaceId: 'T-1',
  externalChannelId: 'C-1',
  routineId: 'routine-1',
};

describe('createBinding', () => {
  it('creates a disabled draft with the routine shared target', async () => {
    const { store } = makeStore(baseState());
    const result = await createBinding(store, allow, { ...createArgs, channelName: 'support' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.binding).toMatchObject({
      enabled: false,
      routineId: 'routine-1',
      workstreamId: 'ws-1',
      provider: 'slack',
      version: 1,
    });
  });

  it('refuses a connection that does not allow messaging', async () => {
    const state = baseState();
    state.connections.set('conn-1', {
      ...state.connections.get('conn-1')!,
      consumers: ['data_sync'],
    });
    const { store } = makeStore(state);
    const result = await createBinding(store, allow, createArgs);
    expect(result).toMatchObject({ ok: false, code: 'MESSAGING_CONSUMER_REQUIRED' });
  });

  it('refuses an inactive connection and a foreign connection', async () => {
    const state = baseState();
    state.connections.set('conn-1', {
      ...state.connections.get('conn-1')!,
      status: 'needs_relink',
    });
    expect(await createBinding(makeStore(state).store, allow, createArgs)).toMatchObject({
      ok: false,
      code: 'CONNECTION_NOT_READY',
    });

    const foreign = baseState();
    foreign.connections.set('conn-1', {
      ...foreign.connections.get('conn-1')!,
      organizationId: 'org-2',
    });
    expect(await createBinding(makeStore(foreign).store, allow, createArgs)).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
  });

  it('requires a published version and a shared run home', async () => {
    const unpublished = baseState();
    unpublished.routines.set('routine-1', {
      ...unpublished.routines.get('routine-1')!,
      publishedVersionId: null,
    });
    expect(await createBinding(makeStore(unpublished).store, allow, createArgs)).toMatchObject({
      ok: false,
      code: 'ROUTINE_VERSION_REQUIRED',
    });

    const noHome = baseState();
    noHome.routines.set('routine-1', {
      ...noHome.routines.get('routine-1')!,
      runWorkstreamId: null,
    });
    expect(await createBinding(makeStore(noHome).store, allow, createArgs)).toMatchObject({
      ok: false,
      code: 'ROUTINE_SHARED_WORKSTREAM_REQUIRED',
    });

    const archived = baseState();
    archived.routines.set('routine-1', {
      ...archived.routines.get('routine-1')!,
      workstreamArchived: true,
    });
    expect(await createBinding(makeStore(archived).store, allow, createArgs)).toMatchObject({
      ok: false,
      code: 'ROUTINE_SHARED_WORKSTREAM_REQUIRED',
    });
  });

  it('never lets a second live binding claim the same channel', async () => {
    const { store } = makeStore(baseState());
    expect((await createBinding(store, allow, createArgs)).ok).toBe(true);
    expect(
      await createBinding(store, allow, { ...createArgs, routineId: 'routine-1' }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    });
  });

  it('cannot enable a channel the bot cannot yet use', async () => {
    const { store } = makeStore(baseState());
    const result = await createBinding(store, allow, {
      ...createArgs,
      availability: 'unavailable',
      enabled: true,
    });
    expect(result).toMatchObject({ ok: false, code: 'CHANNEL_UNAVAILABLE' });
  });

  it('denies an unauthorized admin before touching state', async () => {
    const state = baseState();
    const { store, state: current } = makeStore(state);
    expect(await createBinding(store, denyAll, createArgs)).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    expect(current().bindings.size).toBe(0);
  });

  it('rolls back when persistence fails', async () => {
    const { store, state } = makeStore(baseState(), { failInsert: true });
    await expect(createBinding(store, allow, createArgs)).rejects.toThrow('insert failed');
    expect(state().bindings.size).toBe(0);
  });
});

describe('enable and disable', () => {
  async function created() {
    const harness = makeStore(baseState());
    const created = await createBinding(harness.store, allow, createArgs);
    if (!created.ok) throw new Error('seed failed');
    return { ...harness, binding: created.binding };
  }

  it('enables with the expected version and bumps it', async () => {
    const { store, binding } = await created();
    const enabled = await setBindingEnabled(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: binding.id,
      expectedVersion: binding.version,
      enabled: true,
    });
    expect(enabled.ok).toBe(true);
    if (!enabled.ok) return;
    expect(enabled.binding).toMatchObject({ enabled: true, version: 2 });
  });

  it('refuses to enable a binding pinned to a workspace the routine has left', async () => {
    const { store, binding, state } = await created();
    state().routines.set('routine-1', {
      ...state().routines.get('routine-1')!,
      runWorkstreamId: 'ws-replacement',
    });
    const enabled = await setBindingEnabled(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: binding.id,
      expectedVersion: binding.version,
      enabled: true,
    });
    expect(enabled).toMatchObject({ ok: false, code: 'CONFLICT' });
    expect(state().bindings.get(binding.id)!.enabled).toBe(false);
  });

  it('rejects a stale version and an unavailable channel', async () => {
    const { store, binding } = await created();
    expect(
      await setBindingEnabled(store, allow, {
        actorUserId: 'admin-1',
        organizationId: 'org-1',
        bindingId: binding.id,
        expectedVersion: 99,
        enabled: true,
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT' });

    const stale = await created();
    await setBindingEnabled(stale.store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: stale.binding.id,
      expectedVersion: stale.binding.version,
      enabled: false,
    });
    const unavailable = await setBindingEnabled(stale.store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: stale.binding.id,
      expectedVersion: 99,
      enabled: true,
    });
    expect(unavailable).toMatchObject({ ok: false, code: 'CONFLICT' });
  });

  it('suppresses queued posts when disabled', async () => {
    const { store, binding, state } = await created();
    const disabled = await setBindingEnabled(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: binding.id,
      expectedVersion: binding.version,
      enabled: false,
    });
    expect(disabled.ok).toBe(true);
    expect(state().suppressed).toContain(binding.id);
  });
});

describe('rebind and retire', () => {
  async function created() {
    const harness = makeStore(baseState());
    harness.state().routines.set('routine-2', {
      routineId: 'routine-2',
      publishedVersionId: 'rv-2',
      runWorkstreamId: 'ws-2',
      workstreamArchived: false,
    });
    const created = await createBinding(harness.store, allow, createArgs);
    if (!created.ok) throw new Error('seed failed');
    return { ...harness, binding: created.binding };
  }

  it('retires the old generation and pins the replacement to the new routine', async () => {
    const { store, binding, state } = await created();
    const rebound = await rebindChannel(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: binding.id,
      expectedVersion: binding.version,
      routineId: 'routine-2',
    });
    expect(rebound.ok).toBe(true);
    if (!rebound.ok) return;
    expect(rebound.binding).toMatchObject({
      routineId: 'routine-2',
      workstreamId: 'ws-2',
      // A draft stays a draft: rewiring alone must not enable a channel whose
      // verification never happened.
      enabled: false,
      version: 1,
    });
    expect(rebound.binding.id).not.toBe(binding.id);
    const old = state().bindings.get(binding.id)!;
    expect(old.retiredAt).not.toBeNull();
    expect(old.routineId).toBe('routine-1');
    expect(state().suppressed).toContain(binding.id);
  });

  it('keeps an already-enabled channel enabled when only the routine changes', async () => {
    const { store, binding, state } = await created();
    const enabled = await setBindingEnabled(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: binding.id,
      expectedVersion: binding.version,
      enabled: true,
    });
    if (!enabled.ok) throw new Error('enable failed');
    const rebound = await rebindChannel(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: enabled.binding.id,
      expectedVersion: enabled.binding.version,
      routineId: 'routine-2',
    });
    expect(rebound.ok && rebound.binding.enabled).toBe(true);
    expect(state().bindings.get(binding.id)?.retiredAt).not.toBeNull();
  });

  it('refuses to rebind to a routine without a shared home', async () => {
    const { store, binding, state } = await created();
    state().routines.set('routine-3', {
      routineId: 'routine-3',
      publishedVersionId: 'rv-3',
      runWorkstreamId: null,
      workstreamArchived: false,
    });
    const result = await rebindChannel(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: binding.id,
      expectedVersion: binding.version,
      routineId: 'routine-3',
    });
    expect(result).toMatchObject({ ok: false, code: 'ROUTINE_SHARED_WORKSTREAM_REQUIRED' });
    expect(state().bindings.get(binding.id)!.retiredAt).toBeNull();
  });

  it('retires idempotently and guards the version', async () => {
    const { store, binding } = await created();
    expect(
      await retireBinding(store, allow, {
        actorUserId: 'admin-1',
        organizationId: 'org-1',
        bindingId: binding.id,
        expectedVersion: 99,
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT' });

    expect(
      (
        await retireBinding(store, allow, {
          actorUserId: 'admin-1',
          organizationId: 'org-1',
          bindingId: binding.id,
          expectedVersion: binding.version,
        })
      ).ok,
    ).toBe(true);

    expect(
      (
        await retireBinding(store, allow, {
          actorUserId: 'admin-1',
          organizationId: 'org-1',
          bindingId: binding.id,
          expectedVersion: binding.version + 1,
        })
      ).ok,
    ).toBe(true);
  });

  it('frees the channel for a new binding once retired', async () => {
    const { store, binding } = await created();
    await retireBinding(store, allow, {
      actorUserId: 'admin-1',
      organizationId: 'org-1',
      bindingId: binding.id,
      expectedVersion: binding.version,
    });
    const recreated = await createBinding(store, allow, createArgs);
    expect(recreated.ok).toBe(true);
    if (recreated.ok) expect(recreated.binding.id).not.toBe(binding.id);
  });

  it('denies retire for a non-admin', async () => {
    const { store, binding } = await created();
    expect(
      await retireBinding(store, denyAll, {
        actorUserId: 'member-1',
        organizationId: 'org-1',
        bindingId: binding.id,
        expectedVersion: binding.version,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });
});
