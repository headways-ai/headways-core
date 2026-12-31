/**
 * Channel-binding lifecycle for administrator-configured messaging.
 *
 * A binding is the product object: one external channel plus the routine whose
 * shared run home its roots land in. The service owns the decisions that must
 * not vary by provider — exclusivity of a live channel, fixed-target
 * requirements, optimistic versioning, and retirement instead of deletion —
 * and delegates all persistence and authority checks to injected ports.
 */

import type { MessagingProvider } from './contracts.js';

export type BindingRecord = {
  id: string;
  organizationId: string;
  connectionId: string;
  provider: MessagingProvider;
  providerChannelKey: string;
  externalWorkspaceId: string;
  externalChannelId: string;
  channelName: string | null;
  availability: string;
  routineId: string | null;
  workstreamId: string | null;
  enabled: boolean;
  /** 021: proactive posting switch, independent of inbound `enabled`. */
  outboundEnabled?: boolean;
  version: number;
  retiredAt: string | null;
};

export type BindingErrorCode =
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'CONNECTION_NOT_READY'
  | 'MESSAGING_CONSUMER_REQUIRED'
  | 'ROUTINE_VERSION_REQUIRED'
  | 'ROUTINE_SHARED_WORKSTREAM_REQUIRED'
  | 'CHANNEL_UNAVAILABLE'
  | 'BINDING_TARGET_REQUIRED';

export type BindingResult =
  | { ok: true; binding: BindingRecord }
  | { ok: false; code: BindingErrorCode; message: string };

export type ConnectionView = {
  organizationId: string;
  provider: MessagingProvider;
  status: string;
  consumers: readonly string[];
  externalAccountId: string | null;
};

export type RoutineTarget = {
  routineId: string;
  publishedVersionId: string | null;
  runWorkstreamId: string | null;
  workstreamArchived: boolean;
};

export type BindingStore = {
  withTransaction<T>(fn: (tx: BindingTx) => Promise<T>): Promise<T>;
};

export type BindingTx = {
  /** Serializes competing admins on the same canonical channel identity. */
  lockChannel(providerChannelKey: string): Promise<void>;
  loadConnection(connectionId: string): Promise<ConnectionView | null>;
  findLiveByChannelKey(providerChannelKey: string): Promise<BindingRecord | null>;
  /** Serialize against a concurrent routine deletion (same advisory key). */
  lockRoutineLifecycle?(routineId: string): Promise<void>;
  loadRoutineTarget(routineId: string, organizationId: string): Promise<RoutineTarget | null>;
  loadBinding(id: string, organizationId: string): Promise<BindingRecord | null>;
  insertBinding(input: {
    organizationId: string;
    connectionId: string;
    provider: MessagingProvider;
    providerChannelKey: string;
    externalWorkspaceId: string;
    externalChannelId: string;
    channelName: string | null;
    availability: string;
    routineId: string;
    workstreamId: string;
    enabled: boolean;
  }): Promise<BindingRecord>;
  updateBinding(
    id: string,
    expectedVersion: number,
    patch: { enabled?: boolean; routineId?: string; workstreamId?: string },
  ): Promise<BindingRecord | null>;
  retireBinding(id: string, expectedVersion: number): Promise<boolean>;
  /** Queued posts under the retired/replaced binding stop; sent history stays. */
  suppressPending(id: string): Promise<number>;
};

/** Admin + manage authority is enforced by the caller's existing policy code. */
export type AuthorizeBindingAction = (input: {
  actorUserId: string;
  organizationId: string;
  connectionId: string;
  routineId: string | null;
  action: 'create' | 'update' | 'rebind' | 'retire';
}) => Promise<boolean>;

const deny = (code: BindingErrorCode, message: string): BindingResult => ({
  ok: false,
  code,
  message,
});

function targetError(target: RoutineTarget | null): BindingResult | null {
  if (!target) return deny('NOT_FOUND', 'routine not found');
  if (!target.publishedVersionId) {
    return deny('ROUTINE_VERSION_REQUIRED', 'publish the routine before binding a channel');
  }
  if (!target.runWorkstreamId || target.workstreamArchived) {
    return deny(
      'ROUTINE_SHARED_WORKSTREAM_REQUIRED',
      'make this a Team routine (or add a run collaborator) before binding a channel',
    );
  }
  return null;
}

export function createBinding(
  store: BindingStore,
  authorize: AuthorizeBindingAction,
  input: {
    actorUserId: string;
    organizationId: string;
    connectionId: string;
    providerChannelKey: string;
    externalWorkspaceId: string;
    externalChannelId: string;
    channelName?: string | null;
    availability?: string;
    routineId: string;
    enabled?: boolean;
  },
): Promise<BindingResult> {
  return store.withTransaction(async (tx) => {
    if (
      !(await authorize({
        actorUserId: input.actorUserId,
        organizationId: input.organizationId,
        connectionId: input.connectionId,
        routineId: input.routineId,
        action: 'create',
      }))
    ) {
      return deny('FORBIDDEN', 'organization admin and routine management are required');
    }

    await tx.lockChannel(input.providerChannelKey);
    const connection = await tx.loadConnection(input.connectionId);
    if (!connection || connection.organizationId !== input.organizationId) {
      return deny('NOT_FOUND', 'connection not found');
    }
    if (connection.status !== 'active') {
      return deny('CONNECTION_NOT_READY', 'connection is not active');
    }
    if (!connection.consumers.includes('messaging')) {
      return deny(
        'MESSAGING_CONSUMER_REQUIRED',
        'messaging use is not allowed for this connection',
      );
    }

    if (await tx.findLiveByChannelKey(input.providerChannelKey)) {
      return deny('CONFLICT', 'this channel is already bound');
    }

    await tx.lockRoutineLifecycle?.(input.routineId);
    const target = await tx.loadRoutineTarget(input.routineId, input.organizationId);
    const targetProblem = targetError(target);
    if (targetProblem) return targetProblem;

    const availability = input.availability ?? 'available';
    const enabled = input.enabled ?? false;
    if (enabled && availability !== 'available') {
      return deny('CHANNEL_UNAVAILABLE', 'the channel is not available to the bot yet');
    }

    const binding = await tx.insertBinding({
      organizationId: input.organizationId,
      connectionId: input.connectionId,
      provider: connection.provider,
      providerChannelKey: input.providerChannelKey,
      externalWorkspaceId: input.externalWorkspaceId,
      externalChannelId: input.externalChannelId,
      channelName: input.channelName ?? null,
      availability,
      routineId: target!.routineId,
      workstreamId: target!.runWorkstreamId!,
      enabled,
    });
    return { ok: true, binding };
  });
}

export function setBindingEnabled(
  store: BindingStore,
  authorize: AuthorizeBindingAction,
  input: {
    actorUserId: string;
    organizationId: string;
    bindingId: string;
    expectedVersion: number;
    enabled: boolean;
  },
): Promise<BindingResult> {
  return store.withTransaction(async (tx) => {
    const current = await tx.loadBinding(input.bindingId, input.organizationId);
    if (!current) return deny('NOT_FOUND', 'binding not found');
    if (current.retiredAt) return deny('CONFLICT', 'binding is retired');
    if (
      !(await authorize({
        actorUserId: input.actorUserId,
        organizationId: input.organizationId,
        connectionId: current.connectionId,
        routineId: current.routineId,
        action: 'update',
      }))
    ) {
      return deny('FORBIDDEN', 'organization admin and routine management are required');
    }
    if (current.version !== input.expectedVersion) {
      return deny('CONFLICT', 'binding changed since you loaded it');
    }

    if (input.enabled) {
      if (!current.routineId || !current.workstreamId) {
        return deny('BINDING_TARGET_REQUIRED', 'select a routine target before enabling');
      }
      if (current.availability !== 'available') {
        return deny('CHANNEL_UNAVAILABLE', 'the channel is not available to the bot yet');
      }
      // Generation identity is fixed at bind time; a newer home must be reached
      // through a rebind, never by silently re-pointing this one.
      const target = await tx.loadRoutineTarget(current.routineId, input.organizationId);
      if (!target || target.workstreamArchived || target.runWorkstreamId !== current.workstreamId) {
        return deny(
          'CONFLICT',
          'this channel points at a workspace the routine no longer uses; rebind it first',
        );
      }
    }

    const updated = await tx.updateBinding(current.id, input.expectedVersion, {
      enabled: input.enabled,
    });
    if (!updated) return deny('CONFLICT', 'binding changed since you loaded it');
    if (!input.enabled) await tx.suppressPending(current.id);
    return { ok: true, binding: updated };
  });
}

/**
 * Retire the current generation and create a replacement pinned to a new
 * routine. Existing conversations keep the old binding and native root; they
 * are never moved to the replacement target.
 */
export function rebindChannel(
  store: BindingStore,
  authorize: AuthorizeBindingAction,
  input: {
    actorUserId: string;
    organizationId: string;
    bindingId: string;
    expectedVersion: number;
    routineId: string;
  },
): Promise<BindingResult> {
  return store.withTransaction(async (tx) => {
    const current = await tx.loadBinding(input.bindingId, input.organizationId);
    if (!current) return deny('NOT_FOUND', 'binding not found');
    if (current.retiredAt) return deny('CONFLICT', 'binding is retired');
    if (
      !(await authorize({
        actorUserId: input.actorUserId,
        organizationId: input.organizationId,
        connectionId: current.connectionId,
        routineId: input.routineId,
        action: 'rebind',
      }))
    ) {
      return deny('FORBIDDEN', 'organization admin and routine management are required');
    }
    if (current.version !== input.expectedVersion) {
      return deny('CONFLICT', 'binding changed since you loaded it');
    }

    await tx.lockRoutineLifecycle?.(input.routineId);
    const target = await tx.loadRoutineTarget(input.routineId, input.organizationId);
    const targetProblem = targetError(target);
    if (targetProblem) return targetProblem;

    const retired = await tx.retireBinding(current.id, input.expectedVersion);
    if (!retired) return deny('CONFLICT', 'binding changed since you loaded it');
    await tx.suppressPending(current.id);

    const replacement = await tx.insertBinding({
      organizationId: current.organizationId,
      connectionId: current.connectionId,
      provider: current.provider,
      providerChannelKey: current.providerChannelKey,
      externalWorkspaceId: current.externalWorkspaceId,
      externalChannelId: current.externalChannelId,
      channelName: current.channelName,
      availability: current.availability,
      routineId: target!.routineId,
      workstreamId: target!.runWorkstreamId!,
      // Rewiring the routine must not switch a channel on: only an explicit
      // enable (which consumes verification evidence) may do that.
      enabled: current.enabled,
    });
    return { ok: true, binding: replacement };
  });
}

/** Remove a binding by retiring it; conversation history stays readable. */
export function retireBinding(
  store: BindingStore,
  authorize: AuthorizeBindingAction,
  input: {
    actorUserId: string;
    organizationId: string;
    bindingId: string;
    expectedVersion: number;
  },
): Promise<{ ok: true } | { ok: false; code: BindingErrorCode; message: string }> {
  return store.withTransaction(async (tx) => {
    const current = await tx.loadBinding(input.bindingId, input.organizationId);
    if (!current) return deny('NOT_FOUND', 'binding not found');
    if (current.retiredAt) return { ok: true };
    if (
      !(await authorize({
        actorUserId: input.actorUserId,
        organizationId: input.organizationId,
        connectionId: current.connectionId,
        routineId: current.routineId,
        action: 'retire',
      }))
    ) {
      return deny('FORBIDDEN', 'organization admin and routine management are required');
    }
    if (current.version !== input.expectedVersion) {
      return deny('CONFLICT', 'binding changed since you loaded it');
    }
    const retired = await tx.retireBinding(current.id, input.expectedVersion);
    if (!retired) return deny('CONFLICT', 'binding changed since you loaded it');
    await tx.suppressPending(current.id);
    return { ok: true };
  });
}
