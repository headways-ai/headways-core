import { describe, expect, it } from 'vitest';
import { inboundWorkflowId, providerChannelKey } from '../src/contracts.js';

describe('canonical channel identity', () => {
  it('is provider-scoped and independent of the connection or display name', () => {
    expect(providerChannelKey({ provider: 'slack', workspaceId: 'T-1', channelId: 'C-1' })).toBe(
      'slack|T-1|C-1',
    );
    expect(
      providerChannelKey({ provider: 'teams', workspaceId: 'tenant-1', channelId: 'channel-1' }),
    ).toBe('teams|tenant-1|channel-1');
  });

  it('separates the same channel ID under different providers', () => {
    const slack = providerChannelKey({ provider: 'slack', workspaceId: 'X', channelId: 'C' });
    const teams = providerChannelKey({ provider: 'teams', workspaceId: 'X', channelId: 'C' });
    expect(slack).not.toBe(teams);
  });
});

describe('logical inbound workflow identity', () => {
  it('is the exact Slack message identity', () => {
    expect(
      inboundWorkflowId({
        provider: 'slack',
        appId: 'A1',
        workspaceId: 'T1',
        channelId: 'C1',
        externalMessageId: '1700000000.000100',
      }),
    ).toBe('slack-in:A1:T1:C1:1700000000.000100');
  });

  it('includes the team segment for Teams', () => {
    expect(
      inboundWorkflowId({
        provider: 'teams',
        appId: 'bot-1',
        workspaceId: 'tenant-1',
        teamId: 'team-1',
        channelId: 'channel-1',
        externalMessageId: 'activity-1',
      }),
    ).toBe('teams-in:bot-1:tenant-1:team-1:channel-1:activity-1');
  });

  it('does not collide across channels, tenants or messages', () => {
    const base = {
      provider: 'teams' as const,
      appId: 'bot-1',
      workspaceId: 'tenant-1',
      teamId: 'team-1',
      channelId: 'channel-1',
      externalMessageId: 'activity-1',
    };
    const ids = new Set([
      inboundWorkflowId(base),
      inboundWorkflowId({ ...base, channelId: 'channel-2' }),
      inboundWorkflowId({ ...base, teamId: 'team-2' }),
      inboundWorkflowId({ ...base, workspaceId: 'tenant-2' }),
      inboundWorkflowId({ ...base, externalMessageId: 'activity-2' }),
    ]);
    expect(ids.size).toBe(5);
  });
});
