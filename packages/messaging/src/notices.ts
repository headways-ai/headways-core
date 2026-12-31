/**
 * Fixed control notices.
 *
 * A rejected or unbindable mention may receive one short, pre-approved reply so
 * the sender is not left guessing. The notice is not a conversation: the row
 * persisted here carries route/dedupe facts only, never the inbound text, the
 * author, the raw provider envelope or any conversation/run reference. The copy
 * is generated at send time from the notice kind.
 */

import type { ChannelRoute, FixedNoticeKind, MessagingProvider } from './contracts.js';
import { noticeText } from './projection.js';

/** The persisted shape (matches `EnqueueDeliveryInput` in @headways/db). */
export type NoticeDeliveryInput = {
  organizationId: string;
  connectionId: string | null;
  bindingId: string | null;
  threadId: null;
  messageId: null;
  sourceWorkflowId: string;
  noticeKind: FixedNoticeKind;
  provider: MessagingProvider;
  route: Record<string, unknown>;
  partIndex: 0;
  partCount: 1;
};

export type NoticeRequest = {
  kind: FixedNoticeKind;
  organizationId: string;
  connectionId: string | null;
  bindingId: string | null;
  /** Inbound workflow ID; the unique (workflow, kind) key makes replay a no-op. */
  sourceWorkflowId: string;
  provider: MessagingProvider;
  route: ChannelRoute;
};

/**
 * Route facts only — no text, author, profile, mention list or inbound body.
 * The route is reduced to the exact addressing fields a reply needs.
 */
export function buildNoticeDeliveryInput(request: NoticeRequest): NoticeDeliveryInput {
  return {
    organizationId: request.organizationId,
    connectionId: request.connectionId,
    bindingId: request.bindingId,
    threadId: null,
    messageId: null,
    sourceWorkflowId: request.sourceWorkflowId,
    noticeKind: request.kind,
    provider: request.provider,
    route: {
      provider: request.route.provider,
      workspaceId: request.route.workspaceId,
      channelId: request.route.channelId,
      externalThreadId: request.route.externalThreadId,
      ...(request.route.botAppId ? { botAppId: request.route.botAppId } : {}),
      ...(request.route.appId ? { appId: request.route.appId } : {}),
      ...(request.route.connectionId ? { connectionId: request.route.connectionId } : {}),
      ...(request.route.admissionGeneration
        ? { admissionGeneration: request.route.admissionGeneration }
        : {}),
      ...(request.route.serviceUrl ? { serviceUrl: request.route.serviceUrl } : {}),
      ...(request.route.personal ? { personal: true } : {}),
      ...(request.route.deliverTo ? { deliverTo: request.route.deliverTo } : {}),
      ...(request.route.dmTenantId ? { dmTenantId: request.route.dmTenantId } : {}),
      ...(request.route.dmMemberObjectId
        ? { dmMemberObjectId: request.route.dmMemberObjectId }
        : {}),
      ...(request.route.dmSlackUserId ? { dmSlackUserId: request.route.dmSlackUserId } : {}),
      ...(request.route.noticeUrl ? { noticeUrl: request.route.noticeUrl } : {}),
    },
    partIndex: 0,
    partCount: 1,
  };
}

/** Approved copy for a notice kind; every notice is content-free by construction. */
export function noticeBody(kind: FixedNoticeKind, options: { url?: string } = {}): string {
  switch (kind) {
    case 'slack_unbound_channel':
    case 'slack_link_required':
    case 'slack_link_expired':
    case 'slack_join_required':
    case 'slack_invite_required':
    case 'slack_check_dm':
    case 'slack_private_required':
    case 'slack_workstream_access_required':
    case 'teams_workstream_access_required':
    case 'slack_empty_mention':
    case 'teams_empty_mention':
    case 'teams_join_required':
    case 'teams_link_required':
    case 'teams_link_expired':
    case 'teams_invite_required':
    case 'teams_check_dm':
    case 'teams_identity_linked':
    case 'web_approval_handoff':
      return noticeText(kind, options);
  }
}

/**
 * Whether a rejected mention may receive a notice at all. Unbound/disabled
 * Slack channels always may; Teams notices are only for an unambiguous verified
 * channel, and an approval handoff requires a linked thread.
 */
export function shouldQueueNotice(input: {
  kind: FixedNoticeKind;
  provider: MessagingProvider;
  hasVerifiedRoute: boolean;
  hasLinkedThread?: boolean;
}): boolean {
  if (!input.hasVerifiedRoute) return false;
  if (input.kind === 'web_approval_handoff') return input.hasLinkedThread === true;
  if (input.kind === 'teams_empty_mention') return input.provider === 'teams';
  if (
    input.kind === 'teams_join_required' ||
    input.kind === 'teams_link_required' ||
    input.kind === 'teams_link_expired' ||
    input.kind === 'teams_invite_required' ||
    input.kind === 'teams_check_dm' ||
    input.kind === 'teams_workstream_access_required' ||
    input.kind === 'teams_identity_linked'
  ) {
    return input.provider === 'teams';
  }
  return input.provider === 'slack';
}
