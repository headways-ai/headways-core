import { randomUUID } from 'node:crypto';

export type ExecutionState = 'approved' | 'suspended';

export type StopConfirmationState = 'pending' | 'unconfirmed' | 'confirmed';

export type AssignmentState = 'active' | 'revoked';

export type ExecutionRunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_input'
  | 'completed'
  | 'cancelled';

export type ExecutionActorScope = 'managed_operator' | 'installation_operator';

export type ExecutionApprovalErrorCode =
  | 'INVALID_INPUT'
  | 'REQUEST_KEY_CONFLICT'
  | 'ALREADY_SUSPENDED'
  | 'STOP_NOT_FOUND'
  | 'STOP_UNCONFIRMED'
  | 'EXECUTION_SUSPENDED'
  | 'STALE_GENERATION'
  | 'ASSIGNMENT_REVOKED';

export class ExecutionApprovalError extends Error {
  readonly code: ExecutionApprovalErrorCode;
  readonly status: 400 | 403 | 404 | 409;

  constructor(code: ExecutionApprovalErrorCode, status: 400 | 403 | 404 | 409, message: string) {
    super(message);
    this.name = 'ExecutionApprovalError';
    this.code = code;
    this.status = status;
  }
}

export interface ExecutionRunRecord {
  id: string;
  organizationId: string;
  status: ExecutionRunStatus;
  generation: number;
  assignmentState: AssignmentState;
  openInputRequestIds: string[];
  supersededInputRequestIds: string[];
  podName?: string;
  podUid?: string;
  podDraining?: boolean;
}

export interface CapturedPodRecord {
  podName: string;
  capturedPodUid: string;
  draining: boolean;
}

export interface ExecutionStopRecord {
  stopId: string;
  organizationId: string;
  requestKey: string;
  reason: string;
  operatorIdentity: string;
  actorScope: ExecutionActorScope;
  generation: number;
  confirmationState: StopConfirmationState;
  cancelledRunCount: number;
  capturedPods: CapturedPodRecord[];
  createdAt: string;
  deadlineAt: string;
  confirmedAt: string | null;
}

export interface OrganizationExecutionState {
  organizationId: string;
  state: ExecutionState;
  generation: number;
  latestStopId: string | null;
}

export interface ExecutionAuditEvent {
  id: string;
  action: 'suspend' | 'reconcile' | 're-enable';
  actorId: string;
  actorScope: ExecutionActorScope;
  organizationId: string;
  reason: string;
  generation: number;
  stopId: string;
  requestKey: string;
  cancelledRunCount: number;
  confirmationState: StopConfirmationState;
  timestamp: string;
}

export interface PodRetirementObservation {
  podName: string;
  capturedPodUid: string;
  observedPodUid?: string | null;
  containerTerminatedByKubelet?: boolean;
  podDefinitivelyGone?: boolean;
  observationFailed?: boolean;
}

export interface SuspendExecutionInput {
  organizationId: string;
  reason: string;
  requestKey: string;
  operatorIdentity: string;
  actorScope: ExecutionActorScope;
  deadlineMs?: number;
}

export interface SuspendExecutionResult {
  organizationId: string;
  state: 'suspended';
  generation: number;
  stopId: string;
  confirmationState: StopConfirmationState;
  cancelledRunCount: number;
  idempotent: boolean;
}

export interface ExecutionStatusResult {
  organizationId: string;
  state: ExecutionState;
  generation: number;
  stopId: string | null;
  confirmationState: StopConfirmationState | null;
}

export interface ReconcileExecutionStopInput {
  organizationId: string;
  stopId: string;
  observations: readonly PodRetirementObservation[];
  operatorIdentity: string;
  actorScope: ExecutionActorScope;
  now?: Date;
}

export interface ReconcileExecutionStopResult {
  organizationId: string;
  stopId: string;
  state: ExecutionState;
  generation: number;
  confirmationState: StopConfirmationState;
}

export interface ReEnableExecutionInput {
  organizationId: string;
  reason: string;
  operatorIdentity: string;
  actorScope: ExecutionActorScope;
  requestKey?: string;
}

export interface ReEnableExecutionResult {
  organizationId: string;
  state: 'approved';
  generation: number;
  previousStopId: string | null;
}

export interface ExecutionApprovalStore {
  withLock<T>(fn: () => Promise<T> | T): Promise<T>;
  getOrganizationState(organizationId: string): OrganizationExecutionState;
  setOrganizationState(state: OrganizationExecutionState): void;
  getRuns(organizationId: string): ExecutionRunRecord[];
  releasePodSlots(organizationId: string): void;
  getReleasedPodSlots(organizationId: string): number;
  getStopByRequestKey(requestKey: string): ExecutionStopRecord | null;
  getStopById(stopId: string): ExecutionStopRecord | null;
  saveStop(stop: ExecutionStopRecord): void;
  appendAuditEvent(event: ExecutionAuditEvent): void;
  listAuditEvents(organizationId?: string): ExecutionAuditEvent[];
}

export interface SeedRunInput {
  id: string;
  organizationId: string;
  status: ExecutionRunStatus;
  generation?: number;
  assignmentState?: AssignmentState;
  openInputRequestIds?: string[];
  podName?: string;
  podUid?: string;
}

export interface InMemoryExecutionApprovalStore extends ExecutionApprovalStore {
  seedRun(run: SeedRunInput): void;
  getRunById(runId: string): ExecutionRunRecord | null;
}

const DEFAULT_STOP_DEADLINE_MS = 60_000;
const CANCELLABLE_STATUSES = new Set<ExecutionRunStatus>(['queued', 'running', 'awaiting_input']);

function requireNonEmpty(value: string, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ExecutionApprovalError('INVALID_INPUT', 400, `${field} must be a non-empty string`);
  }
  return value.trim();
}

export function createInMemoryExecutionApprovalStore(): InMemoryExecutionApprovalStore {
  const orgStates = new Map<string, OrganizationExecutionState>();
  const runs = new Map<string, ExecutionRunRecord>();
  const stopsById = new Map<string, ExecutionStopRecord>();
  const stopsByRequestKey = new Map<string, ExecutionStopRecord>();
  const releasedSlots = new Map<string, number>();
  const auditEvents: ExecutionAuditEvent[] = [];
  let lockChain: Promise<void> = Promise.resolve();

  function getOrCreateOrgState(organizationId: string): OrganizationExecutionState {
    const existing = orgStates.get(organizationId);
    if (existing) return existing;
    const initial: OrganizationExecutionState = {
      organizationId,
      state: 'approved',
      generation: 1,
      latestStopId: null,
    };
    orgStates.set(organizationId, initial);
    return initial;
  }

  return {
    async withLock<T>(fn: () => Promise<T> | T): Promise<T> {
      let release!: () => void;
      const next = new Promise<void>((resolve) => {
        release = resolve;
      });
      const prev = lockChain;
      lockChain = prev.then(() => next);
      await prev;
      try {
        return await fn();
      } finally {
        release();
      }
    },

    getOrganizationState(organizationId) {
      return { ...getOrCreateOrgState(organizationId) };
    },

    setOrganizationState(state) {
      orgStates.set(state.organizationId, { ...state });
    },

    getRuns(organizationId) {
      return [...runs.values()].filter((run) => run.organizationId === organizationId);
    },

    releasePodSlots(organizationId) {
      releasedSlots.set(organizationId, (releasedSlots.get(organizationId) ?? 0) + 1);
    },

    getReleasedPodSlots(organizationId) {
      return releasedSlots.get(organizationId) ?? 0;
    },

    getStopByRequestKey(requestKey) {
      return stopsByRequestKey.get(requestKey) ?? null;
    },

    getStopById(stopId) {
      return stopsById.get(stopId) ?? null;
    },

    saveStop(stop) {
      stopsById.set(stop.stopId, stop);
      stopsByRequestKey.set(stop.requestKey, stop);
    },

    appendAuditEvent(event) {
      auditEvents.push({ ...event });
    },

    listAuditEvents(organizationId) {
      const filtered = organizationId
        ? auditEvents.filter((event) => event.organizationId === organizationId)
        : auditEvents;
      return filtered.map((event) => ({ ...event }));
    },

    seedRun(input) {
      const state = getOrCreateOrgState(input.organizationId);
      runs.set(input.id, {
        id: input.id,
        organizationId: input.organizationId,
        status: input.status,
        generation: input.generation ?? state.generation,
        assignmentState: input.assignmentState ?? 'active',
        openInputRequestIds: [...(input.openInputRequestIds ?? [])],
        supersededInputRequestIds: [],
        podName: input.podName,
        podUid: input.podUid,
        podDraining: false,
      });
    },

    getRunById(runId) {
      const run = runs.get(runId);
      if (!run) return null;
      return {
        ...run,
        openInputRequestIds: [...run.openInputRequestIds],
        supersededInputRequestIds: [...run.supersededInputRequestIds],
      };
    },
  };
}

export async function suspendExecution(
  store: ExecutionApprovalStore,
  input: SuspendExecutionInput,
): Promise<SuspendExecutionResult> {
  const organizationId = requireNonEmpty(input.organizationId, 'organizationId');
  const reason = requireNonEmpty(input.reason, 'reason');
  const requestKey = requireNonEmpty(input.requestKey, 'requestKey');
  const operatorIdentity = requireNonEmpty(input.operatorIdentity, 'operatorIdentity');
  const deadlineMs = input.deadlineMs ?? DEFAULT_STOP_DEADLINE_MS;

  return store.withLock(() => {
    const existingStop = store.getStopByRequestKey(requestKey);
    if (existingStop) {
      if (existingStop.organizationId !== organizationId) {
        throw new ExecutionApprovalError(
          'REQUEST_KEY_CONFLICT',
          409,
          'requestKey is already bound to a different organization',
        );
      }
      return {
        organizationId: existingStop.organizationId,
        state: 'suspended',
        generation: existingStop.generation,
        stopId: existingStop.stopId,
        confirmationState: existingStop.confirmationState,
        cancelledRunCount: existingStop.cancelledRunCount,
        idempotent: true,
      };
    }

    const current = store.getOrganizationState(organizationId);
    if (current.state === 'suspended') {
      throw new ExecutionApprovalError(
        'ALREADY_SUSPENDED',
        409,
        `organization ${organizationId} execution is already suspended`,
      );
    }

    const nextGeneration = current.generation + 1;
    const stopId = `stop_${randomUUID()}`;
    const capturedPods: CapturedPodRecord[] = [];
    let cancelledRunCount = 0;

    for (const run of store.getRuns(organizationId)) {
      if (!CANCELLABLE_STATUSES.has(run.status)) continue;
      run.status = 'cancelled';
      run.assignmentState = 'revoked';
      if (run.openInputRequestIds.length > 0) {
        run.supersededInputRequestIds.push(...run.openInputRequestIds);
        run.openInputRequestIds = [];
      }
      if (run.podName && run.podUid) {
        run.podDraining = true;
        capturedPods.push({
          podName: run.podName,
          capturedPodUid: run.podUid,
          draining: true,
        });
      }
      cancelledRunCount += 1;
    }

    store.releasePodSlots(organizationId);

    const now = new Date();
    const stop: ExecutionStopRecord = {
      stopId,
      organizationId,
      requestKey,
      reason,
      operatorIdentity,
      actorScope: input.actorScope,
      generation: nextGeneration,
      confirmationState: 'pending',
      cancelledRunCount,
      capturedPods,
      createdAt: now.toISOString(),
      deadlineAt: new Date(now.getTime() + deadlineMs).toISOString(),
      confirmedAt: null,
    };

    store.saveStop(stop);
    store.setOrganizationState({
      organizationId,
      state: 'suspended',
      generation: nextGeneration,
      latestStopId: stopId,
    });

    store.appendAuditEvent({
      id: `audit_${randomUUID()}`,
      action: 'suspend',
      actorId: operatorIdentity,
      actorScope: input.actorScope,
      organizationId,
      reason,
      generation: nextGeneration,
      stopId,
      requestKey,
      cancelledRunCount,
      confirmationState: 'pending',
      timestamp: now.toISOString(),
    });

    return {
      organizationId,
      state: 'suspended',
      generation: nextGeneration,
      stopId,
      confirmationState: 'pending',
      cancelledRunCount,
      idempotent: false,
    };
  });
}

export function getExecutionStatus(
  store: ExecutionApprovalStore,
  organizationId: string,
): ExecutionStatusResult {
  const orgId = requireNonEmpty(organizationId, 'organizationId');
  const current = store.getOrganizationState(orgId);
  const stop = current.latestStopId ? store.getStopById(current.latestStopId) : null;
  return {
    organizationId: current.organizationId,
    state: current.state,
    generation: current.generation,
    stopId: current.latestStopId,
    confirmationState: stop?.confirmationState ?? null,
  };
}

function isPodConfirmedRetired(
  pod: CapturedPodRecord,
  observations: readonly PodRetirementObservation[],
): boolean {
  const match = observations.find(
    (obs) => obs.podName === pod.podName && obs.capturedPodUid === pod.capturedPodUid,
  );
  if (!match || match.observationFailed) return false;
  if (match.podDefinitivelyGone === true) return true;
  return (
    typeof match.observedPodUid === 'string' &&
    match.observedPodUid === pod.capturedPodUid &&
    match.containerTerminatedByKubelet === true
  );
}

export async function reconcileExecutionStop(
  store: ExecutionApprovalStore,
  input: ReconcileExecutionStopInput,
): Promise<ReconcileExecutionStopResult> {
  const organizationId = requireNonEmpty(input.organizationId, 'organizationId');
  const stopId = requireNonEmpty(input.stopId, 'stopId');
  const operatorIdentity = requireNonEmpty(input.operatorIdentity, 'operatorIdentity');
  const now = input.now ?? new Date();

  return store.withLock(() => {
    const stop = store.getStopById(stopId);
    if (!stop || stop.organizationId !== organizationId) {
      throw new ExecutionApprovalError(
        'STOP_NOT_FOUND',
        404,
        `execution stop ${stopId} was not found for organization ${organizationId}`,
      );
    }

    const allConfirmed =
      stop.capturedPods.length === 0 ||
      stop.capturedPods.every((pod) => isPodConfirmedRetired(pod, input.observations));

    if (allConfirmed) {
      stop.confirmationState = 'confirmed';
      stop.confirmedAt = now.toISOString();
    } else if (now.getTime() >= Date.parse(stop.deadlineAt)) {
      stop.confirmationState = 'unconfirmed';
    } else {
      stop.confirmationState = 'pending';
    }

    store.saveStop(stop);
    const current = store.getOrganizationState(organizationId);

    store.appendAuditEvent({
      id: `audit_${randomUUID()}`,
      action: 'reconcile',
      actorId: operatorIdentity,
      actorScope: input.actorScope,
      organizationId,
      reason: `reconciled stop retirement evidence: ${stop.confirmationState}`,
      generation: stop.generation,
      stopId: stop.stopId,
      requestKey: stop.requestKey,
      cancelledRunCount: stop.cancelledRunCount,
      confirmationState: stop.confirmationState,
      timestamp: now.toISOString(),
    });

    return {
      organizationId,
      stopId: stop.stopId,
      state: current.state,
      generation: current.generation,
      confirmationState: stop.confirmationState,
    };
  });
}

export async function reEnableExecution(
  store: ExecutionApprovalStore,
  input: ReEnableExecutionInput,
): Promise<ReEnableExecutionResult> {
  const organizationId = requireNonEmpty(input.organizationId, 'organizationId');
  const reason = requireNonEmpty(input.reason, 'reason');
  const operatorIdentity = requireNonEmpty(input.operatorIdentity, 'operatorIdentity');

  return store.withLock(() => {
    const current = store.getOrganizationState(organizationId);
    const latestStop = current.latestStopId ? store.getStopById(current.latestStopId) : null;

    if (latestStop && latestStop.confirmationState !== 'confirmed') {
      throw new ExecutionApprovalError(
        'STOP_UNCONFIRMED',
        409,
        `cannot re-enable execution until stop ${latestStop.stopId} is confirmed`,
      );
    }

    const nextGeneration = current.generation + 1;
    store.setOrganizationState({
      organizationId,
      state: 'approved',
      generation: nextGeneration,
      latestStopId: current.latestStopId,
    });

    store.appendAuditEvent({
      id: `audit_${randomUUID()}`,
      action: 're-enable',
      actorId: operatorIdentity,
      actorScope: input.actorScope,
      organizationId,
      reason,
      generation: nextGeneration,
      stopId: latestStop?.stopId ?? 'none',
      requestKey: input.requestKey ?? `reenable_${randomUUID()}`,
      cancelledRunCount: 0,
      confirmationState: latestStop?.confirmationState ?? 'confirmed',
      timestamp: new Date().toISOString(),
    });

    return {
      organizationId,
      state: 'approved',
      generation: nextGeneration,
      previousStopId: current.latestStopId,
    };
  });
}

export function assertExecutionAdmitted(
  store: ExecutionApprovalStore,
  input: {
    organizationId: string;
    generation: number;
    assignmentState?: AssignmentState;
  },
): void {
  const current = store.getOrganizationState(input.organizationId);
  if (current.state !== 'approved') {
    throw new ExecutionApprovalError(
      'EXECUTION_SUSPENDED',
      409,
      `execution is suspended for organization ${input.organizationId}`,
    );
  }
  if (input.assignmentState === 'revoked') {
    throw new ExecutionApprovalError(
      'ASSIGNMENT_REVOKED',
      409,
      `assignment has been revoked for organization ${input.organizationId}`,
    );
  }
  if (input.generation !== current.generation) {
    throw new ExecutionApprovalError(
      'STALE_GENERATION',
      409,
      `stale execution generation ${input.generation}; current is ${current.generation}`,
    );
  }
}

export function listExecutionAuditEvents(
  store: ExecutionApprovalStore,
  organizationId?: string,
): ExecutionAuditEvent[] {
  return store.listAuditEvents(organizationId);
}
