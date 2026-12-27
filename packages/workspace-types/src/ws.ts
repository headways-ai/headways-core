/**
 * WebSocket frame union — the wire protocol served by apps/api
 * `workspaceWsEvents()`. Mirrors `apps/web/app/lib/workspace-types.ts` (the live
 * web consumer) so the shared package no longer omits it. Domain events are
 * flat envelopes `{ type, payload, cursor, ts }`; the client flattens each to
 * `{ type, ...payload }` (the shape `WsEvent` describes).
 */
import type { AgentRunStatus } from './run.js';
import type { OutboundActionStatus } from './outbound.js';

export type WsControlFrame =
  | { type: 'authed'; userId: string; orgId: string; snapshotCursor: number }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  | { type: 'error'; error: { code: string; message: string } };

export type WsEvent =
  | {
      type: 'file.changed';
      fileId: string;
      version: number;
      blobSha256: string;
      byteSize: number;
      authorUserId: string;
      mimeType: string;
      reason: string;
    }
  | { type: 'file.deleted'; fileId: string }
  | {
      type: 'workstream.updated';
      workstreamId: string;
      changed: string[];
      archivedAt?: string | null;
    }
  | {
      type: 'workstream.collaborator_added';
      workstreamId: string;
      userId: string;
      role: string;
      addedByUserId: string;
      reason: string;
    }
  | {
      type: 'workstream.collaborator_removed';
      workstreamId: string;
      userId: string;
      removedByUserId: string;
    }
  | {
      type: 'thread.created';
      threadId: string;
      workstreamId: string;
      threadType: 'personal' | 'group';
      ownerUserId: string;
      participantUserIds: string[];
    }
  | {
      type: 'thread.updated';
      threadId: string;
      workstreamId: string;
      title: string;
    }
  | {
      type: 'thread.message_appended';
      messageId: string;
      threadId: string;
      workstreamId: string;
      authorUserId?: string;
      authorKind: 'user' | 'agent';
      mentionsAgent: boolean;
      parentMessageId?: string;
      actionCardKind?: string;
      /** Set on agent messages so the client can drop stale replays from a previous run. */
      agentRunId?: string;
    }
  | {
      type: 'thread.message_updated';
      messageId: string;
      threadId: string;
      workstreamId: string;
      authorKind: 'user' | 'agent';
      agentRunId?: string;
    }
  | {
      /**
       * Authorized hint that a mirrored external post changed state. Reads stay
       * authoritative; the client refreshes while pending/error so a missed hint
       * cannot leave a stale badge.
       */
      type: 'messaging.delivery_updated';
      threadId: string;
      messageId: string;
      deliveryId: string;
      status: 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'suppressed';
      sentParts: number;
      totalParts: number;
      reason?: string | null;
      updatedAt: string;
    }
  | {
      type: 'run.updated';
      runId: string;
      threadId: string;
      status: AgentRunStatus;
      costUsd?: number;
      cancellationReason?: string;
      failureReason?: string;
      /** Set on the enqueue-time `queued` frame; ties a queued run to the message it replies to. */
      triggeringMessageId?: string | null;
    }
  | {
      type: 'run.awaiting_input';
      runId: string;
      threadId: string;
      messageId: string;
      actionCardKind:
        | 'clarification'
        | 'plan_review'
        | 'tool_approval'
        | 'routine_replay_confirmation';
    }
  | { type: 'run.narration'; runId: string; threadId: string; seq?: number | null; text: string }
  | {
      type: 'run.tool_call';
      runId: string;
      threadId: string;
      seq?: number | null;
      name: string;
      target?: string;
      status: 'ok' | 'denied';
    }
  | {
      type: 'run.tool_settled';
      runId: string;
      threadId: string;
      seq?: number | null;
      status: 'ok' | 'denied' | 'error' | 'memory';
      detail?: string;
      input?: string;
      output?: string;
    }
  | {
      type: 'run.sandbox_provisioned';
      runId: string;
      threadId: string;
      sandboxPodName: string;
      sandboxStartedAt: string;
    }
  | {
      type: 'run.sandbox_terminated';
      runId: string;
      threadId: string;
      sandboxPodName: string;
      sandboxEndedAt: string;
      finalStatus: string;
    }
  | {
      type: 'outbound_action.created';
      outboundActionId: string;
      workstreamId: string;
      threadId: string;
      agentRunId: string;
      connectorKey: string;
      kind: string;
    }
  | {
      type: 'outbound_action.state_changed';
      outboundActionId: string;
      workstreamId: string;
      threadId: string;
      status: OutboundActionStatus;
      externalId?: string;
      error?: string;
    }
  | {
      type: 'inbox.new';
      inboxItemId: string;
      kind: string;
      title: string;
      sourceRef: Record<string, unknown>;
    }
  | {
      type: 'budget.warning';
      scope: string;
      consumedUsd: number;
      capUsd: number;
      percentConsumed: number;
    };

export type WsEventEnvelope = {
  type: WsEvent['type'];
  payload: Record<string, unknown>;
  cursor: number;
  ts: number;
};

export type WsFrame = WsControlFrame | WsEventEnvelope;
