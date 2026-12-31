export const SLACK_SETUP_REQUIRED_SCOPES: readonly string[] = [
  'app_mentions:read',
  'chat:write',
  'channels:read',
  'channels:history',
  'im:history',
  'im:write',
];

export const SLACK_OPERATIONS = [
  'activate',
  'admit_mention',
  'send_reply',
  'send_notice',
  'discover_public',
  'discover_private',
  'validate_manual',
] as const;
export type SlackOperation = (typeof SLACK_OPERATIONS)[number];

export type SlackOperationDenialReason =
  | 'missing_scope'
  | 'event_route_unverified'
  | 'connection_inactive'
  | 'messaging_consumer_missing'
  | 'scope_ceiling_blocked';

export type SlackOperationVerdict =
  | { allowed: true }
  | { allowed: false; missingScopes: string[]; reason: SlackOperationDenialReason };

export type SlackCapabilityInput = {
  operation: SlackOperation;
  runtimeAllowedScopes: readonly string[];
  /** Reported as a readiness reason; never a gate on its own. */
  eventRouteVerified?: boolean;
  connectionStatus: string;
  consumers: readonly string[];
  variantEnabled: boolean;
};

type OperationRequirements = {
  scopes: readonly string[];
  messagingRuntime: boolean;
};

const OPERATION_REQUIREMENTS: Record<SlackOperation, OperationRequirements> = {
  activate: { scopes: SLACK_SETUP_REQUIRED_SCOPES, messagingRuntime: true },
  admit_mention: {
    scopes: ['app_mentions:read', 'chat:write', 'channels:history'],
    messagingRuntime: true,
  },
  send_reply: { scopes: ['chat:write'], messagingRuntime: true },
  send_notice: { scopes: ['chat:write'], messagingRuntime: true },
  discover_public: { scopes: ['channels:read'], messagingRuntime: true },
  discover_private: { scopes: ['channels:read', 'groups:read'], messagingRuntime: true },
  validate_manual: { scopes: ['users:read'], messagingRuntime: false },
};

export function runtimeAllowedScopes(input: {
  grantedScopes: readonly string[];
  connectionCeiling: string[] | null;
  orgCeiling: string[] | null;
}): string[] {
  const connectionCeiling = input.connectionCeiling ? new Set(input.connectionCeiling) : null;
  const orgCeiling = input.orgCeiling ? new Set(input.orgCeiling) : null;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const scope of input.grantedScopes) {
    if (seen.has(scope)) continue;
    if (connectionCeiling && !connectionCeiling.has(scope)) continue;
    if (orgCeiling && !orgCeiling.has(scope)) continue;
    seen.add(scope);
    result.push(scope);
  }
  return result;
}

export function evaluateSlackCapabilities(input: SlackCapabilityInput): SlackOperationVerdict {
  const requirements = OPERATION_REQUIREMENTS[input.operation];
  if (!requirements) {
    return { allowed: false, missingScopes: [], reason: 'missing_scope' };
  }

  if (requirements.messagingRuntime) {
    if (input.connectionStatus !== 'active' || !input.variantEnabled) {
      return { allowed: false, missingScopes: [], reason: 'connection_inactive' };
    }
    if (!input.consumers.includes('messaging')) {
      return { allowed: false, missingScopes: [], reason: 'messaging_consumer_missing' };
    }
  }

  const allowed = new Set(input.runtimeAllowedScopes);
  const missingScopes = requirements.scopes.filter((scope) => !allowed.has(scope));
  if (missingScopes.length > 0) {
    return { allowed: false, missingScopes, reason: 'missing_scope' };
  }
  return { allowed: true };
}

export type SlackSetupReadiness =
  | { ready: true }
  | { ready: false; missingScopes: string[]; reasons: SlackOperationDenialReason[] };

export function slackSetupReadiness(
  input: Omit<SlackCapabilityInput, 'operation'>,
): SlackSetupReadiness {
  const verdict = evaluateSlackCapabilities({ ...input, operation: 'activate' });
  if (verdict.allowed) return { ready: true };

  const allowed = new Set(input.runtimeAllowedScopes);
  const missingScopes = SLACK_SETUP_REQUIRED_SCOPES.filter((scope) => !allowed.has(scope));
  const reasons = new Set<SlackOperationDenialReason>();
  if (input.connectionStatus !== 'active' || !input.variantEnabled) {
    reasons.add('connection_inactive');
  }
  if (!input.consumers.includes('messaging')) reasons.add('messaging_consumer_missing');
  if (!input.eventRouteVerified) reasons.add('event_route_unverified');
  if (missingScopes.length > 0) reasons.add('missing_scope');
  if (reasons.size === 0) reasons.add(verdict.reason);
  return { ready: false, missingScopes, reasons: [...reasons] };
}

export const SLACK_DISCOVERY_CHANNEL_TYPES = ['public_channel', 'private_channel'] as const;
export type SlackDiscoveryChannelType = (typeof SLACK_DISCOVERY_CHANNEL_TYPES)[number];

export function slackDiscoveryChannelTypes(input: {
  runtimeAllowedScopes: readonly string[];
  grantedScopes: readonly string[];
}): SlackDiscoveryChannelType[] {
  const privateAllowed =
    input.grantedScopes.includes('groups:read') &&
    input.runtimeAllowedScopes.includes('groups:read');
  return privateAllowed ? ['public_channel', 'private_channel'] : ['public_channel'];
}
