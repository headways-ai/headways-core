import { describe, expect, it } from 'vitest';
import { toBindingDTO, toDeliveryDTO } from '../src/dto.js';
import type { BindingRecord } from '../src/bindings.js';

const binding: BindingRecord = {
  id: 'b-1',
  organizationId: 'org-1',
  connectionId: 'conn-1',
  provider: 'teams',
  providerChannelKey: 'teams|tenant-1|channel-1',
  externalWorkspaceId: 'tenant-1',
  externalChannelId: 'channel-1',
  channelName: 'Support',
  availability: 'available',
  routineId: 'routine-1',
  workstreamId: 'ws-1',
  enabled: true,
  version: 4,
  retiredAt: null,
};

describe('binding DTO', () => {
  it('exposes the documented fields with friendly names', () => {
    expect(toBindingDTO(binding)).toEqual({
      id: 'b-1',
      connectionId: 'conn-1',
      provider: 'teams',
      workspaceId: 'tenant-1',
      channelId: 'channel-1',
      channelName: 'Support',
      routineId: 'routine-1',
      workstreamId: 'ws-1',
      enabled: true,
      // 021: proactive posting is its own switch and is part of the safe DTO.
      outboundEnabled: false,
      availability: 'available',
      version: 4,
      retiredAt: null,
    });
  });

  it('drops unprojected fields such as provider config or secrets', () => {
    const leaky = {
      ...binding,
      orgId: 'org-1',
      providerConfig: { serviceUrl: 'https://smba.example/', botAppId: 'bot-1' },
      secretRef: 'secret://org/teams-bot',
    } as unknown as BindingRecord;
    const dto = toBindingDTO(leaky) as unknown as Record<string, unknown>;
    expect(dto).not.toHaveProperty('providerConfig');
    expect(dto).not.toHaveProperty('secretRef');
    expect(dto).not.toHaveProperty('organizationId');
    expect(JSON.stringify(dto)).not.toContain('secret');
    expect(JSON.stringify(dto)).not.toContain('serviceUrl');
  });

  it('keeps retirement visible without exposing the old target', () => {
    const dto = toBindingDTO({ ...binding, enabled: false, retiredAt: '2026-11-04T00:00:00.000Z' });
    expect(dto).toMatchObject({ enabled: false, retiredAt: '2026-11-04T00:00:00.000Z' });
  });
});

describe('delivery DTO', () => {
  it('passes through per-post status facts only', () => {
    const dto = toDeliveryDTO({
      id: 'd-1',
      messageId: 'm-1',
      status: 'unknown',
      sentParts: 1,
      totalParts: 2,
      reason: 'interrupted_send',
      updatedAt: '2026-11-04T00:00:00.000Z',
      route: { channelId: 'C-1' },
      providerMessageId: 'ts-1',
    } as Parameters<typeof toDeliveryDTO>[0]);
    expect(dto).toEqual({
      id: 'd-1',
      messageId: 'm-1',
      status: 'unknown',
      sentParts: 1,
      totalParts: 2,
      reason: 'interrupted_send',
      updatedAt: '2026-11-04T00:00:00.000Z',
    });
    expect(JSON.stringify(dto)).not.toContain('ts-1');
  });
});
