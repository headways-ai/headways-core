import { describe, expect, it } from 'vitest';
import { buildNoticeDeliveryInput, noticeBody, shouldQueueNotice } from '../src/notices.js';

const route = {
  provider: 'slack' as const,
  workspaceId: 'T-1',
  channelId: 'C-1',
  externalThreadId: '1700000000.000100',
};

describe('fixed notice payload', () => {
  it('persists route and dedupe facts only — never inbound text or author', () => {
    const input = buildNoticeDeliveryInput({
      kind: 'slack_unbound_channel',
      organizationId: 'org-1',
      connectionId: 'conn-1',
      bindingId: null,
      sourceWorkflowId: 'slack-in:A:T-1:C-1:1700000000.000100',
      provider: 'slack',
      route,
    });

    expect(input).toEqual({
      organizationId: 'org-1',
      connectionId: 'conn-1',
      bindingId: null,
      threadId: null,
      messageId: null,
      sourceWorkflowId: 'slack-in:A:T-1:C-1:1700000000.000100',
      noticeKind: 'slack_unbound_channel',
      provider: 'slack',
      route,
      partIndex: 0,
      partCount: 1,
    });

    const serialized = JSON.stringify(input);
    for (const forbidden of ['text', 'author', 'prompt', 'profile', 'mentions']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('drops undeclared route fields instead of forwarding them', () => {
    const input = buildNoticeDeliveryInput({
      kind: 'teams_empty_mention',
      organizationId: 'org-1',
      connectionId: null,
      bindingId: null,
      sourceWorkflowId: 'teams-in:bot:tenant:team:channel:activity',
      provider: 'teams',
      route: {
        provider: 'teams',
        workspaceId: 'tenant-1',
        channelId: 'channel-1',
        externalThreadId: 'activity-root',
        botAppId: 'bot-1',
        serviceUrl: 'https://smba.trafficmanager.net/amer/',
        // @ts-expect-error untrusted extra field must not survive
        conversationId: 'a:1',
      },
    });
    expect(input.route).toEqual({
      provider: 'teams',
      workspaceId: 'tenant-1',
      channelId: 'channel-1',
      externalThreadId: 'activity-root',
      botAppId: 'bot-1',
      serviceUrl: 'https://smba.trafficmanager.net/amer/',
    });
  });
});

describe('notice copy', () => {
  it('is fixed and contains no inbound content', () => {
    for (const kind of [
      'slack_unbound_channel',
      'slack_empty_mention',
      'teams_empty_mention',
      'web_approval_handoff',
    ] as const) {
      const body = noticeBody(kind);
      expect(body.length).toBeGreaterThan(10);
      expect(body).toMatch(/Headways|admin|mention/i);
    }
  });
});

describe('notice eligibility', () => {
  it('never notices an unverified route', () => {
    expect(
      shouldQueueNotice({
        kind: 'slack_unbound_channel',
        provider: 'slack',
        hasVerifiedRoute: false,
      }),
    ).toBe(false);
  });

  it('keeps Slack guidance on Slack and Teams guidance on Teams', () => {
    expect(
      shouldQueueNotice({
        kind: 'slack_unbound_channel',
        provider: 'slack',
        hasVerifiedRoute: true,
      }),
    ).toBe(true);
    expect(
      shouldQueueNotice({
        kind: 'slack_unbound_channel',
        provider: 'teams',
        hasVerifiedRoute: true,
      }),
    ).toBe(false);
    expect(
      shouldQueueNotice({ kind: 'teams_empty_mention', provider: 'teams', hasVerifiedRoute: true }),
    ).toBe(true);
    expect(
      shouldQueueNotice({ kind: 'teams_empty_mention', provider: 'slack', hasVerifiedRoute: true }),
    ).toBe(false);
  });

  it('only hands off to web approval from a linked thread', () => {
    expect(
      shouldQueueNotice({
        kind: 'web_approval_handoff',
        provider: 'slack',
        hasVerifiedRoute: true,
      }),
    ).toBe(false);
    expect(
      shouldQueueNotice({
        kind: 'web_approval_handoff',
        provider: 'slack',
        hasVerifiedRoute: true,
        hasLinkedThread: true,
      }),
    ).toBe(true);
  });
});
