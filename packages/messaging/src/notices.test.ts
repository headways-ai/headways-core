import { describe, expect, it } from 'vitest';
import { buildNoticeDeliveryInput, noticeBody, shouldQueueNotice } from './notices.js';
import { noticeText } from './projection.js';

describe('fixed notice copy', () => {
  it('gives an unlinked Slack member an authenticated linking instruction', () => {
    const body = noticeBody('slack_link_required', { url: 'https://app.test/join/slack/t' });
    expect(body).toBe(noticeText('slack_link_required', { url: 'https://app.test/join/slack/t' }));
    expect(body).toContain('connect it here');
    // Slack needs its own link syntax; a bare URL would sit there as plain text.
    expect(body).toContain('<https://app.test/join/slack/t|Connect your account>');
  });

  it('tells a lapsed link apart from a missing one', () => {
    const expired = noticeBody('teams_link_expired', { url: 'https://app.test/join/teams/t' });
    expect(expired).toContain('Your Headways link has expired');
    expect(expired).not.toContain('not connected');
    expect(expired).toContain('[Re-link your Teams account](https://app.test/join/teams/t)');

    const slackExpired = noticeBody('slack_link_expired', { url: 'https://app.test/join/slack/t' });
    expect(slackExpired).toContain('Your Headways link has expired');
    expect(slackExpired).toContain('<https://app.test/join/slack/t|Re-link your Slack account>');

    // A missing link still reads as "not connected yet": nothing expired.
    expect(noticeBody('teams_link_required')).toContain('not connected');
  });

  it('separates the join path from the invitation path', () => {
    expect(noticeBody('slack_join_required')).toContain('verify your email address');
    expect(noticeBody('slack_invite_required')).toContain('invitation');
    expect(noticeBody('slack_link_required')).not.toContain('invitation');
  });

  it('never puts the control link in the private-conversation fallback', () => {
    const body = noticeBody('slack_private_required');
    expect(body).not.toContain('/join/');
    expect(body).toContain('private conversation');
  });

  it('gives an empty channel mention a question prompt', () => {
    expect(noticeBody('slack_empty_mention')).toContain('Mention @Headways with a question');
    expect(noticeBody('teams_empty_mention')).toContain('Mention me with a question');
  });

  it('queues Slack notices only for a verified Slack route', () => {
    expect(
      shouldQueueNotice({
        kind: 'slack_link_required',
        provider: 'slack',
        hasVerifiedRoute: true,
      }),
    ).toBe(true);
    expect(
      shouldQueueNotice({
        kind: 'slack_join_required',
        provider: 'slack',
        hasVerifiedRoute: true,
      }),
    ).toBe(true);
    expect(
      shouldQueueNotice({
        kind: 'slack_invite_required',
        provider: 'slack',
        hasVerifiedRoute: true,
      }),
    ).toBe(true);
    expect(
      shouldQueueNotice({
        kind: 'slack_link_required',
        provider: 'slack',
        hasVerifiedRoute: false,
      }),
    ).toBe(false);
    expect(
      shouldQueueNotice({
        kind: 'slack_link_required',
        provider: 'teams',
        hasVerifiedRoute: true,
      }),
    ).toBe(false);
  });

  it('persists only route facts, including the private delivery target', () => {
    const notice = buildNoticeDeliveryInput({
      kind: 'slack_join_required',
      organizationId: 'org-1',
      connectionId: 'connection-1',
      bindingId: 'binding-1',
      sourceWorkflowId: 'slack-in:1',
      provider: 'slack',
      route: {
        provider: 'slack',
        workspaceId: 'T-1',
        channelId: 'C-1',
        externalThreadId: '1700000000.000100',
        deliverTo: 'dm',
        dmSlackUserId: 'U-1',
        noticeUrl: 'https://app.test/join/slack/t',
      },
    });
    expect(notice.route).toEqual({
      provider: 'slack',
      workspaceId: 'T-1',
      channelId: 'C-1',
      externalThreadId: '1700000000.000100',
      deliverTo: 'dm',
      dmSlackUserId: 'U-1',
      noticeUrl: 'https://app.test/join/slack/t',
    });
    expect(JSON.stringify(notice)).not.toContain('summarize incidents');
  });
});

describe('workstream access notice', () => {
  it('tells a refused sender who to ask, without naming the workstream', () => {
    for (const kind of [
      'slack_workstream_access_required',
      'teams_workstream_access_required',
    ] as const) {
      const body = noticeBody(kind);
      expect(body).toContain("don't have access to this workstream");
      expect(body).toContain('Ask its owner to add you');
      // A refusal must not leak what the channel is attached to.
      expect(body.toLowerCase()).not.toContain('routine');
      expect(body).not.toContain('<');
    }
  });

  it('is addressed to the matching provider', () => {
    expect(
      shouldQueueNotice({
        kind: 'slack_workstream_access_required',
        provider: 'slack',
        hasVerifiedRoute: true,
      }),
    ).toBe(true);
    expect(
      shouldQueueNotice({
        kind: 'teams_workstream_access_required',
        provider: 'teams',
        hasVerifiedRoute: true,
      }),
    ).toBe(true);
    expect(
      shouldQueueNotice({
        kind: 'teams_workstream_access_required',
        provider: 'slack',
        hasVerifiedRoute: true,
      }),
    ).toBe(false);
  });
});
