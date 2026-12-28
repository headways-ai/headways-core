/**
 * Provider readiness for a channel binding.
 *
 * A binding may only start work when the connection is usable, the messaging
 * consumer is allowed, the routine still has a published version and shared run
 * home, and the bot can actually see and post in the channel. The worker supplies
 * discovered channel metadata; this module owns the decision so API, worker and
 * UI cannot disagree about what "available" means.
 */

import {
  SLACK_SETUP_REQUIRED_SCOPES,
  evaluateSlackCapabilities,
  runtimeAllowedScopes,
} from './slack-capabilities.js';

export type DiscoveredChannel = {
  id: string;
  name: string;
  isPrivate: boolean;
  /** True when the bot is a member of the channel and may post. */
  isMember: boolean;
};

export type ReadinessReason =
  | 'connection_inactive'
  | 'messaging_consumer_missing'
  | 'routine_version_missing'
  | 'routine_home_missing'
  | 'channel_not_visible'
  | 'bot_not_in_channel';

export type BindingReadiness =
  | { ready: true; availability: 'available' }
  | { ready: false; availability: 'unavailable'; reason: ReadinessReason };

export function evaluateBindingReadiness(input: {
  connectionStatus: string;
  consumers: readonly string[];
  routine: {
    publishedVersionId: string | null;
    runWorkstreamId: string | null;
    workstreamArchived: boolean;
  } | null;
  channel: DiscoveredChannel | null;
}): BindingReadiness {
  if (input.connectionStatus !== 'active') {
    return { ready: false, availability: 'unavailable', reason: 'connection_inactive' };
  }
  if (!input.consumers.includes('messaging')) {
    return { ready: false, availability: 'unavailable', reason: 'messaging_consumer_missing' };
  }
  if (!input.routine?.publishedVersionId) {
    return { ready: false, availability: 'unavailable', reason: 'routine_version_missing' };
  }
  if (!input.routine.runWorkstreamId || input.routine.workstreamArchived) {
    return { ready: false, availability: 'unavailable', reason: 'routine_home_missing' };
  }
  if (!input.channel) {
    return { ready: false, availability: 'unavailable', reason: 'channel_not_visible' };
  }
  if (!input.channel.isMember) {
    return { ready: false, availability: 'unavailable', reason: 'bot_not_in_channel' };
  }
  return { ready: true, availability: 'available' };
}

/**
 * Reconcile stored bindings against a fresh channel discovery. A binding whose
 * channel disappeared or lost the bot is marked unavailable; nothing is deleted,
 * moved or re-targeted, so an admin can fix the channel and re-verify.
 */
export function reconcileAvailability(input: {
  bindings: ReadonlyArray<{ id: string; externalChannelId: string; available: boolean }>;
  channels: ReadonlyArray<DiscoveredChannel>;
}): Array<{ id: string; available: boolean; reason: ReadinessReason | null }> {
  const byId = new Map(input.channels.map((channel) => [channel.id, channel]));
  return input.bindings.map((binding) => {
    const channel = byId.get(binding.externalChannelId) ?? null;
    if (!channel) {
      return { id: binding.id, available: false, reason: 'channel_not_visible' as const };
    }
    if (!channel.isMember) {
      return { id: binding.id, available: false, reason: 'bot_not_in_channel' as const };
    }
    return { id: binding.id, available: true, reason: null };
  });
}

export type SendGateReason =
  | 'binding_missing'
  | 'binding_disabled'
  | 'binding_retired'
  | 'connection_missing'
  | 'connection_inactive'
  | 'connection_revoked';

export type SendGate = { allowed: true } | { allowed: false; reason: SendGateReason };

/**
 * Recheck before every provider request. An already-submitted post cannot be
 * recalled, so this gate stops *new* sends only: a disable, rebind or disconnect
 * that completed before the step started must not issue an old-route request.
 */
export function evaluateSendGate(input: {
  binding: { enabled: boolean; retiredAt: string | null; connectionId: string } | null;
  connection: { status: string; revokedAt: string | null } | null;
}): SendGate {
  if (!input.binding) return { allowed: false, reason: 'binding_missing' };
  if (input.binding.retiredAt) return { allowed: false, reason: 'binding_retired' };
  if (!input.binding.enabled) return { allowed: false, reason: 'binding_disabled' };
  if (!input.connection) return { allowed: false, reason: 'connection_missing' };
  if (input.connection.revokedAt) return { allowed: false, reason: 'connection_revoked' };
  if (input.connection.status !== 'active') {
    return { allowed: false, reason: 'connection_inactive' };
  }
  return { allowed: true };
}

export type MessagingConnectorStatus = 'not_installed' | 'installed' | 'needs_attention' | 'ready';

export type MessagingConnectorReadiness = {
  status: MessagingConnectorStatus;
  ready: boolean;
  reason:
    | 'no_installation'
    | 'installation_inactive'
    | 'installation_revoked'
    | 'messaging_consumer_missing'
    | 'no_bound_channel'
    | null;
};

/**
 * Organization-connector readiness for the messaging variant. Installing the app
 * is not readiness: a channel must still be bound to a routine, and the
 * connection must be active and allowed to serve messaging. Used by the settings
 * surface so an admin sees the next concrete step instead of a bare status.
 */
export function evaluateMessagingConnectorReadiness(input: {
  installation: { status: string; revokedAt: string | null } | null;
  consumers: readonly string[];
  hasLiveBinding: boolean;
}): MessagingConnectorReadiness {
  if (!input.installation) {
    return { status: 'not_installed', ready: false, reason: 'no_installation' };
  }
  if (input.installation.revokedAt) {
    return { status: 'needs_attention', ready: false, reason: 'installation_revoked' };
  }
  if (input.installation.status !== 'active') {
    return { status: 'needs_attention', ready: false, reason: 'installation_inactive' };
  }
  if (!input.consumers.includes('messaging')) {
    return { status: 'needs_attention', ready: false, reason: 'messaging_consumer_missing' };
  }
  if (!input.hasLiveBinding) {
    return { status: 'installed', ready: false, reason: 'no_bound_channel' };
  }
  return { status: 'ready', ready: true, reason: null };
}

export type SlackMessagingReadiness =
  | { ready: true }
  | { ready: false; reasons: string[]; missingScopes: string[] };

/** An active row may still be unready: grants, ceilings and proof are re-evaluated here. */
export function evaluateSlackMessagingReadiness(input: {
  connectionStatus: string;
  revokedAt: string | null;
  variantEnabled: boolean;
  consumers: readonly string[];
  grantedScopes: readonly string[];
  connectionCeiling: string[] | null;
  orgCeiling: string[] | null;
  eventProofCurrent: boolean;
  proofReason?: 'EVENT_ROUTE_UNVERIFIED' | null;
}): SlackMessagingReadiness {
  const allowedScopes = runtimeAllowedScopes({
    grantedScopes: input.grantedScopes,
    connectionCeiling: input.connectionCeiling,
    orgCeiling: input.orgCeiling,
  });
  const eventRouteVerified =
    input.eventProofCurrent && input.proofReason !== 'EVENT_ROUTE_UNVERIFIED';
  const verdict = evaluateSlackCapabilities({
    operation: 'activate',
    runtimeAllowedScopes: allowedScopes,
    eventRouteVerified,
    connectionStatus: input.revokedAt ? 'revoked' : input.connectionStatus,
    consumers: input.consumers,
    variantEnabled: input.variantEnabled,
  });
  if (verdict.allowed) return { ready: true };

  const reasons: string[] = [];
  if (input.revokedAt || input.connectionStatus !== 'active' || !input.variantEnabled) {
    reasons.push('connection_inactive');
  }
  if (!input.consumers.includes('messaging')) reasons.push('messaging_consumer_missing');
  if (!eventRouteVerified) {
    reasons.push('event_route_unverified');
    if (input.proofReason) reasons.push(input.proofReason);
  }

  const missingScopes = SLACK_SETUP_REQUIRED_SCOPES.filter(
    (scope) => !allowedScopes.includes(scope),
  );
  if (missingScopes.length > 0) {
    const locallyBlocked = missingScopes.filter((scope) => input.grantedScopes.includes(scope));
    if (locallyBlocked.length > 0) reasons.push('scope_ceiling_blocked');
    if (locallyBlocked.length < missingScopes.length) reasons.push('missing_scope');
  }
  return { ready: false, reasons: [...new Set(reasons)], missingScopes };
}
