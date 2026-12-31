/**
 * Accepted-message orchestration shared by every provider and by web appends.
 *
 * The caller has already validated the provider signature/JWT, the every-turn
 * mention, the current channel binding and the source human. This module makes
 * the business commit indivisible: admission recheck, thread creation, pinned
 * routine version, canonical prompt, queued run and proof all land in one
 * transaction, and a replayed logical message returns the original IDs.
 *
 * Ports are injected so the same flow runs against Postgres in production and
 * against a test double without a second implementation.
 */

import type {
  AcceptanceResult,
  AcceptedMessageResult,
  ActorProof,
  AdmittedMessage,
} from './contracts.js';

/** Raised by the store when a logical-message unique key already committed. */
export class MessagingOperationConflict extends Error {
  constructor(readonly externalMessageKey: string) {
    super(`messaging operation already committed: ${externalMessageKey}`);
    this.name = 'MessagingOperationConflict';
  }
}

export type AcceptanceTarget =
  /**
   * A first contact in a bound channel. `conversationStart` is the caller's
   * verified classification: true only for a deliberate, positively identified
   * native root. An Organization binding starts a conversation only then; a
   * root the caller could not classify must not become one.
   */
  | { kind: 'root'; routineId: string; conversationStart?: boolean }
  /** A private conversation: no channel binding, an owner home instead. */
  | { kind: 'personal'; routineId: string; workstreamId: string }
  | { kind: 'follow_up'; threadId: string; personalWorkstreamId?: string }
  /**
   * A private provider conversation whose target (team route or personal
   * fallback) is re-derived from persisted configuration under the member's
   * lock. `expected` is what the caller resolved and authorized; a mismatch
   * means configuration moved and the caller must resolve and authorize again.
   */
  | { kind: 'dm'; expected: DmRouteExpectation };

export type RunDefaults = {
  /** Set when the bound routine is Organization-scoped: the run executes as the org's system identity on the org pool. */
  organization?: {
    systemActorUserId: string;
    starterUserId: string | null;
    startMethod: 'manual' | 'schedule' | 'share_link' | 'ad_hoc';
    selectedConnectionIds: readonly string[];
    fundingPool: string;
    admittedCeilingUsd: number | null;
  };
};
/**
 * The caller's billing seam result for this turn. Every turn has one: there is
 * no ungated outcome. A `denied` result is provisional — it must not pre-empt a
 * replay that committed while this attempt was waiting for locks.
 */
export type AdmissionEvidence =
  | { status: 'allowed'; source: 'included' | 'pool'; headroomUsd: number }
  | { status: 'denied'; reason: string };

export type AcceptanceInput = {
  message: AdmittedMessage;
  target: AcceptanceTarget;
  /** The caller's run settings the writer cannot derive: today, only an Organization stamp. */
  runDefaults?: RunDefaults;
  /** Billing decision for this turn. Required: no run starts without one. */
  admission: AdmissionEvidence;
};

export type DmRouteExpectation = {
  kind: 'team' | 'personal';
  /** Set for a team route: the membership that provides the route. */
  teamMemberId: string | null;
  /** Set for a team route: the configured routine. */
  routineId: string | null;
};

export type DmAdmission = {
  orgMemberId: string;
  conversationId: string;
  /** Existing thread for this route, or null when the next step creates one. */
  threadId: string | null;
  /** Home for a new thread (personal home or the routine's shared home). */
  workstreamId: string;
  routineId: string;
  versionId: string;
  teamRouted: boolean;
  continuedThread: boolean;
};

export type DmAdmissionResult = { ok: true; dm: DmAdmission } | { ok: false; reason: string };

export type AdmittedBinding = {
  bindingId: string;
  bindingVersion: number;
  workstreamId: string | null;
  routineId: string | null;
};

export type AdmissionOutcome =
  | { ok: true; binding: AdmittedBinding }
  | { ok: false; reason: string };

export type FollowUpThread = {
  threadId: string;
  bindingId: string | null;
  externalThreadId: string | null;
  workstreamId: string;
  originatingRoutineVersionId: string | null;
  /** Exact `{slug, version}` pins chosen when this conversation started, if recorded. */
  originatingSkillVersions: unknown;
  archived: boolean;
  /**
   * Whether this thread is an admitted Organization routine conversation.
   *
   * Absent/undefined keeps the legacy behavior for Personal threads. `false`
   * means the thread is Organization routine work that was never opted into a
   * conversation — a job result — so a reply must not continue it.
   */
  conversationOptIn?: boolean;
};

/**
 * Whether a channel sender now has workstream access.
 *
 * `revoked` is the only denial: it means an administrator removed this person
 * before, and an explicit removal outranks any later channel message.
 */
export type ChannelAccessOutcome =
  | { status: 'granted' }
  | { status: 'already_member' }
  | { status: 'revoked' };

export type PublishedVersion = {
  versionId: string;
  publishedAt: string;
  /** True when this routine belongs to the Organization workspace. */
  organizationScoped?: boolean;
};

export type AcceptanceTxPorts = {
  /** Short metadata locks + current binding/connection/proof recheck. */
  lockAndAdmit(message: AdmittedMessage): Promise<AdmissionOutcome>;
  /** Personal turns: proof + owner-home validity, with no channel binding. */
  lockAndAdmitPersonal?(
    message: AdmittedMessage,
    target: {
      workstreamId: string;
      /** The routine whose knowledge the run will mount; the home lock guards it. */
      routineId?: string;
    },
  ): Promise<AdmissionOutcome>;
  findCommitted(externalMessageKey: string): Promise<AcceptedMessageResult | null>;
  loadFollowUpThread(threadId: string): Promise<FollowUpThread | null>;
  loadPublishedVersion(routineId: string): Promise<PublishedVersion | null>;
  /**
   * A bound channel's senders are its workstream's collaborators: membership in
   * the channel is the access boundary. Runs before anything is written so a
   * refused sender leaves no prompt, thread or run behind.
   */
  grantChannelSenderAccess(input: {
    message: AdmittedMessage;
    workstreamId: string;
  }): Promise<ChannelAccessOutcome>;
  createRootThread(input: {
    message: AdmittedMessage;
    workstreamId: string;
    versionId: string;
    /** Personal threads store no external thread id (the link-pair check). */
    externalThreadId?: string | null;
  }): Promise<{ threadId: string }>;
  /**
   * A bound channel's run lands on the routine's home without any fire resolving
   * it, so the acceptance is what mirrors the routine's knowledge onto that home.
   */
  mountRoutineKnowledge(input: {
    message: AdmittedMessage;
    workstreamId: string;
    routineId: string;
  }): Promise<void>;
  appendPrompt(input: {
    message: AdmittedMessage;
    threadId: string;
    externalMessageKey: string;
    proof: ActorProof;
  }): Promise<{ messageId: string }>;
  createQueuedRun(input: {
    message: AdmittedMessage;
    threadId: string;
    workstreamId: string;
    promptMessageId: string;
    routineId: string | null;
    runDefaults: RunDefaults;
    externalMessageKey: string;
    /** Set only when this call created the thread: its published version. */
    rootVersionId: string | null;
    admission: AdmissionEvidence;
  }): Promise<{ runId: string }>;
  /** DM only: lock the member and conversation, then re-derive and admit. */
  lockAndAdmitDm?(
    message: AdmittedMessage,
    expected: DmRouteExpectation,
  ): Promise<DmAdmissionResult>;
  /** DM only: point the conversation at the thread it just created. */
  recordDmThread?(input: {
    conversationId: string;
    kind: 'team' | 'personal';
    threadId: string;
  }): Promise<void>;
  /** DM only: a replayed operation must belong to this exact installation/conversation. */
  dmReplayMatches?(message: AdmittedMessage, threadId: string): Promise<boolean>;
};

export type AcceptanceStore = {
  withTransaction<T>(fn: (tx: AcceptanceTxPorts) => Promise<T>): Promise<T>;
};

/** Canonical logical-message identity; the same message can never commit twice. */
export function externalMessageKey(message: AdmittedMessage): string {
  return [
    message.provider,
    message.route.workspaceId,
    message.route.channelId,
    message.externalMessageId,
  ].join(':');
}

/**
 * Run the accepted-message transaction. Order matters:
 * 1. replay read (cheap, outside the admission locks),
 * 2. lock + admit (the content-admission linearization point),
 * 3. replay read again (a concurrent call may have committed while we waited),
 * 4. thread/version/prompt/run inside the same transaction.
 */
export async function acceptVerifiedMessage(
  store: AcceptanceStore,
  input: AcceptanceInput,
): Promise<AcceptanceResult> {
  const key = externalMessageKey(input.message);
  const target = input.target;
  if (target.kind === 'dm') {
    throw new Error('acceptVerifiedMessage does not accept DM targets');
  }
  const committed = await store.withTransaction((tx) => tx.findCommitted(key));
  if (committed) return committed;

  try {
    return await store.withTransaction(async (tx) => {
      const personalWorkstreamId =
        target.kind === 'personal'
          ? target.workstreamId
          : target.kind === 'follow_up'
            ? target.personalWorkstreamId
            : undefined;
      const admission = personalWorkstreamId
        ? ((await tx.lockAndAdmitPersonal?.(input.message, {
            workstreamId: personalWorkstreamId,
            ...(target.kind === 'personal' ? { routineId: target.routineId } : {}),
          })) ?? { ok: false as const, reason: 'personal_path_unavailable' })
        : await tx.lockAndAdmit(input.message);
      if (!admission.ok) return { status: 'rejected', reason: admission.reason };

      // A turn that committed while this attempt waited for the locks is the
      // answer, even when this attempt's own preflight was denied.
      const raced = await tx.findCommitted(key);
      if (raced) return raced;
      if (input.admission.status === 'denied') {
        return { status: 'rejected', reason: input.admission.reason };
      }

      let threadId: string;
      let workstreamId: string;
      let continuedThread = false;
      let routineId: string | null = null;
      let rootVersionId: string | null = null;
      let grantedWorkstreamId: string | undefined;

      // A private conversation inherits no channel membership, so only a bound
      // channel's senders join the workstream.
      const grantsChannelAccess = personalWorkstreamId === undefined;
      const grantChannelAccess = async (
        targetWorkstreamId: string,
      ): Promise<{ status: 'ok' } | { status: 'revoked' }> => {
        if (!grantsChannelAccess) return { status: 'ok' };
        const access = await tx.grantChannelSenderAccess({
          message: input.message,
          workstreamId: targetWorkstreamId,
        });
        if (access.status === 'revoked') return { status: 'revoked' };
        if (access.status === 'granted') grantedWorkstreamId = targetWorkstreamId;
        return { status: 'ok' };
      };

      if (target.kind === 'follow_up') {
        const thread = await tx.loadFollowUpThread(target.threadId);
        if (!thread) return { status: 'ignored', reason: 'thread_not_found' };
        // A follow-up may only continue the thread created for this exact
        // binding generation and native root; a rebind must not adopt it.
        // A personal thread stores `null` for both the binding and the external
        // thread id; the admitted message carries `''` and its conversation id.
        if ((thread.bindingId ?? '') !== input.message.bindingId) {
          return { status: 'ignored', reason: 'thread_route_mismatch' };
        }
        if (
          thread.externalThreadId !== null &&
          thread.externalThreadId !== input.message.route.externalThreadId
        ) {
          return { status: 'ignored', reason: 'thread_route_mismatch' };
        }
        if (thread.archived) return { status: 'rejected', reason: 'workstream_archived' };
        // A reply continues only an admitted conversation. A job result thread,
        // a legacy Organization thread and an unclassified root are terminal
        // no-ops: no turn, no card answer, no wake, mention or not.
        if (thread.conversationOptIn === false) {
          return { status: 'ignored', reason: 'not_a_conversation' };
        }
        if ((await grantChannelAccess(thread.workstreamId)).status === 'revoked') {
          return { status: 'rejected', reason: 'sender_access_revoked' };
        }
        threadId = thread.threadId;
        workstreamId = thread.workstreamId;
        continuedThread = true;
      } else {
        if (!admission.binding.workstreamId) {
          return { status: 'rejected', reason: 'binding_target_missing' };
        }
        const version = await tx.loadPublishedVersion(target.routineId);
        if (!version) return { status: 'rejected', reason: 'routine_version_unavailable' };
        // An Organization binding starts a conversation only from a positively
        // classified deliberate root. Anything else is a terminal no-op: an
        // unclassified root must not open a conversation.
        const conversationStart =
          target.kind === 'root' ? (target.conversationStart ?? false) : false;
        if (version.organizationScoped === true && !conversationStart) {
          return { status: 'ignored', reason: 'root_not_a_conversation_start' };
        }
        // Stays after every read-only rejection: a returned rejection commits the grant too.
        if ((await grantChannelAccess(admission.binding.workstreamId)).status === 'revoked') {
          return { status: 'rejected', reason: 'sender_access_revoked' };
        }
        const created = await tx.createRootThread({
          message: input.message,
          workstreamId: admission.binding.workstreamId,
          versionId: version.versionId,
          ...(target.kind === 'personal' ? { externalThreadId: null } : {}),
        });
        threadId = created.threadId;
        workstreamId = admission.binding.workstreamId;
        routineId = target.routineId;
        rootVersionId = version.versionId;
      }

      const runRoutineId =
        target.kind === 'follow_up' ? admission.binding.routineId : target.routineId;
      if (runRoutineId) {
        await tx.mountRoutineKnowledge({
          message: input.message,
          workstreamId,
          routineId: runRoutineId,
        });
      }

      const prompt = await tx.appendPrompt({
        message: input.message,
        threadId,
        externalMessageKey: key,
        proof: input.message.actor.proof,
      });

      const run = await tx.createQueuedRun({
        message: input.message,
        threadId,
        workstreamId,
        promptMessageId: prompt.messageId,
        routineId,
        runDefaults: input.runDefaults ?? {},
        externalMessageKey: key,
        rootVersionId,
        admission: input.admission,
      });

      return {
        status: 'accepted',
        threadId,
        messageId: prompt.messageId,
        runId: run.runId,
        continuedThread,
        replayed: false,
        ...(grantedWorkstreamId ? { grantedAccess: { workstreamId: grantedWorkstreamId } } : {}),
      };
    });
  } catch (error) {
    if (error instanceof MessagingOperationConflict) {
      const winner = await store.withTransaction((tx) => tx.findCommitted(key));
      if (winner) return winner;
    }
    throw error;
  }
}

/**
 * Accept one verified private-conversation message.
 *
 * The route is resolved under the member's lock against persisted configuration,
 * so the worker cannot propose a team, home or recipient. The caller resolves and
 * authorizes the same route first and passes it as `expected`; a configuration
 * change that commits in between makes admission fail with `route_changed_retry`,
 * and the caller resolves/authorizes again rather than committing a stale target.
 */
export async function acceptVerifiedDmMessage(
  store: AcceptanceStore,
  input: {
    message: AdmittedMessage;
    expected: DmRouteExpectation;
    admission: AdmissionEvidence;
  },
): Promise<AcceptanceResult> {
  const key = externalMessageKey(input.message);

  const committed = await store.withTransaction(async (tx) => {
    const row = await tx.findCommitted(key);
    if (!row) return null;
    // The canonical key omits the installation for replay compatibility, so a
    // hit is only this conversation's replay when the installation and native
    // conversation also match.
    if (tx.dmReplayMatches && !(await tx.dmReplayMatches(input.message, row.threadId))) {
      return 'conflict' as const;
    }
    return row;
  });
  if (committed === 'conflict') {
    return { status: 'rejected', reason: 'provider_message_key_conflict' };
  }
  if (committed) return committed;

  try {
    return await store.withTransaction(async (tx) => {
      if (!tx.lockAndAdmitDm || !tx.recordDmThread) {
        return { status: 'ignored', reason: 'dm_acceptance_unsupported' };
      }
      const admitted = await tx.lockAndAdmitDm(input.message, input.expected);
      if (!admitted.ok) return { status: 'rejected', reason: admitted.reason };
      const dm = admitted.dm;

      const raced = await tx.findCommitted(key);
      if (raced) return raced;
      if (input.admission.status === 'denied') {
        return { status: 'rejected', reason: input.admission.reason };
      }

      let threadId = dm.threadId;
      const rootVersionId: string | null = threadId ? null : dm.versionId;
      if (!threadId) {
        const created = await tx.createRootThread({
          message: input.message,
          workstreamId: dm.workstreamId,
          versionId: dm.versionId,
          externalThreadId: null,
        });
        threadId = created.threadId;
        await tx.recordDmThread({
          conversationId: dm.conversationId,
          kind: dm.teamRouted ? 'team' : 'personal',
          threadId,
        });
      }

      const prompt = await tx.appendPrompt({
        message: input.message,
        threadId,
        externalMessageKey: key,
        proof: input.message.actor.proof,
      });

      const run = await tx.createQueuedRun({
        message: input.message,
        threadId,
        workstreamId: dm.workstreamId,
        promptMessageId: prompt.messageId,
        routineId: dm.routineId,
        // A DM carries no Organization stamp; the writer derives the rest.
        runDefaults: {},
        externalMessageKey: key,
        rootVersionId,
        admission: input.admission,
      });

      return {
        status: 'accepted',
        threadId,
        messageId: prompt.messageId,
        runId: run.runId,
        continuedThread: dm.continuedThread,
        replayed: false,
      };
    });
  } catch (error) {
    if (error instanceof MessagingOperationConflict) {
      const winner = await store.withTransaction((tx) => tx.findCommitted(key));
      if (winner) return winner;
    }
    throw error;
  }
}
