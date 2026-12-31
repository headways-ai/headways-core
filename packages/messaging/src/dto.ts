/**
 * Safe read models for messaging administration.
 *
 * These DTOs are what the API may return. They are built by explicit field
 * picking, so a provider config, service URL, bot credential reference or other
 * field added to the persistence row later cannot leak through by accident.
 */

import type { BindingRecord } from './bindings.js';
import type { MessagingProvider } from './contracts.js';

export type BindingDTO = {
  id: string;
  connectionId: string;
  provider: MessagingProvider;
  workspaceId: string;
  channelId: string;
  channelName: string | null;
  routineId: string | null;
  workstreamId: string | null;
  enabled: boolean;
  outboundEnabled: boolean;
  availability: string;
  version: number;
  retiredAt: string | null;
};

/** Project a stored binding for the settings API. */
export function toBindingDTO(binding: BindingRecord): BindingDTO {
  return {
    id: binding.id,
    connectionId: binding.connectionId,
    provider: binding.provider,
    workspaceId: binding.externalWorkspaceId,
    channelId: binding.externalChannelId,
    channelName: binding.channelName,
    routineId: binding.routineId,
    workstreamId: binding.workstreamId,
    enabled: binding.enabled,
    outboundEnabled: binding.outboundEnabled ?? false,
    availability: binding.availability,
    version: binding.version,
    retiredAt: binding.retiredAt,
  };
}

export type DeliveryDTO = {
  id: string;
  messageId: string;
  status: string;
  sentParts: number;
  totalParts: number;
  reason: string | null;
  updatedAt: string;
};

export function toDeliveryDTO(input: {
  id: string;
  messageId: string;
  status: string;
  sentParts: number;
  totalParts: number;
  reason: string | null;
  updatedAt: string;
}): DeliveryDTO {
  return {
    id: input.id,
    messageId: input.messageId,
    status: input.status,
    sentParts: input.sentParts,
    totalParts: input.totalParts,
    reason: input.reason,
    updatedAt: input.updatedAt,
  };
}
